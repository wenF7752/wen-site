import { inspect } from 'node:util';
import { APICallError } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchEvent } from '$lib/types/match';
import { matchEventSchema } from '$lib/types/match-schemas';
import { createTestDb } from '$lib/server/match/pglite-rpc';
import { POST } from './+server';

type Options = Parameters<MockLanguageModelV3['doGenerate']>[0];
type Result = Awaited<ReturnType<MockLanguageModelV3['doGenerate']>>;

let db: Awaited<ReturnType<typeof createTestDb>>;
let model: MockLanguageModelV3;

vi.mock('$lib/server/supabase', () => ({ getSupabaseClient: () => db.client }));
vi.mock('$env/dynamic/private', () => ({ env: { MOONSHOT_API_KEY: 'test-key' } }));
vi.mock('$lib/server/chat-model', () => ({
	createChatModel: () => model,
	CHAT_PROVIDER_OPTIONS: {}
}));
vi.mock('$lib/server/match/retrieval', () => ({
	searchEvidence: async (queries: string[]) =>
		queries.map(() => [
			{ id: 1, text: 'Built a retrieval assistant.', title: 'RAG assistant', tier: 'work' }
		])
}));

const JD = 'We need an engineer who ships retrieval systems. '.repeat(6).trim();

const answer = (content: Result['content']): Result => ({
	content,
	finishReason: { unified: 'stop', raw: 'stop' },
	usage: {
		inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
		outputTokens: { total: 20, text: 20, reasoning: 0 }
	},
	warnings: []
});

const extraction = () =>
	answer([
		{
			type: 'text',
			text: JSON.stringify({
				isJobDescription: true,
				requirements: [{ label: 'Retrieval', queries: ['retrieval'] }]
			})
		}
	]);

const verdict = () =>
	answer([
		{
			type: 'tool-call',
			toolCallId: 'call',
			toolName: 'submit',
			input: JSON.stringify({ verdict: 'breaks', chunkId: null, quote: null, reason: 'None.' })
		}
	]);

const isExtraction = (options: Options) => options.responseFormat?.type === 'json';

function post(body: string, ip: string) {
	const request = new Request('http://localhost/api/match', { method: 'POST', body });
	const event = { request, getClientAddress: () => ip };
	return POST(event as unknown as Parameters<typeof POST>[0]) as Promise<Response>;
}

const postJd = (jd: string, ip: string) => post(JSON.stringify({ jd }), ip);

const parseLines = (text: string): MatchEvent[] =>
	text
		.trimEnd()
		.split('\n')
		.map((line) => matchEventSchema.parse(JSON.parse(line)));

const usageRows = () =>
	db.sql(
		'SELECT spent_micros::int AS spent, reserved_micros::int AS reserved, runs FROM match_usage'
	);

/** Everything the console got, with the properties of logged errors. */
let logged: string[];

beforeAll(async () => {
	db = await createTestDb();
}, 30_000);

beforeEach(async () => {
	await db.sql('TRUNCATE match_usage');
	model = new MockLanguageModelV3({
		doGenerate: async (options) => (isExtraction(options) ? extraction() : verdict())
	});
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

describe('POST /api/match', () => {
	it.each([
		['too-short', JSON.stringify({ jd: 'a'.repeat(199) })],
		['too-short', JSON.stringify({ jd: `   ${'a'.repeat(199)}   ` })],
		['too-long', JSON.stringify({ jd: 'a'.repeat(12_001) })],
		['invalid', JSON.stringify({ jd: 5 })],
		['invalid', 'not json']
	])('answers 400 %s without a model call', async (code, body) => {
		const response = await post(body, '10.0.0.1');
		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ code, error: expect.any(String) });
		expect(model.doGenerateCalls).toHaveLength(0);
		expect(await usageRows()).toEqual([]);
	});

	it('limits one IP to 5 runs', async () => {
		for (let i = 0; i < 5; i++) {
			const response = await postJd(JD, '10.0.0.2');
			expect(response.status).toBe(200);
			await response.text();
		}
		const calls = model.doGenerateCalls.length;

		const sixth = await postJd(JD, '10.0.0.2');
		expect(sixth.status).toBe(429);
		expect(sixth.headers.get('Retry-After')).toBe('600');
		expect(await sixth.json()).toEqual({ code: 'rate-limit', error: expect.any(String) });
		expect(model.doGenerateCalls).toHaveLength(calls);
	});

	it('streams one JSON event per line', async () => {
		const response = await postJd(JD, '10.0.0.3');
		expect(response.status).toBe(200);
		expect(response.headers.get('Content-Type')).toBe('application/x-ndjson');

		const text = await response.text();
		expect(text.endsWith('\n')).toBe(true);
		const events = parseLines(text);
		expect(events.map((event) => event.type)).toContain('verdict');
		expect(events.at(-1)?.type).toBe('end');
	});

	it('keeps the job description out of the logs', async () => {
		const marker = 'ZEBRA-MARKER-7731';
		model = new MockLanguageModelV3({
			doGenerate: async (options) => {
				throw new APICallError({
					message: `bad request: ${JSON.stringify(options.prompt)}`,
					url: 'https://provider.test',
					requestBodyValues: options.prompt,
					statusCode: 400
				});
			}
		});
		const response = await postJd(`${marker} ${JD}`, '10.0.0.4');
		const events = parseLines(await response.text());

		expect(events.at(-1)).toMatchObject({ type: 'fallback', reason: 'ai' });
		expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain(marker);
		expect(logged.join('\n')).toContain('AI_APICallError');
		expect(logged.join('\n')).not.toContain(marker);
	});

	it('stops the run and settles when the visitor cancels the stream', async () => {
		model = new MockLanguageModelV3({
			doGenerate: (options) =>
				isExtraction(options) ? Promise.resolve(extraction()) : new Promise<Result>(() => {})
		});
		const response = await postJd(JD, '10.0.0.5');
		const reader = response.body!.getReader();
		// The first event arrives while the run is still going.
		expect((await reader.read()).done).toBe(false);
		await vi.waitFor(() => expect(model.doGenerateCalls).toHaveLength(2));
		expect(await usageRows()).toMatchObject([{ reserved: 700_000 }]);

		await reader.cancel();

		await vi.waitFor(async () =>
			expect(await usageRows()).toMatchObject([{ reserved: 0, runs: 1 }])
		);
		expect((await usageRows())[0].spent).toBeGreaterThan(0);
		expect(model.doGenerateCalls[1].abortSignal?.aborted).toBe(true);
		expect(logged.join('\n')).not.toContain('emit failed');
	});
});
