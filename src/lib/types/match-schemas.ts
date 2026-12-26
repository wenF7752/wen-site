// The server's checks of a match request and of the events it sends. The page does not import this
// file, which keeps the validation library out of its bundle.

import { z } from 'zod/v4';
import { JD_MAX_CHARS, JD_MIN_CHARS, type MatchEvent } from './match';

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
