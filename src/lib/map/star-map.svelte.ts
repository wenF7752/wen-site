// The state of the map page: the sky on screen, its search, the requests, and the sentence that a
// visitor reads when one fails. No action rejects, so a component needs no error branch.

import aliceVectorsUrl from '$lib/data/star-map-alice.bin?url';
import jobVectorsUrl from '$lib/data/star-map-job.bin?url';
import wenVectorsUrl from '$lib/data/star-map-wen.bin?url';
import { layoutSky } from '$lib/map/layout';
import { passageTitle, readFile, readText, type ReadFailure } from '$lib/map/passages';
import { closestStars, rankPassages, splitVectors } from '$lib/map/ranks';
import { starId, type Mode, type Phase, type Scene } from '$lib/map/sky-view';
import type {
	MapEmbedRequest,
	MapEmbedResponse,
	MapErrorBody,
	MapSearchResponse,
	Search,
	Sky,
	SkyId,
	StarMapFile,
	StarMapSamplesFile
} from '$lib/types/star-map';

export interface PendingDocument {
	name: string;
	passages: string[];
	total: number;
}

const SAMPLE_NAMES = { alice: 'Alice in Wonderland', job: 'A job posting' };
const VECTOR_URLS = { wen: wenVectorsUrl, alice: aliceVectorsUrl, job: jobVectorsUrl };

const SEARCH_DOWN = 'Live search is not available right now. This is a recorded search.';
const QUESTION_LIMIT =
	'That was a lot of questions. Try again in a minute. This is a recorded search.';
const OWN_QUESTION_FAILED = 'This question could not be searched. Try again in a minute.';
const READ_NOTICES: Record<ReadFailure, string> = {
	empty: 'There is no text in it. Try another file.',
	unreadable: 'This file could not be read. Save it as UTF-8, choose it again, or paste the text.',
	'no-pdf-text': 'No text could be read from this PDF. Paste the text instead.',
	format: 'Only TXT, Markdown and PDF work here.',
	'too-big': 'This file is too big. The limit is 20 MB.'
};
const UPLOADS_USED_UP = 'Uploads are used up for today. The examples still work.';
const DOCUMENT_LIMIT = 'That was a lot of documents. Try again in 10 minutes.';
const SKY_FAILED = 'The sky could not be made. Check your connection and try again.';
const WEN_FAILED = "Wen's sky could not be loaded. Try again.";

// A little above the 30 seconds that a route may take.
const REQUEST_LIMIT_MS = 35_000;

// A refusal of the endpoint throws its code as the message, so that each caller picks a sentence.
async function post(path: string, body: object): Promise<unknown> {
	const response = await fetch(path, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(REQUEST_LIMIT_MS)
	});
	const data: unknown = await response.json();
	if (!response.ok) throw new Error((data as MapErrorBody).code);
	return data;
}

// The two answers are checked by hand, which keeps zod out of the browser.
const isRank = (value: unknown) => Number.isInteger(value) && (value as number) > 0;

function isSearchResponse(value: unknown): value is MapSearchResponse {
	const passages = (value as Partial<MapSearchResponse> | null)?.passages;
	return (
		Array.isArray(passages) &&
		passages.every(
			(passage) =>
				typeof passage?.key === 'string' &&
				(passage.keyword === null || isRank(passage.keyword)) &&
				isRank(passage.vector)
		)
	);
}

// `atob` refuses a string that is not base64.
function isEmbedResponse(value: unknown): value is MapEmbedResponse {
	return typeof (value as Partial<MapEmbedResponse> | null)?.vectors === 'string';
}

async function embed(request: MapEmbedRequest): Promise<Float32Array[]> {
	const data = await post('/api/map/embed', request);
	if (!isEmbedResponse(data)) throw new TypeError('Bad embed answer');
	const { vectors } = data;
	const bytes = Uint8Array.from(atob(vectors), (char) => char.charCodeAt(0));
	const split = splitVectors(bytes.buffer);
	if (split.length !== (request.kind === 'document' ? request.texts.length : 1)) {
		throw new RangeError('Wrong number of vectors');
	}
	return split;
}

export class StarMap {
	phase = $state<Phase>('asked'); // the stage moves it forward
	readonly #file: StarMapFile;
	#sky: Sky;
	#search = $state.raw<Search | null>(null);
	#beside = $state.raw<Sky | null>(null);
	#mode = $state<Mode>('merged');
	#selectedId = $state<string | null>(null);
	#notice = $state('');
	#pending = $state.raw<PendingDocument | null>(null);
	#busy = $state<'question' | 'document' | null>(null);
	#own = $state.raw<Sky | null>(null);
	#samples: StarMapSamplesFile | null = null;
	#vectors: Partial<Record<SkyId, Float32Array[]>> = {};
	#run = 0;
	#read = 0;
	// The pick and the mode switch since a question or a join started. Its result keeps them.
	#touched: { id?: string; mode?: Mode } = {};

