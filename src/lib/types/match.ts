// Shared by the server and the match page, so it imports nothing server-only.

export const JD_MIN_CHARS = 200;
export const JD_MAX_CHARS = 12_000;
export const MAX_REQUIREMENTS = 10;

export type Verdict = 'holds' | 'thin' | 'breaks';
export type StepKind = 'read' | 'search' | 'retry' | 'judge' | 'check';
export type FallbackReason = 'budget' | 'ai' | 'database';

// `at` is milliseconds since the run started. One of `end`, `rejected` or `fallback` closes a run.
export type MatchEvent =
	| {
			type: 'step-start';
			at: number;
			id: string;
			kind: StepKind;
			label: string;
			requirementId: string | null;
	  }
	| { type: 'step-end'; at: number; id: string }
	| { type: 'requirements'; at: number; items: { id: string; label: string }[] }
	| {
			type: 'verdict';
			at: number;
			requirementId: string;
			verdict: Verdict;
			quote: string | null;
			evidenceTitle: string | null;
			reason: string;
			searches: string[];
	  }
	| { type: 'unchecked'; at: number; requirementId: string }
	| { type: 'rejected'; at: number; reason: 'not-a-jd' }
	| { type: 'fallback'; at: number; reason: FallbackReason }
	| { type: 'end'; at: number };

export type MatchErrorBody = {
	code: 'too-short' | 'too-long' | 'invalid' | 'rate-limit';
	error: string;
};
