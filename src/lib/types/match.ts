// Shared by the server and the match page, so it imports nothing server-only.

import { z } from 'zod/v4';
import { emailSendSchema, type EmailSendInput } from './chat';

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

const at = z.number();

export const matchEventSchema: z.ZodType<MatchEvent> = z.discriminatedUnion('type', [
	z.object({
		type: z.literal('step-start'),
		at,
		id: z.string(),
		kind: z.enum(['read', 'search', 'retry', 'judge', 'check']),
		label: z.string(),
		requirementId: z.string().nullable()
	}),
	z.object({ type: z.literal('step-end'), at, id: z.string() }),
	z.object({
		type: z.literal('requirements'),
		at,
		items: z.array(z.object({ id: z.string(), label: z.string() }))
	}),
	z.object({
		type: z.literal('verdict'),
		at,
		requirementId: z.string(),
		verdict: z.enum(['holds', 'thin', 'breaks']),
		quote: z.string().nullable(),
		evidenceTitle: z.string().nullable(),
		reason: z.string(),
		searches: z.array(z.string())
	}),
	z.object({ type: z.literal('unchecked'), at, requirementId: z.string() }),
	z.object({ type: z.literal('rejected'), at, reason: z.literal('not-a-jd') }),
	z.object({
		type: z.literal('fallback'),
		at,
		reason: z.enum(['budget', 'ai', 'database'])
	}),
	z.object({ type: z.literal('end'), at })
]);

export const matchRequestSchema: z.ZodType<{ jd: string }> = z.object({
	jd: z.string().trim().min(JD_MIN_CHARS).max(JD_MAX_CHARS)
});

export const matchEmailSchema: z.ZodType<EmailSendInput> = emailSendSchema.extend({
	body: z
		.string()
		.trim()
		.min(20)
		.max(4000)
		.regex(/[a-zA-Z]/)
});

export type MatchErrorBody = {
	code: 'too-short' | 'too-long' | 'invalid' | 'rate-limit';
	error: string;
};
