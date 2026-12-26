import { MockLanguageModelV3 } from 'ai/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_REQUIREMENTS, type MatchEvent } from '$lib/types/match';
import { matchEventSchema } from '$lib/types/match-schemas';
import { LogSafeError } from '../log-safe';
import { runMatch } from './agent';
import { costMicros, extractWorstCaseMicros, judgeWorstCaseMicros } from './budget';
import type { EvidenceChunk } from './evidence';

type Options = Parameters<MockLanguageModelV3['doGenerate']>[0];
type Result = Awaited<ReturnType<MockLanguageModelV3['doGenerate']>>;

let model: MockLanguageModelV3;
const rpc = vi.fn();
const search = vi.fn();

vi.mock('../supabase', () => ({
	getSupabaseClient: () => ({
		// Sends on await, like the query builder of supabase-js.
		rpc(name: string, args: unknown) {
			let signal: AbortSignal | undefined;
			return {
				abortSignal(limit: AbortSignal) {
					signal = limit;
					return this;
				},
				then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) =>
					rpc(name, args, signal).then(resolve, reject)
			};
		}
	})
}));
vi.mock('$env/dynamic/private', () => ({ env: { MOONSHOT_API_KEY: 'test-key' } }));
vi.mock('../chat-model', () => ({ createChatModel: () => model, CHAT_PROVIDER_OPTIONS: {} }));
vi.mock('./retrieval', () => ({
	searchEvidence: (queries: string[], signal: AbortSignal) => search(queries, signal)
}));

const JD = 'We need an engineer who ships retrieval systems. '.repeat(6).trim();

const work: EvidenceChunk = {
	id: 1,
	text: 'Built a retrieval assistant that answers student questions with citations.',
	title: 'RAG assistant',
	tier: 'work'
};
const small: EvidenceChunk = {
	id: 2,
	text: 'This website has a chat that searches a small knowledge base.',
	title: 'This website',
	tier: 'small'
};
const late: EvidenceChunk = {
	id: 3,
	text: 'Deployed containers with a build pipeline for every release.',
	title: 'Delivery',
	tier: 'work'
};

const holds = {
	verdict: 'holds',
	chunkId: 1,
	quote: 'Built a retrieval assistant that answers',
	reason: 'Shipped work.'
};
const breaks = { verdict: 'breaks', chunkId: null, quote: null, reason: 'Nothing shows it.' };

const usage = {
	inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
	outputTokens: { total: 20, text: 20, reasoning: 0 }
};
const CALL_COST = costMicros({ inputTokens: 100, outputTokens: 20 })!;

const object = (value: unknown): Result => ({
	content: [{ type: 'text', text: JSON.stringify(value) }],
	finishReason: { unified: 'stop', raw: 'stop' },
	usage,
	warnings: []
});

const toolCall = (toolName: string, input: unknown): Result => ({
	content: [{ type: 'tool-call', toolCallId: 'call', toolName, input: JSON.stringify(input) }],
	finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
	usage,
	warnings: []
});

const extraction = (labels: string[], isJobDescription = true) =>
	object({
		isJobDescription,
		requirements: labels.map((label) => ({ label, queries: [`${label} one`, `${label} two`] }))
	});

const isExtraction = (options: Options) => options.responseFormat?.type === 'json';

const promptText = (options: Options) =>
	options.prompt
		.map(({ content }) =>
			typeof content === 'string'
				? content
				: content.map((part) => (part.type === 'text' ? part.text : '')).join('')
		)
		.join('\n');

const labelOf = (options: Options) => /^Requirement: (.*)$/m.exec(promptText(options))![1];

const toolNames = (options: Options) => (options.tools ?? []).map((tool) => tool.name);

/** A model call that never answers and ignores its abort signal. */
const never = () => new Promise<Result>(() => {});

function useModel(
	labels: string[],
	judge: (options: Options) => Result | Promise<Result> = () => toolCall('submit', holds)
) {
	model = new MockLanguageModelV3({
		doGenerate: async (options) => (isExtraction(options) ? extraction(labels) : judge(options))
	});
}

const events: MatchEvent[] = [];

const start = (signal = new AbortController().signal) =>
	runMatch({ jd: JD, signal, emit: (event) => events.push(event) });

async function run() {
	await start();
	return events;
}

const ofType = <T extends MatchEvent['type']>(type: T) =>
	events.filter((event): event is Extract<MatchEvent, { type: T }> => event.type === type);

