// Records the star map: the stars and example searches of the knowledge base and of the two sample
// documents. Run with `node evals/gate/run.mjs ../star-map/record <memory|live>`. `memory` searches
// an in-memory database filled from this checkout, `live` reads the site database and writes
// nothing to it.

import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { format, resolveConfig } from 'prettier';
import { portfolioContent } from '$lib/data/portfolio-content';
import { layoutSky } from '$lib/map/layout';
import { passageTitle, splitPassages } from '$lib/map/passages';
import { closestStars, rankPassages } from '$lib/map/ranks';
import { embedTexts } from '$lib/server/embedding';
import { passageKey, rankDocuments, type MapDatabase } from '$lib/server/map/search';
import { createTestDb } from '$lib/server/match/pglite-rpc';
import { getSupabaseClient } from '$lib/server/supabase';
import type { Search, Sky, SkyId } from '$lib/types/star-map';
import type { ResultLine } from '../gate/record';

const EMBED_TIMEOUT_MS = 60_000;

// The first four are queries that /match wrote in the recorded gate runs.
const WEN_QUESTIONS = [
	'Model Context Protocol integration GitHub',
	'token usage spending controls',
	'Docker CI/CD pipeline project',
	'LLM evaluation release gating',
	'What did Wen do to stop hallucinations?'
];
const ALICE_QUESTIONS = [
	'Why does Alice follow the rabbit?',
	'What happens when she drinks from the bottle?',
	'How does everyone get dry?',
	'Who is Dinah?'
];
const JOB_QUESTIONS = ['Do I need to know Python?', 'Who checks the quality of answers?'];

interface KnowledgeBase {
	db: MapDatabase;
	vectors: Float32Array[]; // in the order of portfolioContent
}

const embed = (texts: string[]) => embedTexts(texts, AbortSignal.timeout(EMBED_TIMEOUT_MS));

async function memoryBase(): Promise<KnowledgeBase> {
	const db = await createTestDb();
	const vectors = await embed(portfolioContent.map(({ text }) => text));
	const quoted = (value: string) => `'${value.replaceAll("'", "''")}'`;
	for (const [i, { text, metadata }] of portfolioContent.entries()) {
		const values = [text, JSON.stringify(metadata), JSON.stringify(Array.from(vectors[i]))];
		await db.sql(
			`INSERT INTO documents (content, metadata, embedding) VALUES (${values.map(quoted).join(', ')})`
		);
	}
	// The PGlite client types its error without the optional code, and answers the same shape.
	return { db: db.client as MapDatabase, vectors };
}

async function liveBase(): Promise<KnowledgeBase> {
	const db = getSupabaseClient();
	const { data, error } = await db.from('documents').select('content, embedding');
	if (error) throw new Error(`Supabase documents error: ${error.code}`);
	const stored = new Map<string, string>(data.map((row) => [row.content, row.embedding]));
	// The map is checked against this checkout, so the table has to hold exactly its passages.
	if (
		data.length !== portfolioContent.length ||
		portfolioContent.some(({ text }) => !stored.has(text))
	) {
		throw new Error('documents differs from portfolioContent: run scripts/ingest.ts first');
	}
	const vectors = portfolioContent.map(({ text }) =>
		Float32Array.from(JSON.parse(stored.get(text)!))
	);
	return { db, vectors };
}

// The passage that /match quoted most often for this query, the earlier one on a tie.
function citedStar(query: string, lines: ResultLine[]): number | null {
	const counts = portfolioContent.map(() => 0);
	for (const { searches, quote } of lines) {
		if (!quote || !searches.includes(query)) continue;
		const star = portfolioContent.findIndex(({ text }) => text.includes(quote));
		if (star >= 0) counts[star]++;
	}
	const most = Math.max(...counts);
	return most ? counts.indexOf(most) : null;
}

