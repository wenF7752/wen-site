import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import samples from '../data/star-map-samples.json';
import { VECTOR_SIZE, type Search, type StarMapFile } from '../types/star-map';
import { StarMap } from './star-map.svelte';

const SEARCH_DOWN = 'Live search is not available right now. This is a recorded search.';
const SKY_FAILED = 'The sky could not be made. Check your connection and try again.';
const WEN_FAILED = "Wen's sky could not be loaded. Try again.";
const UNREADABLE =
	'This file could not be read. Save it as UTF-8, choose it again, or paste the text.';

const recorded = (question: string, order: number[], cited: number | null = null): Search => ({
	question,
	cited,
	hits: order.map((star, i) => ({ star, keyword: null, vector: i + 1 }))
});

const file: StarMapFile = {
	recordedOn: '2026-01-02',
	wen: {
		id: 'wen',
		name: "Wen's work",
		stars: ['a', 'b', 'c'].map((key, i) => ({
			key,
			title: key,
			tier: 'work',
			text: `Passage ${key}`,
			wide: [i * 100, 100],
			tall: [i * 30, 100],
			closest: []
		})),
		near: [],
		searches: [recorded('first', [0, 1, 2], 2), recorded('second', [1, 0, 2])]
	}
};

// The vector of text `i` points along axis `i`, so each text of a call is closest to its own star.
function vectors(count: number): Uint8Array {
	const values = new Float32Array(count * VECTOR_SIZE);
	for (let i = 0; i < count; i++) values[i * VECTOR_SIZE + i] = 1;
	return new Uint8Array(values.buffer);
}

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const refusal = (status: number, code: string) => () => answer({ code, error: 'No.' }, status);

const ranked = (...keys: string[]) =>
	answer({ passages: keys.map((key, i) => ({ key, keyword: null, vector: i + 1 })) });

const embedded = (body: { texts?: string[] }) =>
	answer({ vectors: Buffer.from(vectors(body.texts?.length ?? 1)).toString('base64') });

// A full answer in which only the first passage is changed.
const rankedBut = (change: object) =>
	answer({
		passages: ['c', 'a', 'b'].map((key, i) => ({
			key,
			keyword: null,
			vector: i + 1,
			...(i === 0 && change)
		}))
	});

type Route = (body: { texts?: string[] }) => Response | Promise<Response>;
let routes: { search: Route; embed: Route; bin: () => Response | Promise<Response> };
let requests: string[];

