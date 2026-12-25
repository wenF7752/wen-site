// Sends a draft that the visitor approved. No AI code is imported, so no model can reach this send.

import { json } from '@sveltejs/kit';
import { sendContactEmail } from '$lib/server/email';
import { checkRate } from '$lib/server/rate-limit';
import { matchEmailSchema } from '$lib/types/match';
import type { RequestHandler } from './$types';

// The bucket is the chat's `email` bucket with the same limit, so the two share one count.
const RATE_LIMIT = 3;
const RATE_WINDOW_MS = 60 * 60 * 1000;

const failed = (status: number, message: string) => json({ ok: false, message }, { status });

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	const parsed = matchEmailSchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) {
		return failed(400, 'Please check your name, email, company, role and message.');
	}

	if (!checkRate('email', getClientAddress(), RATE_LIMIT, RATE_WINDOW_MS)) {
		// The count includes attempts that failed, so the message does not say that any email left.
		return failed(429, 'Too many send attempts in the last hour. You can write to me@wenfang.dev.');
	}

	const sent = await sendContactEmail(parsed.data);
	if (!sent.ok) {
		console.error('[match-email] Resend send failed', sent.error);
		return failed(502, 'The email service could not send your message. Please try again later.');
	}

	return json({ ok: true });
};
