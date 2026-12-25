// Shape of the two page data files that `evals/gate.py` writes.

import { z } from 'zod/v4';
import type { Verdict } from './match';

export type RuleId = 'false-claims' | 'quotes' | 'extra-wrong';

export interface VersionSummary {
	model: string;
	right: number[]; // right runs per question, in question order
	rightTotal: number;
	wrongTotal: number;
	falseClaims: number;
	missingQuotes: number;
	// A quote the code did not accept counts in one of these two. An answer without a quote counts in
	// neither.
	blockedQuotes: number; // the knowledge base does not hold the quote
	rejectedQuotes: number; // real text that the code did not accept
	retries: number;
	rules: { id: RuleId; held: boolean }[];
}

export interface EvalGateSummary {
	recordedOn: string; // YYYY-MM-DD
	runs: number;
	answers: number; // questions x runs
	priceRatio: number;
	maxExtraWrong: number;
	questions: { id: string; label: string; expected: Verdict }[];
	versions: Record<'live' | 'candidate', VersionSummary>;
	outcome: 'ships' | 'blocked';
}

export type RejectCause = 'not-found' | 'too-short' | 'wrong-source';

// A null verdict means the model gave none. A `breaks` has no quote and no title.
export interface EvalAnswer {
	verdict: Verdict | null;
	quote: string | null;
	evidenceTitle: string | null;
	reason: string;
	rejected: { quote: string; cause: RejectCause } | null; // the quote the code did not accept
}

export type EvalGateAnswers = Record<string, Record<'live' | 'candidate', EvalAnswer[]>>;

const count = z.number().int().nonnegative();
const verdict = z.enum(['holds', 'thin', 'breaks']);

const versionSummary = z.object({
	model: z.string(),
	right: z.array(count),
	rightTotal: count,
	wrongTotal: count,
	falseClaims: count,
	missingQuotes: count,
	blockedQuotes: count,
	rejectedQuotes: count,
	retries: count,
	rules: z.array(
		z.object({ id: z.enum(['false-claims', 'quotes', 'extra-wrong']), held: z.boolean() })
	)
});

export const evalGateSummarySchema: z.ZodType<EvalGateSummary> = z.object({
	recordedOn: z.iso.date(),
	runs: count,
	answers: count,
	priceRatio: z.number(),
	maxExtraWrong: count,
	questions: z.array(z.object({ id: z.string(), label: z.string(), expected: verdict })),
	versions: z.object({ live: versionSummary, candidate: versionSummary }),
	outcome: z.enum(['ships', 'blocked'])
});

const answers = z.array(
	z.object({
		verdict: verdict.nullable(),
		quote: z.string().nullable(),
		evidenceTitle: z.string().nullable(),
		reason: z.string(),
		rejected: z
			.object({ quote: z.string(), cause: z.enum(['not-found', 'too-short', 'wrong-source']) })
			.nullable()
	})
);

export const evalGateAnswersSchema: z.ZodType<EvalGateAnswers> = z.record(
	z.string(),
	z.object({ live: answers, candidate: answers })
);