async function wenSky({ db, vectors }: KnowledgeBase): Promise<Sky> {
	const lines: ResultLine[] = readFileSync(
		join(import.meta.dirname, '../gate/results/live.ndjson'),
		'utf8'
	)
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line));
	const keys = portfolioContent.map(({ text }) => passageKey(text));
	const { wide, tall, near } = await layoutSky(vectors);
	const questionVectors = await embed(WEN_QUESTIONS);

	const searches: Search[] = [];
	for (const [i, question] of WEN_QUESTIONS.entries()) {
		const ranked = await rankDocuments(db, question, questionVectors[i]);
		searches.push({
			question,
			cited: citedStar(question, lines),
			hits: ranked.map(({ key, keyword, vector }) => ({
				star: keys.indexOf(key),
				keyword,
				vector
			}))
		});
	}

	const stars = portfolioContent.map(({ text, metadata }, i) => ({
		key: keys[i],
		title: metadata.title,
		tier: metadata.evidence,
		text,
		wide: wide[i],
		tall: tall[i],
		closest: []
	}));
	return { id: 'wen', name: "Wen's work", stars, near, searches };
}

async function sampleSky(
	id: SkyId,
	name: string,
	source: string,
	questions: string[],
	wenVectors: Float32Array[]
) {
	const { passages } = splitPassages(source);
	const vectors = await embed(passages);
	const questionVectors = await embed(questions);
	const { wide, tall, near } = await layoutSky(vectors);

	const stars = passages.map((text, i) => ({
		key: '',
		title: passageTitle(text),
		tier: null,
		text,
		wide: wide[i],
		tall: tall[i],
		closest: closestStars(vectors[i], wenVectors)
	}));
	const searches = questions.map((question, i) => ({
		question,
		cited: null,
		hits: rankPassages(question, questionVectors[i], passages, vectors)
	}));
	const sky: Sky = { id, name, stars, near, searches };
	return { sky, vectors };
}

// A failed publish leaves the old set whole: every file is written beside its target first, and a
// failed rename puts back the targets that are already replaced.
export function writeAll(dir: string, files: [string, string | Buffer][]): void {
	const temp = (name: string) => join(dir, `${name}.tmp`);
	const previous = files.map(([name]) => {
		const path = join(dir, name);
		return { path, content: existsSync(path) ? readFileSync(path) : null };
	});
	let renamed = 0;
	try {
		for (const [name, content] of files) writeFileSync(temp(name), content);
		for (const [name] of files) {
			renameSync(temp(name), join(dir, name));
			renamed++;
		}
	} catch (err) {
		for (const { path, content } of previous.slice(0, renamed)) {
			if (content) writeFileSync(path, content);
			else rmSync(path);
		}
		throw err;
	} finally {
		for (const [name] of files) rmSync(temp(name), { force: true });
	}
}

export async function main(args: string[]): Promise<void> {
	const [mode] = args;
	if (mode !== 'memory' && mode !== 'live') throw new Error('Give the mode: memory or live');

	const base = await (mode === 'memory' ? memoryBase() : liveBase());
	const wen = await wenSky(base);
	const alice = await sampleSky(
		'alice',
		'Alice in Wonderland',
		readFileSync(join(import.meta.dirname, 'alice.txt'), 'utf8'),
		ALICE_QUESTIONS,
		base.vectors
	);
	const posting = JSON.parse(readFileSync(join(import.meta.dirname, '../demo-jd.json'), 'utf8'));
	const job = await sampleSky('job', 'A job posting', posting.jd, JOB_QUESTIONS, base.vectors);

	const out = join(import.meta.dirname, '../../src/lib/data');
	const recordedOn = new Date().toISOString().slice(0, 10);
	// Formatted like the rest of the repository. The plugins of the config are not for JSON.
	const json = async (name: string, data: object): Promise<[string, string]> => {
		const filepath = join(out, name);
		const config = await resolveConfig(filepath);
		return [name, await format(JSON.stringify(data), { ...config, plugins: [], filepath })];
	};
	// A Float32Array holds its numbers little-endian on every machine that runs this.
	const bin = (name: string, vectors: Float32Array[]): [string, Buffer] => [
		name,
		Buffer.concat(vectors.map((v) => Buffer.from(v.buffer, v.byteOffset, v.byteLength)))
	];
	const files = [
		await json('star-map.json', { recordedOn, wen }),
		await json('star-map-samples.json', { recordedOn, alice: alice.sky, job: job.sky }),
		bin('star-map-wen.bin', base.vectors),
		bin('star-map-alice.bin', alice.vectors),
		bin('star-map-job.bin', job.vectors)
	];
	writeAll(out, files);
	console.log(
		`Recorded ${wen.stars.length}, ${alice.sky.stars.length} and ${job.sky.stars.length} stars from the ${mode} database.`
	);
}