const settled = (): number[] =>
	rpc.mock.calls.filter(([name]) => name === 'settle_match_spend').map(([, args]) => args.p_actual);

/** A database call that answers only when its time limit aborts it, with an error. */
function stall(stalled: string) {
	vi.useFakeTimers();
	// Fake timers do not drive the native AbortSignal.timeout.
	vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
		const limit = new AbortController();
		setTimeout(() => limit.abort(), ms);
		return limit.signal;
	});
	rpc.mockImplementation((name: string, _args: unknown, signal?: AbortSignal) => {
		if (name !== stalled) return Promise.resolve({ data: '2026-12-24', error: null });
		return new Promise((resolve) => {
			signal?.addEventListener('abort', () =>
				resolve({ data: null, error: { message: 'TimeoutError' } })
			);
		});
	});
}

function expectClosedSteps() {
	const ids = (type: 'step-start' | 'step-end') => ofType(type).map((event) => event.id);
	expect(ids('step-end').sort()).toEqual(ids('step-start').sort());
}

beforeEach(() => {
	events.length = 0;
	rpc.mockReset().mockImplementation(async (name: string) => ({
		data: name === 'reserve_match_spend' ? '2026-12-24' : null,
		error: null
	}));
	search.mockReset().mockImplementation(async (queries: string[]) => queries.map(() => [work]));
	useModel(['Retrieval', 'Kubernetes']);
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('runMatch', () => {
	it('streams a whole run and settles the real cost', async () => {
		useModel(['Retrieval', 'Kubernetes'], (options) =>
			toolCall('submit', labelOf(options) === 'Retrieval' ? holds : breaks)
		);
		await run();

		for (const event of events) expect(matchEventSchema.safeParse(event).success).toBe(true);
		expectClosedSteps();
		expect(events.at(-1)?.type).toBe('end');
		expect(ofType('verdict')).toMatchObject([
			{
				requirementId: 'r1',
				verdict: 'holds',
				quote: holds.quote,
				evidenceTitle: 'RAG assistant',
				searches: ['Retrieval one', 'Retrieval two']
			},
			{ requirementId: 'r2', verdict: 'breaks', quote: null, evidenceTitle: null }
		]);
		expect(ofType('step-start').map((event) => event.kind)).toEqual([
			'read',
			'search',
			'judge',
			'judge',
			'check',
			'check'
		]);
		expect(search).toHaveBeenCalledTimes(1);
		expect(settled()).toEqual([3 * CALL_COST]);
		for (const options of model.doGenerateCalls) {
			expect(options.maxOutputTokens).toBe(isExtraction(options) ? 2500 : 1000);
			if (!isExtraction(options)) expect(promptText(options)).not.toContain(JD.slice(0, 40));
		}
	});

	it.each([
		['budget', { data: null, error: null }],
		['database', { data: null, error: { message: 'down' } }]
	])('falls back with %s before any model call', async (reason, answer) => {
		rpc.mockResolvedValue(answer);
		await run();
		expect(events).toMatchObject([{ type: 'fallback', reason }]);
		expect(model.doGenerateCalls).toHaveLength(0);
		expect(settled()).toEqual([]);
	});

	it('falls back with database when the reservation stalls for 3 seconds', async () => {
		stall('reserve_match_spend');
		start();

		await vi.advanceTimersByTimeAsync(2999);
		expect(events).toEqual([]);
		await vi.advanceTimersByTimeAsync(1);

		expect(events).toMatchObject([{ type: 'fallback', reason: 'database' }]);
		expect(model.doGenerateCalls).toHaveLength(0);
		expect(settled()).toEqual([]);
	});

	it('closes the run when the settle stalls for 3 seconds', async () => {
		stall('settle_match_spend');
		start();

		await vi.advanceTimersByTimeAsync(2999);
		expect(settled()).toEqual([3 * CALL_COST]);
		expect(ofType('end')).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(1);

		expect(events.at(-1)?.type).toBe('end');
		expect(settled()).toHaveLength(1);
	});

	it('keeps at most 10 requirements', async () => {
		useModel(Array.from({ length: 12 }, (_, i) => `Skill ${i}`));
		await run();
		expect(ofType('requirements')[0].items).toHaveLength(MAX_REQUIREMENTS);
		expect(ofType('verdict')).toHaveLength(MAX_REQUIREMENTS);
		expect(model.doGenerateCalls).toHaveLength(1 + MAX_REQUIREMENTS);
	});

	it('rejects a text that is not a job description and settles the extraction', async () => {
		model = new MockLanguageModelV3({ doGenerate: async () => extraction([], false) });
		await run();
		expect(events.at(-1)).toMatchObject({ type: 'rejected', reason: 'not-a-jd' });
		expectClosedSteps();
		expect(search).not.toHaveBeenCalled();
		expect(settled()).toEqual([CALL_COST]);
	});

	it('gives one retry search and then offers only submit', async () => {
		search.mockImplementation(async (queries: string[]) =>
			queries.map((query) => (query === 'containers' ? [late] : [small]))
		);
		useModel(['Containers'], (options) =>
			toolNames(options).includes('search')
				? toolCall('search', { query: 'containers' })
				: toolCall('submit', { ...holds, chunkId: 3, quote: 'containers with a build pipeline' })
		);
		await run();

		expect(ofType('step-start').map((event) => event.kind)).toContain('retry');
		expectClosedSteps();
		expect(model.doGenerateCalls.slice(1).map(toolNames)).toEqual([
			['search', 'submit'],
			['submit']
		]);
		expect(ofType('verdict')).toMatchObject([
			{
				verdict: 'holds',
				evidenceTitle: 'Delivery',
				searches: ['Containers one', 'Containers two', 'containers']
			}
		]);
		expect(settled()).toEqual([3 * CALL_COST]);
	});

	it('stops a judge that keeps searching after its last step', async () => {
		useModel(['Retrieval'], () => toolCall('search', { query: 'again' }));
		await run();
		expect(model.doGenerateCalls).toHaveLength(3);
		expect(search).toHaveBeenCalledTimes(2);
		expect(ofType('unchecked')).toHaveLength(1);
		expect(events.at(-1)).toMatchObject({ type: 'fallback', reason: 'ai' });
		expect(settled()).toEqual([3 * CALL_COST]);
	});

	it('leaves a failed judge unchecked and charges its worst case', async () => {
		useModel(['Retrieval', 'Kubernetes'], (options) => {
			if (labelOf(options) === 'Kubernetes') throw new Error('provider down');
			return toolCall('submit', holds);
		});
		await run();
		expect(ofType('unchecked')).toMatchObject([{ requirementId: 'r2' }]);
		expect(ofType('verdict')).toHaveLength(1);
		expectClosedSteps();
		expect(events.at(-1)?.type).toBe('end');
		expect(settled()).toEqual([2 * CALL_COST + judgeWorstCaseMicros()]);
	});

	it('falls back when every judge fails', async () => {
		useModel(['Retrieval', 'Kubernetes'], () => {
			throw new Error('provider down');
		});
		await run();
		expect(events.at(-1)).toMatchObject({ type: 'fallback', reason: 'ai' });
		expect(settled()).toEqual([CALL_COST + 2 * judgeWorstCaseMicros()]);
	});

	it('charges the extraction worst case when it fails', async () => {
		model = new MockLanguageModelV3({
			doGenerate: async () => {
				throw new Error('provider down');
			}
		});
		await run();
		expect(events.at(-1)).toMatchObject({ type: 'fallback', reason: 'ai' });
		expect(settled()).toEqual([extractWorstCaseMicros()]);
	});

	it('reports a search failure of the database', async () => {
		search.mockRejectedValue(new Error('Supabase retrieval error'));
		await run();
		expect(events.at(-1)).toMatchObject({ type: 'fallback', reason: 'database' });
		expectClosedSteps();
		expect(settled()).toEqual([CALL_COST]);
	});

	it('logs the cause of a failure, but never a provider message', async () => {
		rpc.mockResolvedValueOnce({ data: null, error: { message: 'permission denied' } });
		await run();
		search.mockRejectedValueOnce(new LogSafeError('Embedding error: AI_APICallError 401'));
		await run();
		useModel(['Retrieval'], () => {
			throw new Error('SECRET prompt');
		});
		await run();

		const log = vi.mocked(console.error).mock.calls.join('\n');
		expect(log).toContain('permission denied');
		expect(log).toContain('AI_APICallError 401');
		expect(log).toContain('judge failed');
		expect(log).not.toContain('SECRET');
	});

	it('logs a judge without a verdict and an extraction without requirements', async () => {
		useModel(['Retrieval'], () => ({
			...object(''),
			finishReason: { unified: 'length', raw: 'length' }
		}));
		await run();
		expect(console.error).toHaveBeenLastCalledWith(expect.stringContaining('judge'), 'length');

		useModel([]);
		await run();
		expect(console.error).toHaveBeenLastCalledWith(expect.stringContaining('extraction'), 'stop');
	});

	it.each([
		[
			'database when no requirement has a verdict',
			[] as string[],
			{ type: 'fallback', reason: 'database' }
		],
		['end when one requirement has a verdict', ['Retrieval'], { type: 'end' }]
	])('after a failed retry search closes with %s', async (_, judged, closing) => {
		search.mockImplementation(async (queries: string[]) => {
			if (queries[0] === 'again') throw new Error('Supabase retrieval error');
			return queries.map(() => [work]);
		});
		useModel(['Retrieval', 'Kubernetes'], (options) =>
			judged.includes(labelOf(options))
				? toolCall('submit', holds)
				: toolCall('search', { query: 'again' })
		);
		await run();

		expect(events.at(-1)).toMatchObject(closing);
		expect(ofType('unchecked')).toHaveLength(2 - judged.length);
		expectClosedSteps();
	});

	it('closes the run at 50 seconds with the open rows unchecked', async () => {
		vi.useFakeTimers();
		useModel(['Retrieval', 'Kubernetes'], (options) =>
			labelOf(options) === 'Kubernetes' ? never() : toolCall('submit', holds)
		);
		const done = start();

		await vi.advanceTimersByTimeAsync(49_999);
		expect(ofType('unchecked')).toHaveLength(0);
		expect(settled()).toEqual([]);
		await vi.advanceTimersByTimeAsync(1);
		await done;

		expect(ofType('unchecked')).toMatchObject([{ requirementId: 'r2', at: 50_000 }]);
		expectClosedSteps();
		expect(events.at(-1)?.type).toBe('end');
		expect(settled()).toEqual([2 * CALL_COST + judgeWorstCaseMicros()]);
	});

	it('settles when the visitor leaves', async () => {
		useModel(['Retrieval'], never);
		const visitor = new AbortController();
		const done = start(visitor.signal);
		await vi.waitFor(() => expect(model.doGenerateCalls).toHaveLength(2));
		visitor.abort();
		await done;
		expect(model.doGenerateCalls[1].abortSignal?.aborted).toBe(true);
		expect(settled()).toEqual([CALL_COST + judgeWorstCaseMicros()]);
	});

	it('calls no model for a visitor who has already left', async () => {
		await start(AbortSignal.abort());
		expect(model.doGenerateCalls).toHaveLength(0);
		expect(settled()).toEqual([0]);
	});

	it('still closes the run when the settle and the emit fail', async () => {
		rpc.mockImplementation(async (name: string) =>
			name === 'reserve_match_spend'
				? { data: '2026-12-24', error: null }
				: { data: null, error: { message: 'down' } }
		);
		const emit = vi.fn(() => {
			throw new Error('stream closed');
		});
		await expect(
			runMatch({ jd: JD, signal: new AbortController().signal, emit })
		).resolves.toBeUndefined();
		expect(emit).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'end' }));
	});

	it('keeps every prompt inside the 2000 byte allowance', async () => {
		const long = 'é“long”\n'.repeat(400);
		const chunks = (from: number) =>
			Array.from({ length: 6 }, (_, i) => ({ ...work, id: from + i, text: `chunk ${from + i}.` }));
		// The first search has two queries, the retry has one.
		search.mockImplementation(async (queries: string[]) =>
			queries.map(() => chunks(queries.length > 1 ? 100 : 200))
		);
		model = new MockLanguageModelV3({
			doGenerate: async (options) => {
				if (isExtraction(options)) {
					return object({
						isJobDescription: true,
						requirements: [{ label: long, queries: [long, long, long] }]
					});
				}
				return toolNames(options).includes('search')
					? toolCall('search', { query: long })
					: toolCall('submit', breaks);
			}
		});
		await run();

		expect(model.doGenerateCalls).toHaveLength(3);
		expect(search.mock.calls.map(([queries]) => queries.length)).toEqual([2, 1]);
		// Four chunks of the first search, then four more of the retry.
		expect(promptText(model.doGenerateCalls[1]).match(/chunk \d+\./g)).toHaveLength(4);
		expect(promptText(model.doGenerateCalls[2]).match(/chunk \d+\./g)).toHaveLength(8);
		for (const options of model.doGenerateCalls) {
			const sent =
				promptText(options) +
				JSON.stringify(options.tools ?? []) +
				JSON.stringify(options.responseFormat ?? '');
			const rest = sent.replace(JD, '').replace(/chunk \d+\./g, '');
			expect(Buffer.byteLength(rest)).toBeLessThanOrEqual(2000);
		}
	});
});
