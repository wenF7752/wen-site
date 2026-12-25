import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockLanguageModelV3 } from 'ai/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractWorstCaseMicros } from '$lib/server/match/budget';
import type { EvidenceChunk } from '$lib/server/match/evidence';
import { freeze, type LabelledCase } from './freeze';
import { CAP_MICROS, openLedger, SpendCapError, versionCostMicros } from './spend';

type Result = Awaited<ReturnType<MockLanguageModelV3['doGenerate']>>;

let dir: string;
let file: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'gate-'));
	file = join(dir, 'spend.ndjson');
});

afterEach(() => {
	rmSync(dir, { recursive: true });
});

// 100 input and 20 output tokens at the kimi price.
const CALL_COST = 400;

const extraction = (labels: string[]): Result => ({
	content: [
		{
			type: 'text',
			text: JSON.stringify({
				isJobDescription: true,
				requirements: labels.map((label) => ({
					label,
					queries: [`${label} one`, `${label} two`]
				}))
			})
		}
	],
	finishReason: { unified: 'stop', raw: 'stop' },
	usage: {
		inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
		outputTokens: { total: 20, text: 20, reasoning: 0 }
	},
	warnings: []
});

/** A model whose n-th extraction lists the n-th labels, and every later one the last. */
function modelListing(...attempts: string[][]) {
	let next = 0;
	return new MockLanguageModelV3({
		doGenerate: async () => extraction(attempts[Math.min(next++, attempts.length - 1)])
	});
}

/** One chunk per query, so a hit tells which query found it. */
const ids = new Map<string, number>();
const search = vi.fn(async (queries: string[]) =>
	queries.map((query): EvidenceChunk[] => {
		if (!ids.has(query)) ids.set(query, ids.size + 1);
		return [{ id: ids.get(query)!, text: query, title: query, tier: 'work' }];
	})
);

const posting = (...patterns: string[]): LabelledCase => ({
	name: 'case',
	jd: 'We need an engineer who ships.',
	expected: patterns.map((pattern) => ({ pattern, allowed: ['holds'], no_evidence: false }))
});

const run = (model: MockLanguageModelV3, cases: LabelledCase[], ledger = openLedger(file)) =>
	freeze({ cases, context: { model, providerOptions: {} }, search, ledger });

describe('freeze', () => {
	it('gives two patterns that match one requirement two different ones', async () => {
		const model = modelListing(['Docker builds', 'Kubernetes', 'CI/CD with docker']);
		const questions = await run(model, [
			{
				name: 'ops',
				jd: 'We need an engineer who ships.',
				expected: [
					{ pattern: 'docker', allowed: ['thin'], no_evidence: false },
					{ pattern: 'DOCKER|CI/CD', allowed: ['breaks'], no_evidence: true }
				]
			}
		]);

		expect(questions).toMatchObject([
			{
				id: 'ops/1',
				label: 'Docker builds',
				expected: 'thin',
				noEvidence: false,
				queries: ['Docker builds one', 'Docker builds two']
			},
			{
				id: 'ops/2',
				label: 'CI/CD with docker',
				expected: 'breaks',
				noEvidence: true,
				queries: ['CI/CD with docker one', 'CI/CD with docker two']
			}
		]);
		for (const { queries, hits } of questions) {
			expect(hits.map((hit) => hit.text)).toEqual(queries);
		}
	});

	it('extracts a posting again when a label has no requirement', async () => {
		const model = modelListing(['Python'], ['Python', 'Rust']);
		const ledger = openLedger(file);
		const questions = await run(model, [posting('python', 'rust')], ledger);

		expect(questions.map((question) => question.label)).toEqual(['Python', 'Rust']);
		expect(model.doGenerateCalls).toHaveLength(2);
		expect(ledger.total()).toBe(2 * CALL_COST);
	});

	it('throws with the label after 5 extractions', async () => {
		const model = modelListing(['Python']);
		await expect(run(model, [posting('python', 'graphql')])).rejects.toThrow(/graphql/);

		expect(model.doGenerateCalls).toHaveLength(5);
		expect(openLedger(file).total()).toBe(5 * CALL_COST);
	});

	it('charges a thrown model call the worst case', async () => {
		const model = new MockLanguageModelV3({
			doGenerate: async () => {
				throw new Error('provider down');
			}
		});
		await expect(run(model, [posting('python')])).rejects.toThrow('provider down');

		expect(openLedger(file).total()).toBe(extractWorstCaseMicros());
	});

	it('makes no model call that the cap does not cover', async () => {
		const ledger = openLedger(file);
		ledger.reserve('earlier', 0).charge(CAP_MICROS - extractWorstCaseMicros() + 1);
		const model = modelListing(['Python']);

		await expect(run(model, [posting('python')], ledger)).rejects.toThrow(SpendCapError);
		expect(model.doGenerateCalls).toHaveLength(0);
	});
});

describe('ledger', () => {
	it('counts the held amounts against the cap until they are charged', () => {
		const ledger = openLedger(file);
		const first = ledger.reserve('a', 2_000_000);

		expect(() => ledger.reserve('b', 1_000_001)).toThrow(SpendCapError);
		ledger.reserve('c', 1_000_000).charge(0);
		first.charge(500);
		expect(ledger.total()).toBe(500);
		ledger.reserve('d', CAP_MICROS - 500);
		expect(() => ledger.reserve('e', 1)).toThrow(SpendCapError);
	});

	it('knows what was spent when it is opened again', () => {
		openLedger(file).reserve('a', 10).charge(2_999_000);
		const ledger = openLedger(file);

		expect(ledger.total()).toBe(2_999_000);
		expect(() => ledger.reserve('b', 1_001)).toThrow(SpendCapError);
		ledger.reserve('c', 1_000);
	});

	it('counts a charge that another ledger wrote after this one was opened', () => {
		const [first, second] = [openLedger(file), openLedger(file)];
		first.reserve('a', 2_000_000).charge(2_000_000);

		expect(() => second.reserve('b', 2_000_000)).toThrow(SpendCapError);
		expect(second.total()).toBe(2_000_000);
	});

	it('does not open a file with a line that holds no amount', () => {
		writeFileSync(file, '{"at":"2026-01-01T00:00:00.000Z","what":"a"}\n');

		expect(() => openLedger(file)).toThrow(file);
	});

	it('prices the candidate at a tenth of a micro-dollar per input token', () => {
		const { candidate } = versionCostMicros;
		expect(candidate({ inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe(600_000);
		expect(candidate({ inputTokens: 1, outputTokens: 0 })).toBe(1);
		expect(candidate({ inputTokens: undefined, outputTokens: 1 })).toBeNull();
	});
});
