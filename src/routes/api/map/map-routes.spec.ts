import { inspect } from 'node:util';
import { APICallError } from 'ai';
import { MockEmbeddingModelV3 } from 'ai/test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mapFile from '$lib/data/star-map.json';
import { createTestDb } from '$lib/server/match/pglite-rpc';
import type { MapDatabase } from '$lib/server/map/search';
import { mapEmbedResponseSchema, mapSearchResponseSchema } from '$lib/types/star-map-schemas';
import { POST as embed } from './embed/+server';
import { POST as search } from './search/+server';

let db: Awaited<ReturnType<typeof createTestDb>>;
let client: MapDatabase | undefined;
let model: MockEmbeddingModelV3;

// An undefined client stands for missing settings.
vi.mock('$lib/server/supabase', () => ({
	getSupabaseClient: () => {
		if (!client) throw new Error('Missing Supabase environment variables');
		return client;
	}
}));
vi.mock('$env/dynamic/private', () => ({ env: { OPENAI_API_KEY: 'test-key' } }));
vi.mock('@ai-sdk/openai', () => ({ createOpenAI: () => ({ embedding: () => model }) }));

/** The vector that the provider gives for the text at `index` of a call. */
const vector = (index: number) => {
	const result = new Float32Array(1536);
	result.set([index + 1, 0.5, -0.25]);
	return result;
};

const provider = () =>
	new MockEmbeddingModelV3({
		maxEmbeddingsPerCall: 200,
		doEmbed: async ({ values }) => ({
			embeddings: values.map((_, i) => Array.from(vector(i))),
			warnings: []
		})
	});

function post(handler: typeof search | typeof embed, body: unknown, ip: string) {
	const request = new Request('http://localhost/api/map', {
		method: 'POST',
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
	const event = { request, getClientAddress: () => ip };
	// The two handlers differ only in the route id of their event type.
	return (handler as typeof search)(
		event as unknown as Parameters<typeof search>[0]
	) as Promise<Response>;
}

const question = (text: string) => ({ kind: 'question', text });
const document = (...texts: string[]) => ({ kind: 'document', texts });

// Each call comes from a new IP, so that only the tests of the rate limits reach them.
let visitors = 0;
const newIp = () => `10.1.0.${++visitors}`;
const askSearch = (text: string, ip = newIp()) => post(search, { question: text }, ip);
const askEmbed = (body: unknown, ip = newIp()) => post(embed, body, ip);

const usage = () =>
	db.sql('SELECT spent_micros::int AS spent, documents::int AS documents FROM map_usage');

async function expectError(response: Response, status: number, code: string) {
	expect(response.status).toBe(status);
	expect(await response.json()).toEqual({ code, error: expect.any(String) });
}

/** Everything the console got, with the properties of logged errors. */
let logged: string[];

beforeAll(async () => {
	db = await createTestDb();
	await db.sql(
		`INSERT INTO documents (content, metadata, embedding)
		VALUES ('Deployed services with Kubernetes', '{}', '${JSON.stringify(Array.from(vector(0)))}')`
	);
}, 30_000);

beforeEach(async () => {
	await db.sql('TRUNCATE map_usage');
	// The PGlite client types its error with a message only, which TypeScript does not match to
	// the optional code of MapDatabase. At run time it answers the same shape.
	client = db.client as MapDatabase;
	model = provider();
	logged = [];
	for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
		vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
			logged.push(inspect(args, { depth: Infinity }));
		});
	}
});

afterEach(() => {
	vi.restoreAllMocks();
});

afterAll(async () => {
	await db.close();
});

describe('bounds', () => {
	it('takes a question of 200 characters and not of 201, on both endpoints', async () => {
		expect((await askSearch('a'.repeat(200))).status).toBe(200);
		expect((await askEmbed(question('a'.repeat(200)))).status).toBe(200);
		await expectError(await askSearch('a'.repeat(201)), 400, 'invalid');
		await expectError(await askEmbed(question('a'.repeat(201))), 400, 'invalid');
		expect(model.doEmbedCalls).toHaveLength(2);
	});

	it('takes 120 texts of 1200 characters and not more', async () => {
		const full = Array<string>(120).fill('a'.repeat(1200));
		expect((await askEmbed(document(...full))).status).toBe(200);
		await expectError(await askEmbed(document(...full, 'a')), 400, 'invalid');
		await expectError(await askEmbed(document('a'.repeat(1201))), 400, 'invalid');
		expect(model.doEmbedCalls).toHaveLength(1);
	});

	it.each([
		['search, empty question', search, { question: '' }],
		['search, blank question', search, { question: '   ' }],
		['search, not JSON', search, 'not json'],
		['embed, empty question', embed, question('')],
		['embed, blank question', embed, question('   ')],
		['embed, no texts', embed, document()],
		['embed, empty text', embed, document('a', '')],
		['embed, blank text', embed, document('   ')],
		['embed, no kind', embed, { text: 'a' }],
		['embed, not JSON', embed, 'not json']
	])('answers 400 without a provider call: %s', async (_, handler, body) => {
		await expectError(await post(handler, body, newIp()), 400, 'invalid');
		expect(model.doEmbedCalls).toHaveLength(0);
		expect(await usage()).toEqual([]);
	});
});

