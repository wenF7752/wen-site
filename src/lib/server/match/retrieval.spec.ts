import { APICallError } from 'ai';
import { MockEmbeddingModelV3 } from 'ai/test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDb } from './pglite-rpc';
import { searchEvidence } from './retrieval';

let db: Awaited<ReturnType<typeof createTestDb>>;
let model: MockEmbeddingModelV3;

vi.mock('../supabase', () => ({ getSupabaseClient: () => db.client }));
vi.mock('$env/dynamic/private', () => ({ env: { OPENAI_API_KEY: 'test-key' } }));
vi.mock('@ai-sdk/openai', () => ({ createOpenAI: () => ({ embedding: () => model }) }));

/** A vector on one axis, so two different axes are unrelated. */
const axis = (index: number) => Array.from({ length: 1536 }, (_, i) => (i === index ? 1 : 0));

/** Each query embeds on the axis that its last character names. */
const embedder = () =>
	new MockEmbeddingModelV3({
		maxEmbeddingsPerCall: 100,
		doEmbed: async ({ values }) => ({
			embeddings: values.map((value) => axis(Number(value.at(-1)))),
			warnings: []
		})
	});

const signal = new AbortController().signal;

async function addDocument(content: string, metadata: object, index: number) {
	await db.sql(
		`INSERT INTO documents (content, metadata, embedding)
		VALUES ('${content}', '${JSON.stringify(metadata)}', '${JSON.stringify(axis(index))}')`
	);
}

beforeAll(async () => {
	db = await createTestDb();
}, 30_000);

beforeEach(async () => {
	model = embedder();
	await db.sql('TRUNCATE documents RESTART IDENTITY');
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

afterAll(async () => {
	await db.close();
});

/** Makes the search answer what `answer` gives for the signal of the call. */
function answerSearch(answer: (signal: AbortSignal) => Promise<unknown>) {
	vi.spyOn(db.client, 'rpc').mockReturnValue({ abortSignal: answer } as never);
}

describe('searchEvidence', () => {
	it('returns one list per query in order, at most 4 chunks each', async () => {
		for (let i = 0; i < 6; i++) {
			await addDocument(`Note ${i}`, { title: `Title ${i}`, evidence: 'work' }, i);
		}
		const lists = await searchEvidence(['zz 5', 'zz 2'], signal);
		expect(lists.map((list) => list.length)).toEqual([4, 4]);
		expect(lists[0][0]).toEqual({ id: 6, text: 'Note 5', title: 'Title 5', tier: 'work' });
		expect(lists[1][0]).toEqual({ id: 3, text: 'Note 2', title: 'Title 2', tier: 'work' });
		expect(model.doEmbedCalls).toHaveLength(1);
	});

	it('gives a row without title or tier its category label and the lowest tier', async () => {
		await addDocument('Old row', { category: 'workflow' }, 0);
		const [[chunk]] = await searchEvidence(['zz 0'], signal);
		expect(chunk).toMatchObject({ title: 'AI Workflow', tier: 'listed' });
	});

	it('cuts chunk text to 1200 bytes without splitting a character', async () => {
		await addDocument(`a${'é'.repeat(1000)}`, {}, 0);
		const [[chunk]] = await searchEvidence(['zz 0'], signal);
		expect(chunk.text).toBe(`a${'é'.repeat(599)}`);
	});

	it('keeps the query text out of an embedding failure', async () => {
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
		const error: Error = await searchEvidence(['SECRET'], signal).catch((err) => err);
		expect(error.message).toBe('Embedding error: AI_APICallError 500');
		expect(error.cause).toBeUndefined();
	});

	it('throws a fixed message when the database fails', async () => {
		await db.sql('ALTER TABLE documents RENAME TO moved');
		try {
			await expect(searchEvidence(['zz 0'], signal)).rejects.toThrow(/^Supabase retrieval error$/);
		} finally {
			await db.sql('ALTER TABLE moved RENAME TO documents');
		}
	});

	it('passes on the status and code of a database error, not its message', async () => {
		answerSearch(async () => ({
			data: null,
			error: { code: '42501', message: 'denied: SECRET' },
			status: 403
		}));
		await expect(searchEvidence(['SECRET'], signal)).rejects.toThrow(
			/^Supabase retrieval error 403 42501$/
		);
	});

	it('throws when the knowledge base is empty', async () => {
		await expect(searchEvidence(['zz 0'], signal)).rejects.toThrow(
			/^Supabase retrieval error: documents is empty$/
		);
	});

	it('gives up a search after 5 seconds and clears its timer', async () => {
		vi.useFakeTimers();
		answerSearch(
			(limit) =>
				new Promise((resolve) =>
					limit.addEventListener('abort', () => resolve({ data: null, error: {} }))
				)
		);
		const failed = expect(searchEvidence(['zz 0'], signal)).rejects.toThrow(
			'Supabase retrieval error timeout'
		);
		await vi.advanceTimersByTimeAsync(5000);
		await failed;
		expect(vi.getTimerCount()).toBe(0);
	});
});
