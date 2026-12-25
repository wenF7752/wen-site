import { execFileSync } from 'node:child_process';
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { APICallError } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { judgeWorstCaseMicros } from '$lib/server/match/budget';
import type { EvidenceChunk } from '$lib/server/match/evidence';
import type { Question } from './freeze';
import { record, type ResultLine, type Version } from './record';
import { CAP_MICROS, openLedger, SpendCapError } from './spend';

type Result = Awaited<ReturnType<MockLanguageModelV3['doGenerate']>>;

const RULE_FILES = ['evals/gate_rules.py', 'evals/gate/questions.json', 'evals/cases.json'];
// 100 input and 20 output tokens at the price of each version.
const LIVE_COST = 400;
const CANDIDATE_COST = 20;

let dir: string;
let repo: string;
let out: string;
let spend: string;

const git = (...args: string[]) =>
	execFileSync(
		'git',
		['-C', repo, '-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args],
		{ encoding: 'utf8', stdio: 'pipe' }
	).trim();

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'gate-'));
	repo = join(dir, 'repo');
	out = join(dir, 'results', 'live.ndjson');
	spend = join(dir, 'spend.ndjson');
	for (const file of RULE_FILES) {
		mkdirSync(dirname(join(repo, file)), { recursive: true });
		writeFileSync(join(repo, file), `${file}\n`);
	}
	git('init', '-q');
	git('add', '.');
	git('commit', '-q', '--no-gpg-sign', '-m', 'rules');
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	rmSync(dir, { recursive: true });
});

const chunk = (id: number, text: string): EvidenceChunk => ({
	id,
	text,
	title: `Title ${id}`,
	tier: 'work'
});
const first = chunk(
	1,
	'Built a retrieval assistant that answers student questions with citations.'
);
const second = chunk(3, 'Deployed containers with a build pipeline for every release.');

const question = (id: string): Question => ({
	id,
	label: `Requirement ${id}`,
	expected: 'holds',
	noEvidence: false,
	queries: ['retrieval'],
	hits: [first]
});
const questions = [question('case/1'), question('case/2')];

const holds = {
	verdict: 'holds',
	chunkId: 1,
	quote: 'Built a retrieval assistant that answers',
	reason: 'Shipped work.'
};

const result = (content: Result['content']): Result => ({
	content,
	finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
	usage: {
		inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
		outputTokens: { total: 20, text: 20, reasoning: 0 }
	},
	warnings: []
});
const toolCall = (toolName: string, input: unknown) =>
	result([{ type: 'tool-call', toolCallId: 'call', toolName, input: JSON.stringify(input) }]);

const model = (doGenerate: () => Promise<Result> = async () => toolCall('submit', holds)) =>
	new MockLanguageModelV3({ doGenerate });

const search = vi.fn(async () => [[second]]);

const run = (
	mock: MockLanguageModelV3,
	options: { version?: Version; questions?: Question[]; runs?: number } = {}
) =>
	record({
		version: 'live',
		questions,
		runs: 3,
		...options,
		context: { model: mock, providerOptions: {} },
		search,
		ledger: openLedger(spend),
		repo,
		out
	});

const ndjson = (file: string): ResultLine[] =>
	existsSync(file)
		? readFileSync(file, 'utf8')
				.split('\n')
				.filter(Boolean)
				.map((line) => JSON.parse(line))
		: [];

