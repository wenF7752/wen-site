// The one way an email that a visitor approved leaves, for both email routes. No model is called
// here, so no model can start a send.

import { sendContactEmail } from '$lib/server/email';
import { safeReason } from '$lib/server/log-safe';
import { checkRate } from '$lib/server/rate-limit';
import type { EmailStage, EmailStageName, SendFailure, SendResult } from '$lib/types/email';
import { emailSendSchema } from '$lib/types/email-schemas';

const RATE_LIMIT = 3;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const ALREADY_ACCEPTED = 'An earlier version of this message was already accepted.';

const CHECKS = ['validate-contact', 'draft-snapshot', 'safety-check'] as const;

// The check that a rejected input stops at: a contact field, then the length of the body, then
// its letters.
function rejectingCheck(issues: { code?: string; path: PropertyKey[] }[]): EmailStageName {
	if (issues.some((issue) => issue.path[0] !== 'body')) return 'validate-contact';
	if (issues.some((issue) => issue.code !== 'invalid_format')) return 'draft-snapshot';
	return 'safety-check';
}

const failed = (reason: SendFailure, message: string): SendResult => ({
	ok: false,
	reason,
	message
});

// Checks, limits and sends one email that the visitor approved. Never throws.
export async function sendApproved(
	input: unknown,
	ip: string,
	onStage?: (stage: EmailStage) => void
): Promise<SendResult> {
	const report = (name: EmailStageName, status: EmailStage['status']) => {
		try {
			onStage?.({ name, status });
		} catch {
			// A reader that is gone must not stop the send or lose its result.
		}
	};

	const parsed = emailSendSchema.safeParse(input);
	const rejectedBy = parsed.success ? undefined : rejectingCheck(parsed.error.issues);
	for (const name of CHECKS) {
		report(name, 'running');
		if (name === rejectedBy) {
			report(name, 'failed');
			break;
		}
		report(name, 'done');
	}
	if (!parsed.success) {
		return failed('invalid', 'Please check your name, email, company, role and message.');
	}

	report('resend-call', 'running');
	// Both email routes come through here, so they share this count.
	if (!checkRate('email', ip, RATE_LIMIT, RATE_WINDOW_MS)) {
		report('resend-call', 'failed');
		// The count includes attempts that failed, so the message does not say that any email left.
		return failed(
			'rate-limit',
			'Too many send attempts in the last hour. You can write to me@wenfang.dev.'
		);
	}

	const sent = await sendContactEmail(parsed.data).catch((err: unknown) => ({
		ok: false as const,
		error: { name: safeReason(err), message: '' }
	}));
	// The mail service refuses a key that it has accepted with other details, so nothing new leaves.
	const earlier = !sent.ok && sent.error.name === 'invalid_idempotent_request';
	if (!sent.ok && !earlier) {
		report('resend-call', 'failed');
		// Only the name: the service's message can quote what the visitor typed.
		console.error('[email] Resend send failed', sent.error.name);
		return failed(
			'service',
			'The email service could not send your message. Please try again later.'
		);
	}
	report('resend-call', 'done');

	report('delivered', 'running');
	report('delivered', 'done');
	return earlier ? { ok: true, message: ALREADY_ACCEPTED } : { ok: true };
}
