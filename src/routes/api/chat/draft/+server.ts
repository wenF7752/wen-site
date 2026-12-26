// Drafts the email of the contact form. The visitor edits it before it is sent. Neither a field nor a
// provider message reaches the log.

import { json } from '@sveltejs/kit';
import { writeDraft } from '$lib/server/chat/draft';
import { safeReason } from '$lib/server/log-safe';
import { checkRate } from '$lib/server/rate-limit';
import { contactSchema } from '$lib/types/email-schemas';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	// The bucket and the limit of the chat route, so the two share one count.
	if (!checkRate('chat', getClientAddress(), 10, 60_000)) {
		return json({ error: 'Too many requests. Please try again in a minute.' }, { status: 429 });
	}

	const parsed = contactSchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) {
		return json({ error: 'Please check your name, email, company and role.' }, { status: 400 });
	}

	try {
		return json(await writeDraft(parsed.data, request.signal));
	} catch (err) {
		console.error('[chat] draft failed:', safeReason(err));
		return json({ error: 'Could not write a draft. Please try again.' }, { status: 503 });
	}
};

export const config = {
	runtime: 'nodejs22.x',
	maxDuration: 60
};
