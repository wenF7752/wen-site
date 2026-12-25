import { APICallError } from 'ai';
import { MockEmbeddingModelV3 } from 'ai/test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LogSafeError } from '../match/budget';
import { createTestDb } from '../match/pglite-rpc';
import {
	chargeDocument,
	embedTexts,
	mapDatabase,
	passageKey,
	rankDocuments,
	type MapDatabase
} from './search';

let db: Awaited<ReturnType<typeof createTestDb>>;
let model: MockEmbeddingModelV3;
let modelId: string;
let createClient: () => unknown;

vi.mock('../supabase', () => ({ getSupabaseClient: () => createClient() }));
vi.mock('$env/dynamic/private', () => ({ env: { OPENAI_API_KEY: 'test-key' } }));
vi.mock('@ai-sdk/openai', () => ({
	createOpenAI: () => ({
		embedding: (id: string) => {
			modelId = id;
			return model;
		}
	})
}));

const signal = new AbortController().signal;

/** A vector that is zero after the given values. */
const vector = (...values: number[]) => {
	const result = new Float32Array(1536);
	result.set(values);
	return result;
};

async function addDocument(content: string, ...values: number[]) {
	await db.sql(
		`INSERT INTO documents (content, metadata, embedding)
		VALUES ('${content}', '{}', '${JSON.stringify(Array.from(vector(...values)))}')`
	);
}

const spent = async () =>
	(await db.sql('SELECT spent_micros::int AS spent FROM map_usage')).map((row) => row.spent);

/** A database whose calls give what `answer` gives for the signal of the call. */
const answering = (answer: (signal: AbortSignal) => ReturnType<typeof failure>): MapDatabase => ({
	rpc: () => ({ abortSignal: answer })
});

const failure = async () => ({
	data: null,
	error: { code: '42501', message: 'denied: SECRET' },
	status: 403
});

const calls = {
	rank_documents: (database: MapDatabase) => rankDocuments(database, 'SECRET', vector(1)),
	charge_map_spend: (database: MapDatabase) => chargeDocument(database, ['SECRET'])
};

// The PGlite client types its error with a message only, which TypeScript does not match to the
// optional code of MapDatabase. At run time it answers the same shape.
const pglite = () => db.client as MapDatabase;

beforeAll(async () => {
	db = await createTestDb();
}, 30_000);

beforeEach(async () => {
	await db.sql('TRUNCATE map_usage, documents RESTART IDENTITY');
});

afterEach(() => {
	vi.restoreAllMocks();
});

afterAll(async () => {
	await db.close();
});

describe('passageKey', () => {
	it('is the first 16 hex characters of SHA-256 over the text', () => {
		expect(passageKey('abc')).toBe('ba7816bf8f01cfea');
		expect(passageKey('abc')).toBe(passageKey('abc'));
		expect(passageKey('abc ')).not.toBe(passageKey('abc'));
	});
});

describe('embedTexts', () => {
	it('gives one vector per text, in order', async () => {
		model = new MockEmbeddingModelV3({
			maxEmbeddingsPerCall: 200,
			doEmbed: async ({ values }) => ({
				embeddings: values.map((value) => [Number(value)]),
				warnings: []
			})
		});
		const texts = ['3', '1', '2'];
		expect(await embedTexts(texts, signal)).toEqual(texts.map((t) => Float32Array.of(Number(t))));
		expect(modelId).toBe('text-embedding-3-small');
	});

	it('keeps the text out of a provider failure', async () => {
		model = new MockEmbeddingModelV3({
			doEmbed: async () => {
				throw new APICallError({
					message: 'bad input: SECRET',
					url: 'https://example.test',
					requestBodyValues: { input: 'SECRET' },
					statusCode: 500
				});
			}
		});
		const error: Error = await embedTexts(['SECRET'], signal).catch((err) => err);
		expect(error).toBeInstanceOf(LogSafeError);
		expect(error.message).toBe('Embedding error: AI_APICallError 500');
		expect(error.cause).toBeUndefined();
	});
});