beforeEach(() => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	requests = [];
	routes = {
		search: () => ranked('c', 'a', 'b'),
		embed: embedded,
		bin: () => new Response(vectors(3).slice())
	};
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		requests.push(url);
		if (url.includes('.bin')) return routes.bin();
		const route = url === '/api/map/search' ? routes.search : routes.embed;
		return route(JSON.parse(init!.body as string));
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const offline = () => Promise.reject(new TypeError('fetch failed'));

// Holds each request of a route open until the test sends its answer.
function held(route: keyof typeof routes) {
	let send: (response: Response) => void = () => {};
	routes[route] = () => new Promise((resolve) => (send = resolve));
	return (response: Response) => send(response);
}

async function uploaded() {
	const map = new StarMap(file);
	await map.choose('One paragraph.\n\n- and a bullet\n- and another');
	await map.confirm();
	return map;
}

describe("questions on Wen's sky", () => {
	it('starts with the first recorded search and its cited star', () => {
		const map = new StarMap(file);
		expect(map.scene.search).toBe(file.wen.searches[0]);
		expect(map.scene.selectedId).toBe('wen-2');
		expect([map.phase, map.notice, map.busy, map.recordedOn]).toEqual([
			'asked',
			'',
			null,
			'2026-01-02'
		]);
		expect(requests).toEqual([]);
	});

	it('shows a live answer that holds the recorded keys', async () => {
		const map = new StarMap(file);
		const asked = map.ask('  Something new?  ');
		expect(map.busy).toBe('question');
		await asked;
		expect(map.scene.search).toEqual({
			question: 'Something new?',
			cited: null,
			hits: [
				{ star: 2, keyword: null, vector: 1 },
				{ star: 0, keyword: null, vector: 2 },
				{ star: 1, keyword: null, vector: 3 }
			]
		});
		expect([map.scene.selectedId, map.notice, map.busy]).toEqual(['wen-2', '', null]);
	});

	it.each<[string, Route]>([
		['a missing key', () => ranked('a', 'b')],
		['an extra key', () => ranked('a', 'b', 'c', 'd')],
		['an unknown key', () => ranked('a', 'b', 'd')],
		['a 503', refusal(503, 'unavailable')],
		['a network error', offline],
		['a broken body', () => answer({ passages: 'none' })],
		['an answer without passages', () => answer({})],
		['a rank of 0', () => rankedBut({ vector: 0 })],
		['a rank as text', () => rankedBut({ keyword: '1' })],
		['a passage without a key', () => rankedBut({ key: undefined })]
	])('plays a recorded search after %s', async (_, route) => {
		routes.search = route;
		const map = new StarMap(file);
		await map.ask('Something new?');
		expect(map.scene.search).toBe(file.wen.searches[1]);
		expect([map.notice, map.busy]).toEqual([SEARCH_DOWN, null]);
	});

	it('plays the recording of the same question, and says so at the question limit', async () => {
		routes.search = refusal(429, 'rate-limit');
		const map = new StarMap(file);
		await map.ask('First');
		expect(map.scene.search).toBe(file.wen.searches[0]);
		expect(map.notice).toBe(
			'That was a lot of questions. Try again in a minute. This is a recorded search.'
		);
		map.play(file.wen.searches[1]);
		expect(map.notice).toBe('');
	});

	it('ends on the second of two questions that are answered in reverse order', async () => {
		const waiting: ((response: Response) => void)[] = [];
		routes.search = () => new Promise((resolve) => waiting.push(resolve));
		const map = new StarMap(file);
		const first = map.ask('one');
		const second = map.ask('two');
		waiting[1](ranked('b', 'a', 'c'));
		await second;
		waiting[0](ranked('c', 'a', 'b'));
		await first;
		expect(map.scene.search?.question).toBe('two');
		expect([map.scene.selectedId, map.busy]).toEqual(['wen-1', null]);
	});

	it('ignores an answer that arrives after another sky is open', async () => {
		let answerNow: (response: Response) => void = () => {};
		routes.search = () => new Promise((resolve) => (answerNow = resolve));
		const map = new StarMap(file);
		const asked = map.ask('one');
		await map.open('job');
		answerNow(ranked('a', 'b', 'c'));
		await asked;
		expect(map.scene.sky.id).toBe('job');
		expect([map.scene.search, map.notice, map.busy]).toEqual([null, '', null]);
	});

	it('settles the picture on a pick and on a mode switch', () => {
		const map = new StarMap(file);
		map.pick('wen-1');
		expect([map.scene.selectedId, map.phase]).toEqual(['wen-1', 'settled']);
		map.play(file.wen.searches[0]);
		map.setMode('keyword');
		expect([map.scene.mode, map.phase]).toEqual(['keyword', 'settled']);
	});

	it.each<[string, (map: StarMap) => void, string, string]>([
		['a star picked', (map) => map.pick('wen-0'), 'wen-0', 'merged'],
		['a mode set', (map) => map.setMode('keyword'), 'wen-2', 'keyword']
	])('keeps %s while the answer was pending', async (_, touch, selected, mode) => {
		const send = held('search');
		const map = new StarMap(file);
		const asked = map.ask('one');
		touch(map);
		send(ranked('c', 'a', 'b'));
		await asked;
		expect(map.scene.search?.question).toBe('one');
		expect([map.scene.selectedId, map.scene.mode, map.phase]).toEqual([selected, mode, 'settled']);
	});

	it('starts the next answer fresh, whatever was picked or set before its question', async () => {
		const send = held('search');
		const map = new StarMap(file);
		const first = map.ask('one');
		map.pick('wen-0');
		map.setMode('keyword');
		send(ranked('c', 'a', 'b'));
		await first;
		map.pick('wen-1');

		const second = map.ask('two');
		send(ranked('c', 'a', 'b'));
		await second;
		expect([map.scene.selectedId, map.scene.mode, map.phase]).toEqual(['wen-2', 'merged', 'asked']);
	});
});

describe('the sample skies', () => {
	it('changes the tab before the stars are loaded, and loads no vectors', async () => {
		const map = new StarMap(file);
		const opened = map.open('alice');
		expect(map.scene.sky.id).toBe('alice');
		await opened;
		expect(map.scene.sky).toEqual(samples.alice);
		expect(map.skies.map(({ name }) => name)).toEqual([
			"Wen's work",
			samples.alice.name,
			samples.job.name
		]);
		expect([map.scene.search, map.scene.selectedId]).toEqual([null, null]);
		expect(map.recordedOn).toBe(samples.recordedOn);
		await map.open('wen');
		expect(map.scene.search).toBe(file.wen.searches[0]);
		expect(requests).toEqual([]);
	});

	it('ranks a typed question in the browser and loads the vectors once', async () => {
		const map = new StarMap(file);
		await map.open('job');
		const { length } = samples.job.stars;
		routes.bin = () => new Response(vectors(length).slice());
		await map.ask('Python?');
		await map.ask('Quality?');
		expect(map.scene.search?.question).toBe('Quality?');
		expect(map.scene.search?.hits).toHaveLength(length);
		expect(map.notice).toBe('');
		expect(requests.filter((url) => url.includes('star-map-job.bin'))).toHaveLength(1);
	});

	it.each<[string, Route]>([
		['a failed request', offline],
		['the question limit', refusal(429, 'rate-limit')]
	])('plays a recorded search after %s', async (_, route) => {
		routes.embed = route;
		const map = new StarMap(file);
		await map.open('job');
		await map.ask('Something new?');
		expect(map.scene.search?.question).toBe(samples.job.searches[0].question);
		expect(map.notice).toBe(SEARCH_DOWN);
	});

	it("does not keep a star of Wen's sky that the answer takes off the screen", async () => {
		const map = new StarMap(file);
		await map.open('job');
		await map.toggleTogether();
		const { length } = samples.job.stars;
		routes.bin = () => new Response(vectors(length).slice());
		const send = held('embed');
		const asked = map.ask('Python?');
		map.pick('wen-1');
		send(embedded({}));
		await asked;
		const { search, beside, selectedId } = map.scene;
		expect([beside, selectedId, map.phase]).toEqual([
			null,
			`job-${search!.hits[0].star}`,
			'settled'
		]);
	});

	it("goes next to Wen's sky by its recorded links, and apart again", async () => {
		const map = new StarMap(file);
		await map.open('job');
		await map.toggleTogether();
		const best = samples.job.stars.map((star) => star.closest[0].similarity);
		expect(map.scene.beside).toBe(file.wen);
		expect(map.scene.selectedId).toBe(`job-${best.indexOf(Math.max(...best))}`);
		await map.toggleTogether();
		expect([map.scene.beside, map.scene.selectedId]).toEqual([null, null]);
		expect(requests).toEqual([]);
	});
});

describe('uploads', () => {
	it('sends nothing until the visitor confirms', async () => {
		const map = new StarMap(file);
		await map.choose(new File(['Some text.'], 'notes.md'));
		expect(map.pending).toEqual({ name: 'notes.md', passages: ['Some text.'], total: 1 });
		map.cancel();
		await map.confirm();
		expect([map.pending, requests]).toEqual([null, []]);

		await map.choose('Some text.');
		const confirmed = map.confirm();
		expect([map.busy, map.pending]).toEqual(['document', null]);
		await confirmed;
		expect(requests).toEqual(['/api/map/embed']);
	});

	it.each<[string, File | string, string]>([
		['an empty text', '  ', 'There is no text in it. Try another file.'],
		[
			'a file that cannot be read',
			{ name: 'a.txt', size: 1, arrayBuffer: () => Promise.reject(new Error('gone')) } as File,
			UNREADABLE
		],
		['a file that is not UTF-8', new File([new Uint8Array([0x52, 0xe9])], 'a.txt'), UNREADABLE],
		[
			'a broken PDF',
			new File(['no pdf'], 'a.pdf'),
			'No text could be read from this PDF. Paste the text instead.'
		],
		['another format', new File(['x'], 'a.docx'), 'Only TXT, Markdown and PDF work here.'],
		[
			'a huge file',
			{ name: 'a.txt', size: 21 * 1024 * 1024 } as File,
			'This file is too big. The limit is 20 MB.'
		]
	])('says why %s does not work', async (_, source, notice) => {
		const map = new StarMap(file);
		await map.choose(source);
		expect([map.notice, map.pending]).toEqual([notice, null]);
		expect(map.scene.sky).toBe(file.wen);
	});

	it.each<[string, Route, string]>([
		[
			'the daily amount is used',
			refusal(429, 'daily-limit'),
			'Uploads are used up for today. The examples still work.'
		],
		[
			'the limit is reached',
			refusal(429, 'rate-limit'),
			'That was a lot of documents. Try again in 10 minutes.'
		],
		['the server fails', refusal(503, 'unavailable'), SKY_FAILED],
		['the network fails', offline, SKY_FAILED],
		['a vector is missing', () => embedded({ texts: [] }), SKY_FAILED],
		['the answer has no vectors', () => answer({}), SKY_FAILED],
		['the vectors are a number', () => answer({ vectors: 5 }), SKY_FAILED]
	])('keeps the sky when %s', async (_, route, notice) => {
		routes.embed = route;
		const map = await uploaded();
		expect([map.notice, map.busy]).toEqual([notice, null]);
		expect(map.scene.sky).toBe(file.wen);
		expect(map.skies).toHaveLength(3);
	});

	it('adds its own tab with the passages as stars', async () => {
		const map = await uploaded();
		expect(map.scene.sky.stars.map(({ text }) => text)).toEqual([
			'One paragraph.',
			'and a bullet',
			'and another'
		]);
		expect(map.skies.at(-1)).toEqual({ id: 'own', name: 'Pasted text' });
		expect([map.recordedOn, map.scene.search, map.busy]).toEqual([null, null, null]);
		await map.open('wen');
		await map.open('own');
		expect(map.scene.sky.id).toBe('own');
	});

	it('still shows the new sky after a pick and a mode switch during the upload', async () => {
		const send = held('embed');
		const map = new StarMap(file);
		await map.choose('One paragraph.');
		const confirmed = map.confirm();
		map.pick('wen-1');
		map.setMode('keyword');
		send(embedded({ texts: ['One paragraph.'] }));
		await confirmed;
		expect([map.scene.sky.id, map.scene.selectedId, map.scene.mode]).toEqual([
			'own',
			null,
			'merged'
		]);
		expect([map.phase, map.busy]).toEqual(['asked', null]);
	});

	it('ranks a question on the upload without fetching a file', async () => {
		const map = await uploaded();
		await map.ask('bullet');
		expect(map.scene.search?.hits).toHaveLength(3);
		expect(requests).toEqual(['/api/map/embed', '/api/map/embed']);
	});

	it('keeps the sky when a question on the upload fails', async () => {
		const map = await uploaded();
		const { sky } = map.scene;
		routes.embed = offline;
		await map.ask('bullet');
		expect(map.scene.sky).toBe(sky);
		expect([map.scene.search, map.notice, map.busy]).toEqual([
			null,
			'This question could not be searched. Try again in a minute.',
			null
		]);
	});

	it("finds the closest passages when it goes next to Wen's sky", async () => {
		const map = await uploaded();
		expect(map.scene.sky.stars[0].closest).toEqual([]);
		await map.toggleTogether();
		expect(map.scene.beside).toBe(file.wen);
		expect(map.scene.sky.stars.map(({ closest }) => closest[0].star)).toEqual([0, 1, 2]);
	});

	it.each<[string, (map: StarMap) => void, string, string]>([
		['a star picked', (map) => map.pick('own-2'), 'own-2', 'merged'],
		['a mode set', (map) => map.setMode('keyword'), 'own-0', 'keyword']
	])('keeps %s while the join was pending', async (_, touch, selected, mode) => {
		const map = await uploaded();
		const send = held('bin');
		const joined = map.toggleTogether();
		touch(map);
		send(new Response(vectors(3).slice()));
		await joined;
		expect(map.scene.beside).toBe(file.wen);
		expect([map.scene.selectedId, map.scene.mode, map.phase]).toEqual([selected, mode, 'settled']);
	});

	it('joins fresh, whatever was picked or set before', async () => {
		const map = await uploaded();
		map.pick('own-2');
		map.setMode('keyword');
		await map.toggleTogether();
		expect([map.scene.selectedId, map.scene.mode, map.phase]).toEqual(['own-0', 'merged', 'asked']);
	});

	it("stays apart when Wen's vectors do not load", async () => {
		const map = await uploaded();
		routes.bin = () => new Response('gone', { status: 404 });
		await map.toggleTogether();
		expect(map.scene.beside).toBeNull();
		expect(map.notice).toBe(WEN_FAILED);
	});

	it('refuses a vector file without one vector for each star, and fetches it again', async () => {
		const map = await uploaded();
		routes.bin = () => new Response(new Uint8Array(0));
		await map.toggleTogether();
		expect([map.scene.beside, map.notice]).toEqual([null, WEN_FAILED]);
		routes.bin = () => new Response(vectors(3).slice());
		await map.toggleTogether();
		expect([map.scene.beside, map.notice]).toEqual([file.wen, '']);
	});

	it('drops the sentence of a sample that failed while the upload was pending', async () => {
		vi.doMock('$lib/data/star-map-samples.json', () => ({ default: {} }));
		const send = held('embed');
		const map = new StarMap(file);
		const opened = map.open('alice');
		void map.choose('One paragraph.');
		const confirmed = map.confirm();
		await opened;
		vi.doUnmock('$lib/data/star-map-samples.json');
		expect(map.notice).toBe(SKY_FAILED);
		send(embedded({ texts: ['One paragraph.'] }));
		await confirmed;
		expect([map.scene.sky.id, map.notice]).toEqual(['own', '']);
	});
});

describe('notices and failures', () => {
	it('keeps the sentence about a refused file when a pending question is answered', async () => {
		const send = held('search');
		const map = new StarMap(file);
		const asked = map.ask('Something new?');
		await map.choose(new File(['x'], 'a.docx'));
		send(ranked('c', 'a', 'b'));
		await asked;
		expect(map.scene.search?.question).toBe('Something new?');
		expect(map.notice).toBe('Only TXT, Markdown and PDF work here.');
	});

	it.each<[string, () => Promise<unknown>]>([
		[
			'question',
			async () => {
				routes.search = () => ranked('a', 'b', 'd');
				await new StarMap(file).ask('Something new?');
			}
		],
		[
			'sample load',
			async () => {
				vi.doMock('$lib/data/star-map-samples.json', () => ({ default: {} }));
				await new StarMap(file).open('alice');
				vi.doUnmock('$lib/data/star-map-samples.json');
			}
		],
		[
			'upload',
			async () => {
				routes.embed = offline;
				await uploaded();
			}
		],
		[
			'join',
			async () => {
				const map = await uploaded();
				routes.bin = () => new Response('gone', { status: 404 });
				await map.toggleTogether();
			}
		]
	])('warns about a failed %s', async (operation, fail) => {
		await fail();
		expect(console.warn).toHaveBeenCalledExactlyOnceWith(
			`[map] ${operation} failed`,
			expect.any(Error)
		);
	});

	// A request that stays unanswered until its time limit, which the test ends by hand.
	function unanswered() {
		const limit = new AbortController();
		const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
		vi.stubGlobal(
			'fetch',
			(_: string, init?: RequestInit) =>
				new Promise((_, reject) =>
					init?.signal?.addEventListener('abort', () => reject(new Error('timed out')))
				)
		);
		return () => {
			expect(timeout).toHaveBeenCalledWith(35_000);
			limit.abort();
		};
	}

	it('ends an upload that gets no answer', async () => {
		const map = new StarMap(file);
		await map.choose('One paragraph.');
		const expire = unanswered();
		const confirmed = map.confirm();
		expire();
		await confirmed;
		expect([map.busy, map.notice]).toEqual([null, SKY_FAILED]);
	});

	it('ends a join whose vector file gets no answer', async () => {
		const map = await uploaded();
		const expire = unanswered();
		const joined = map.toggleTogether();
		expire();
		await joined;
		expect([map.scene.beside, map.notice]).toEqual([null, WEN_FAILED]);
	});
});