	constructor(file: StarMapFile) {
		this.#file = file;
		this.#sky = $state.raw(file.wen);
		this.#show(file.wen, file.wen.searches[0]);
	}

	get scene(): Scene {
		return {
			sky: this.#sky,
			search: this.#search,
			beside: this.#beside,
			mode: this.#mode,
			selectedId: this.#selectedId
		};
	}

	get skies(): { id: SkyId; name: string }[] {
		const skies: { id: SkyId; name: string }[] = [
			{ id: 'wen', name: this.#file.wen.name },
			{ id: 'alice', name: SAMPLE_NAMES.alice },
			{ id: 'job', name: SAMPLE_NAMES.job }
		];
		return this.#own ? [...skies, { id: 'own', name: this.#own.name }] : skies;
	}

	get recordedOn(): string | null {
		const { id } = this.#sky;
		if (id === 'own') return null;
		return (id === 'wen' ? this.#file : (this.#samples ?? this.#file)).recordedOn;
	}

	get notice() {
		return this.#notice;
	}

	get pending() {
		return this.#pending;
	}

	get busy() {
		return this.#busy;
	}

	async open(id: SkyId): Promise<void> {
		if (id === 'own' && !this.#own) return;
		this.#start();
		if (id === 'wen') return this.#show(this.#file.wen, this.#file.wen.searches[0]);
		if (id === 'own') return this.#show(this.#own!, null);

		// The tab changes at once, and its stars follow.
		const waiting: Sky = { id, name: SAMPLE_NAMES[id], stars: [], near: [], searches: [] };
		this.#show(waiting, null);
		try {
			// TypeScript reads the JSON points as `number[]`. The data spec checks the file.
			this.#samples ??= (await import('$lib/data/star-map-samples.json'))
				.default as unknown as StarMapSamplesFile;
			const sample = this.#samples[id];
			if (!sample) throw new TypeError('The samples file has no such sky');
			if (this.#sky === waiting) this.#show(sample, null);
		} catch (err) {
			console.warn('[map] sample load failed', err);
			if (this.#sky !== waiting) return;
			this.#show(this.#file.wen, this.#file.wen.searches[0]);
			this.#notice = SKY_FAILED;
		}
	}

	play(search: Search): void {
		this.#start();
		this.#show(this.#sky, search);
	}

	async ask(question: string): Promise<void> {
		const text = question.trim();
		const sky = this.#sky;
		if (!text || !sky.stars.length) return;
		const run = this.#start();
		this.#busy = 'question';
		this.#touched = {};

		let search: Search | null = null;
		let notice = '';
		try {
			search =
				sky.id === 'wen' ? await this.#searchWen(text) : await this.#searchDocument(sky, text);
		} catch (err) {
			console.warn('[map] question failed', err);
			// An upload has no recording, so its sky stays as it is.
			if (sky.id === 'own') notice = OWN_QUESTION_FAILED;
			else {
				const limited = sky.id === 'wen' && (err as Error).message === 'rate-limit';
				notice = limited ? QUESTION_LIMIT : SEARCH_DOWN;
				search = this.#recording(sky, text);
			}
		}
		if (run !== this.#run) return;
		this.#busy = null;
		// An empty one would erase the sentence about a file that was refused in the meantime.
		if (notice) this.#notice = notice;
		if (!search) return;
		this.#show(sky, search);
		this.#keepTouched();
	}

	pick(id: string): void {
		this.#touched.id = id;
		this.#selectedId = id;
		this.phase = 'settled';
	}

	setMode(mode: Mode): void {
		this.#touched.mode = mode;
		this.#mode = mode;
		this.phase = 'settled';
	}

	async toggleTogether(): Promise<void> {
		let sky = this.#sky;
		if (sky.id === 'wen' || !sky.stars.length) return;
		const together = this.#beside !== null;
		const run = this.#start();
		if (together) return this.#show(sky, null);
		this.#touched = {};

		// A sample has recorded links. Those of an upload are computed on its first join.
		if (!sky.stars[0].closest.length) {
			try {
				const wen = await this.#vectorsOf(this.#file.wen);
				if (run !== this.#run) return;
				const own = this.#vectors.own!;
				sky = {
					...sky,
					stars: sky.stars.map((star, i) => ({ ...star, closest: closestStars(own[i], wen) }))
				};
				this.#own = sky;
			} catch (err) {
				console.warn('[map] join failed', err);
				if (run === this.#run) this.#notice = WEN_FAILED;
				return;
			}
		}

		this.#show(sky, null);
		this.#beside = this.#file.wen;
		const similarity = sky.stars.map((star) => star.closest[0].similarity);
		this.#selectedId = starId(sky.id, similarity.indexOf(Math.max(...similarity)));
		this.#keepTouched();
	}

	// Reads the document. Nothing is sent before `confirm`.
	async choose(source: File | string): Promise<void> {
		const read = ++this.#read;
		this.#pending = null;
		this.#notice = '';
		const result = typeof source === 'string' ? readText(source) : await readFile(source);
		// A later choice wins, however long this file takes.
		if (read !== this.#read) return;
		if (!result.ok) {
			this.#notice = READ_NOTICES[result.reason];
			return;
		}
		const name = typeof source === 'string' ? 'Pasted text' : source.name;
		this.#pending = { name, passages: result.passages, total: result.total };
	}

	async confirm(): Promise<void> {
		const pending = this.#pending;
		if (!pending) return;
		this.#pending = null;
		const run = this.#start();
		this.#busy = 'document';
		try {
			const vectors = await embed({ kind: 'document', texts: pending.passages });
			if (run !== this.#run) return;
			const { wide, tall, near } = await layoutSky(vectors);
			if (run !== this.#run) return;
			const stars = pending.passages.map((text, i) => ({
				key: '',
				title: passageTitle(text),
				tier: null,
				text,
				wide: wide[i],
				tall: tall[i],
				closest: []
			}));
			this.#own = { id: 'own', name: pending.name, stars, near, searches: [] };
			this.#vectors.own = vectors;
			this.#show(this.#own, null);
			// A sample that failed during the upload left its sentence.
			this.#notice = '';
		} catch (err) {
			console.warn('[map] upload failed', err);
			if (run !== this.#run) return;
			const code = (err as Error).message;
			this.#notice =
				code === 'daily-limit'
					? UPLOADS_USED_UP
					: code === 'rate-limit'
						? DOCUMENT_LIMIT
						: SKY_FAILED;
		}
		this.#busy = null;
	}

	cancel(): void {
		this.#pending = null;
	}

	// Every action that replaces the picture starts a run, and the answer of an older one is dropped.
	#start(): number {
		this.#busy = null;
		this.#notice = '';
		return ++this.#run;
	}

	#keepTouched(): void {
		const { id, mode } = this.#touched;
		// A star of Wen's sky beside a document leaves the screen with an answer.
		if (id?.startsWith(`${this.#sky.id}-`)) this.#selectedId = id;
		if (mode) this.#mode = mode;
		if (id || mode) this.phase = 'settled';
	}

	#show(sky: Sky, search: Search | null): void {
		this.#sky = sky;
		this.#search = search;
		this.#beside = null;
		this.#mode = 'merged';
		this.#selectedId = search ? starId(sky.id, search.cited ?? search.hits[0].star) : null;
		this.phase = 'asked';
	}

	// The recording of the same question, or else the one after the search on screen.
	#recording({ searches }: Sky, question: string): Search {
		const same = searches.find(
			(search) => search.question.toLowerCase() === question.toLowerCase()
		);
		const shown = searches.findIndex((search) => search === this.#search);
		return same ?? searches[(shown + 1) % searches.length];
	}

	async #searchWen(question: string): Promise<Search> {
		const { stars, searches } = this.#file.wen;
		const data = await post('/api/map/search', { question });
		if (!isSearchResponse(data)) throw new TypeError('Bad search answer');
		const { passages } = data;
		const live = passages.map(({ key }) => key);
		// A knowledge base that changed since the recording has other passages than the map has stars.
		if (passages.length !== stars.length || !stars.every(({ key }) => live.includes(key))) {
			throw new Error('The recorded map is stale');
		}
		return {
			question,
			cited: searches.find((search) => search.question === question)?.cited ?? null,
			hits: passages.map(({ key, keyword, vector }) => ({
				star: stars.findIndex((star) => star.key === key),
				keyword,
				vector
			}))
		};
	}

	async #searchDocument(sky: Sky, question: string): Promise<Search> {
		const [[vector], vectors] = await Promise.all([
			embed({ kind: 'question', text: question }),
			this.#vectorsOf(sky)
		]);
		const texts = sky.stars.map(({ text }) => text);
		return { question, cited: null, hits: rankPassages(question, vector, texts, vectors) };
	}

	// An upload puts its vectors in the cache, so only the recorded files are ever fetched.
	async #vectorsOf({ id, stars }: Sky): Promise<Float32Array[]> {
		const cached = this.#vectors[id];
		if (cached) return cached;
		const response = await fetch(VECTOR_URLS[id as keyof typeof VECTOR_URLS], {
			signal: AbortSignal.timeout(REQUEST_LIMIT_MS)
		});
		if (!response.ok) throw new Error(`Vector file error: ${response.status}`);
		const vectors = splitVectors(await response.arrayBuffer());
		// A short file would read as "nothing is close", and the cache would keep it until a reload.
		if (vectors.length !== stars.length) throw new RangeError('Wrong number of vectors');
		return (this.#vectors[id] = vectors);
	}
}