describe('answers', () => {
	it('gives the ranked passages of a question', async () => {
		const response = await askSearch('kubernetes');
		expect(response.status).toBe(200);
		expect(mapSearchResponseSchema.parse(await response.json()).passages).toEqual([
			{ key: expect.stringMatching(/^[0-9a-f]{16}$/), keyword: 1, vector: 1 }
		]);
	});

	it('gives the provider numbers as base64 little-endian floats, text after text', async () => {
		const response = await askEmbed(document('first', 'second'));
		expect(response.status).toBe(200);
		const bytes = Buffer.from(
			mapEmbedResponseSchema.parse(await response.json()).vectors,
			'base64'
		);
		const numbers = Array.from({ length: bytes.length / 4 }, (_, i) => bytes.readFloatLE(i * 4));
		expect(numbers).toEqual([...vector(0), ...vector(1)]);
	});

	it('books a document and not a question', async () => {
		await askSearch('kubernetes');
		await askEmbed(question('kubernetes'));
		expect(await usage()).toEqual([]);
		await askEmbed(document('a'.repeat(100)));
		expect(await usage()).toEqual([{ spent: 2, documents: 1 }]);
	});
});

describe('a stale map', () => {
	const recorded = mapFile.wen.stars.map(({ text }) => text);
	const holding = (texts: string[]): MapDatabase => {
		const data = texts.map((content, i) => ({ content, keyword_rank: null, vector_rank: i + 1 }));
		return { rpc: () => ({ abortSignal: async () => ({ data, error: null }) }) };
	};

	it('logs nothing while the database holds the passages of the map', async () => {
		client = holding(recorded);
		expect((await askSearch('SECRET')).status).toBe(200);
		expect(logged).toEqual([]);
	});

	it.each([
		['one more passage', [...recorded, 'new']],
		['one passage less', recorded.slice(1)],
		['one changed passage', [...recorded.slice(1), 'new']]
	])('logs one fixed line and still answers with %s', async (_, texts) => {
		client = holding(texts);
		const response = await askSearch('SECRET');
		expect(response.status).toBe(200);
		const { passages } = mapSearchResponseSchema.parse(await response.json());
		expect(passages).toHaveLength(texts.length);
		expect(logged).toEqual([inspect(['[map] the recorded map is stale'])]);
	});
});

describe('limits', () => {
	it('limits one IP to 10 questions a minute over both endpoints', async () => {
		for (let i = 0; i < 5; i++) {
			expect((await askSearch('kubernetes', '10.2.0.1')).status).toBe(200);
			expect((await askEmbed(question('kubernetes'), '10.2.0.1')).status).toBe(200);
		}
		for (const refused of [
			await askSearch('SECRET', '10.2.0.1'),
			await askEmbed(question('SECRET'), '10.2.0.1')
		]) {
			expect(refused.headers.get('Retry-After')).toBe('60');
			await expectError(refused, 429, 'rate-limit');
		}
		expect(model.doEmbedCalls).toHaveLength(10);
		// Documents have their own count.
		expect((await askEmbed(document('a'), '10.2.0.1')).status).toBe(200);
		expect(logged.join('\n')).not.toContain('SECRET');
	});

	it('limits one IP to 6 documents in 10 minutes', async () => {
		for (let i = 0; i < 6; i++) {
			expect((await askEmbed(document('a'), '10.2.0.2')).status).toBe(200);
		}
		const seventh = await askEmbed(document('SECRET'), '10.2.0.2');
		expect(seventh.headers.get('Retry-After')).toBe('600');
		await expectError(seventh, 429, 'rate-limit');
		expect(model.doEmbedCalls).toHaveLength(6);
		expect(await usage()).toEqual([{ spent: 6, documents: 6 }]);
		expect(logged.join('\n')).not.toContain('SECRET');
	});

	it('refuses a document when the day is used up, without a provider call', async () => {
		await db.sql(
			`INSERT INTO map_usage (day, spent_micros) VALUES ((NOW() AT TIME ZONE 'UTC')::date, 500000)`
		);
		const response = await askEmbed(document('SECRET'));
		expect(response.headers.get('Retry-After')).toBeNull();
		await expectError(response, 429, 'daily-limit');
		expect(model.doEmbedCalls).toHaveLength(0);
		expect(logged.join('\n')).not.toContain('SECRET');
	});
});

const requests = {
	'a search': () => askSearch('SECRET'),
	'a question': () => askEmbed(question('SECRET')),
	'a document': () => askEmbed(document('SECRET'))
};

describe('faults', () => {
	it.each(Object.entries(requests))(
		'answers 503 to %s when the provider fails',
		async (_, send) => {
			model = new MockEmbeddingModelV3({
				doEmbed: async () => {
					throw new APICallError({
						message: 'bad input: SECRET',
						url: 'https://provider.test',
						requestBodyValues: { input: 'SECRET' },
						statusCode: 500
					});
				}
			});
			await expectError(await send(), 503, 'unavailable');
			expect(logged.join('\n')).toContain('AI_APICallError 500');
			expect(logged.join('\n')).not.toContain('SECRET');
		}
	);

	it.each([
		['a search', requests['a search']],
		['a document', requests['a document']]
	])('answers 503 to %s when the database gives an error', async (_, send) => {
		const result = Promise.resolve({
			data: null,
			error: { code: '42501', message: 'denied: SECRET' },
			status: 403
		});
		client = { rpc: () => ({ abortSignal: () => result }) };
		await expectError(await send(), 503, 'unavailable');
		expect(logged.join('\n')).toContain('403 42501');
		expect(logged.join('\n')).not.toContain('SECRET');
	});

	it.each([
		['a search', requests['a search']],
		['a document', requests['a document']]
	])('answers 503 to %s without the Supabase settings', async (_, send) => {
		client = undefined;
		await expectError(await send(), 503, 'unavailable');
		expect(logged.join('\n')).toContain('Supabase settings missing or invalid');
	});

	it.each([
		['a search', requests['a search']],
		['a document', requests['a document']]
	])('answers 503 to %s when the database call throws', async (_, send) => {
		client = {
			rpc: () => {
				throw new Error('unreachable: SECRET');
			}
		};
		await expectError(await send(), 503, 'unavailable');
		expect(logged.join('\n')).not.toContain('SECRET');
	});
});