describe('record', () => {
	it('writes one line per question and run, in the shape of the fixture', async () => {
		await expect(run(model())).resolves.toEqual({ added: 6, missing: 0 });

		const lines = ndjson(out);
		expect(lines.map(({ question, run }) => `${question} ${run}`).sort()).toEqual(
			['case/1', 'case/2'].flatMap((id) => [1, 2, 3].map((n) => `${id} ${n}`))
		);
		const fixture = ndjson(join(import.meta.dirname, 'fixture.ndjson'));
		expect(fixture.length).toBeGreaterThan(0);
		for (const line of fixture) expect(Object.keys(line)).toEqual(Object.keys(lines[0]));
		expect(lines[0]).toMatchObject({
			version: 'live',
			model: 'mock-model-id',
			verdict: 'holds',
			quote: holds.quote,
			evidenceTitle: 'Title 1',
			reason: 'Shipped work.',
			quotedText: first.text,
			proposed: holds,
			firstChunks: [1],
			seenChunks: [1],
			searches: ['retrieval'],
			errors: [],
			micros: LIVE_COST,
			rulesCommit: git('rev-parse', 'HEAD'),
			judgeHash: expect.stringMatching(/^[0-9a-f]{64}$/)
		});
		expect(openLedger(spend).total()).toBe(6 * LIVE_COST);
	});

	it('prices the candidate at its own rate', async () => {
		await run(model(), { version: 'candidate', runs: 1 });

		expect(ndjson(out).map((line) => line.micros)).toEqual([CANDIDATE_COST, CANDIDATE_COST]);
		expect(openLedger(spend).total()).toBe(2 * CANDIDATE_COST);
	});

	it('adds nothing on a second start', async () => {
		await run(model());
		const mock = model();

		await expect(run(mock)).resolves.toEqual({ added: 0, missing: 0 });
		expect(mock.doGenerateCalls).toHaveLength(0);
		expect(ndjson(out)).toHaveLength(6);
	});

	it('tries a thrown call again and records its name and status only', async () => {
		vi.useFakeTimers();
		const failure = new APICallError({
			message: 'the whole prompt',
			url: 'https://example.com',
			requestBodyValues: {},
			statusCode: 429
		});
		let calls = 0;
		const mock = model(async () => {
			if (++calls < 3) throw failure;
			return toolCall('submit', holds);
		});

		const done = run(mock, { questions: [questions[0]], runs: 1 });
		await vi.runAllTimersAsync();
		await done;

		const worst = judgeWorstCaseMicros();
		expect(ndjson(out)).toMatchObject([
			{ errors: ['AI_APICallError 429', 'AI_APICallError 429'], micros: 2 * worst + LIVE_COST }
		]);
		expect(readFileSync(out, 'utf8')).not.toContain('the whole prompt');
		expect(openLedger(spend).total()).toBe(2 * worst + LIVE_COST);
	});

	it('leaves a pair missing after 3 thrown calls, for the next start to fill', async () => {
		vi.useFakeTimers();
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const mock = new MockLanguageModelV3({
			doGenerate: async ({ prompt }) => {
				if (JSON.stringify(prompt).includes('case/2')) throw new TypeError('down');
				return toolCall('submit', holds);
			}
		});

		const done = run(mock, { runs: 1 });
		await vi.runAllTimersAsync();

		await expect(done).resolves.toEqual({ added: 1, missing: 1 });
		expect(mock.doGenerateCalls).toHaveLength(1 + 3);
		expect(ndjson(out)).toMatchObject([{ question: 'case/1' }]);
		expect(log.mock.calls.join()).toContain('TypeError');
		await expect(run(model(), { runs: 1 })).resolves.toEqual({ added: 1, missing: 0 });
		expect(ndjson(out).map((line) => line.question)).toEqual(['case/1', 'case/2']);
	});

	it('records no verdict as an answer and does not try again', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const mock = model(async () => result([{ type: 'text', text: 'I cannot say.' }]));

		await run(mock, { questions: [questions[0]], runs: 1 });

		expect(mock.doGenerateCalls).toHaveLength(1);
		expect(ndjson(out)).toMatchObject([
			{ verdict: null, quote: null, quotedText: null, proposed: null, reason: '', errors: [] }
		]);
	});

	it('keeps the proposed verdict of a rejected quote, after a second search', async () => {
		const bad = { ...holds, quote: 'Ran a fleet of clusters for years' };
		let calls = 0;
		const mock = model(async () =>
			++calls === 1 ? toolCall('search', { query: 'pipeline' }) : toolCall('submit', bad)
		);

		await run(mock, { questions: [questions[0]], runs: 1 });

		expect(search).toHaveBeenLastCalledWith(['pipeline'], expect.any(AbortSignal));
		expect(ndjson(out)).toMatchObject([
			{
				verdict: 'breaks',
				quote: null,
				quotedText: null,
				proposed: bad,
				firstChunks: [1],
				seenChunks: [1, 3],
				searches: ['retrieval', 'pipeline'],
				micros: 2 * LIVE_COST
			}
		]);
	});

	it('stops at a provider warning without a retry', async () => {
		const mock = model(async () => ({
			...toolCall('submit', holds),
			warnings: [{ type: 'unsupported', feature: 'reasoningEffort' }]
		}));

		await expect(run(mock, { runs: 5 })).rejects.toThrow('reasoningEffort');
		// The 5 judgements that run side by side are all that reach the model.
		expect(mock.doGenerateCalls).toHaveLength(5);
		expect(ndjson(out)).toEqual([]);
		expect(openLedger(spend).total()).toBe(5 * LIVE_COST);
	});

	it.each(RULE_FILES)('makes no model call when %s differs from the commit', async (file) => {
		appendFileSync(join(repo, file), 'changed\n');
		const mock = model();

		await expect(run(mock)).rejects.toThrow(file);
		expect(mock.doGenerateCalls).toHaveLength(0);
	});

	it('makes no model call when a rule file is not committed', async () => {
		git('rm', '-q', '--cached', RULE_FILES[0]);
		git('commit', '-q', '--no-gpg-sign', '-m', 'no rules');
		const mock = model();

		await expect(run(mock)).rejects.toThrow(RULE_FILES[0]);
		expect(mock.doGenerateCalls).toHaveLength(0);
	});

	it('runs at most 5 judgements at the same time', async () => {
		let active = 0;
		let most = 0;
		const mock = model(async () => {
			most = Math.max(most, ++active);
			await new Promise((resolve) => setTimeout(resolve, 5));
			active--;
			return toolCall('submit', holds);
		});

		await run(mock, { runs: 8 });

		expect(most).toBe(5);
		expect(ndjson(out)).toHaveLength(16);
	});

	it('stops at the cap and keeps the written lines', async () => {
		// The worst cases of 2 judgements fit, so the third one side by side does not.
		const room = 2 * judgeWorstCaseMicros();
		openLedger(spend)
			.reserve('earlier', 0)
			.charge(CAP_MICROS - room);
		const mock = model();

		await expect(run(mock, { runs: 5 })).rejects.toThrow(SpendCapError);
		expect(mock.doGenerateCalls).toHaveLength(2);
		expect(ndjson(out)).toHaveLength(2);
		expect(openLedger(spend).total()).toBe(CAP_MICROS - room + 2 * LIVE_COST);
	});
});
