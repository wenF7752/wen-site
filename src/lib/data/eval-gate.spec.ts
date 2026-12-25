import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evalGateAnswersSchema, evalGateSummarySchema } from '../types/eval-gate.js';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

// Parsing fails on a data file that does not have the shape the page expects.
const summary = evalGateSummarySchema.parse(JSON.parse(read('./eval-gate.json')));
const answers = evalGateAnswersSchema.parse(JSON.parse(read('./eval-gate-answers.json')));
const versions = ['live', 'candidate'] as const;

describe('the recorded gate data', () => {
	it('holds 33 questions with 5 answers per version each', () => {
		expect(summary.questions).toHaveLength(33);
		expect(Object.keys(answers)).toEqual(summary.questions.map(({ id }) => id));
		for (const [id, byVersion] of Object.entries(answers)) {
			for (const version of versions) {
				expect(byVersion[version], `${id} ${version}`).toHaveLength(5);
			}
		}
	});

	// The chunk text comes from the raw result, so a later edit of the knowledge base
	// does not change what a recording quoted.
	it('quotes the recorded chunk in every holds and thin answer', () => {
		for (const version of versions) {
			// Not a split at every line break character: one may stand inside a string.
			const lines = read(`../../../evals/gate/results/${version}.ndjson`)
				.split('\n')
				.filter(Boolean)
				.map((line) => JSON.parse(line));

			for (const { question, run, verdict, quote, quotedText } of lines) {
				const what = `${version} ${question} run ${run}`;
				expect(answers[question][version][run - 1].quote, what).toBe(quote);
				if (verdict === 'holds' || verdict === 'thin') {
					expect(quote, what).toBeTruthy();
					expect(quotedText, what).toContain(quote);
				}
			}
		}
	});

	it('counts the rejected quotes of its answers, made up apart from real', () => {
		for (const version of versions) {
			const causes = Object.values(answers).flatMap((byVersion) =>
				byVersion[version].flatMap(({ rejected }) => (rejected ? [rejected.cause] : []))
			);
			const madeUp = causes.filter((cause) => cause === 'not-found').length;
			const { blockedQuotes, rejectedQuotes } = summary.versions[version];
			expect([blockedQuotes, rejectedQuotes], version).toEqual([madeUp, causes.length - madeUp]);
		}
	});
});