describe('rankDocuments', () => {
	it('gives the keys in merged order with both ranks', async () => {
		await addDocument('General note', 1, 0);
		await addDocument('Deployed services with Kubernetes', 1, 1);
		await addDocument('Wrote Rust tools', 0, 1);
		expect(await rankDocuments(pglite(), 'kubernetes rust', vector(1))).toEqual([
			{ key: passageKey('Deployed services with Kubernetes'), keyword: 1, vector: 2 },
			{ key: passageKey('Wrote Rust tools'), keyword: 2, vector: 3 },
			{ key: passageKey('General note'), keyword: null, vector: 1 }
		]);
	});

	it('throws when the knowledge base is empty', async () => {
		await expect(calls.rank_documents(pglite())).rejects.toThrow(
			new LogSafeError('Supabase rank_documents error: documents is empty')
		);
	});
});

describe('chargeDocument', () => {
	it('books the UTF-8 byte price of all texts, rounded up', async () => {
		// 17 characters of 3 bytes and 50 of 1 byte: 101 bytes at 50 bytes per micro-dollar.
		expect(await chargeDocument(pglite(), ['星'.repeat(17), 'a'.repeat(50)])).toBe(true);
		expect(await spent()).toEqual([3]);
	});

	it('returns false above 500,000 micro-dollars a day', async () => {
		await db.sql(
			`INSERT INTO map_usage (day, spent_micros) VALUES ((NOW() AT TIME ZONE 'UTC')::date, 499999)`
		);
		expect(await chargeDocument(pglite(), ['a'])).toBe(true);
		expect(await chargeDocument(pglite(), ['a'])).toBe(false);
		expect(await spent()).toEqual([500_000]);
	});
});

describe('mapDatabase', () => {
	it('gives the Supabase client', () => {
		const client = { rpc: vi.fn() };
		createClient = () => client;
		expect(mapDatabase()).toBe(client);
	});

	it('names the settings when the client cannot be made, without the cause', () => {
		createClient = () => {
			throw new Error('Invalid URL: SECRET');
		};
		expect(mapDatabase).toThrow(new LogSafeError('Supabase settings missing or invalid'));
		expect(mapDatabase).toThrow(LogSafeError);
	});
});

describe.each(Object.entries(calls))('a failing %s call', (name, run) => {
	it('passes on the status and code of a database error, not its message', async () => {
		await expect(run(answering(failure))).rejects.toThrow(
			new LogSafeError(`Supabase ${name} error 403 42501`)
		);
	});

	it('says that the database is unreachable when no answer has a status', async () => {
		const unanswered = async () => ({
			data: null,
			error: { code: '', message: 'TypeError: fetch failed: SECRET' },
			status: 0
		});
		await expect(run(answering(unanswered))).rejects.toThrow(
			new LogSafeError(`Supabase ${name} error unreachable`)
		);
	});

	const thrown = new TypeError('bad request: SECRET');
	it.each<[string, MapDatabase]>([
		[
			'throws',
			{
				rpc: () => {
					throw thrown;
				}
			}
		],
		['rejects', answering(() => Promise.reject(thrown))]
	])('passes on only the name of the error when the database client %s', async (_, database) => {
		const error: Error = await run(database).catch((err) => err);
		expect(error).toBeInstanceOf(LogSafeError);
		expect(error.message).toBe(`Supabase ${name} error TypeError`);
		expect(error.cause).toBeUndefined();
	});

	it('gives up after 3 seconds', async () => {
		const limit = new AbortController();
		const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
		const stalled = answering(
			(signal) =>
				new Promise((resolve) => signal.addEventListener('abort', () => resolve(failure())))
		);
		const failed = expect(run(stalled)).rejects.toThrow(
			new LogSafeError(`Supabase ${name} error timeout`)
		);
		limit.abort();
		await failed;
		expect(timeout).toHaveBeenCalledWith(3000);
	});
});
