// Shared by the browser and the server. The browser checks and the server schemas read the same
// limits, so this file has no dependencies.

export type ContactField = 'name' | 'email' | 'company' | 'intent';
export type EmailContact = Record<ContactField, string>;

export interface EmailSendInput extends EmailContact {
	body: string;
}

export interface EmailDraft {
	subject: string;
	body: string;
}

export const CONTACT_LIMITS: Readonly<Record<ContactField, number>> = {
	name: 100,
	email: 100,
	company: 100,
	intent: 500
};
export const BODY_MIN_CHARS = 20;
export const BODY_MAX_CHARS = 4000;
export const EMAIL_PATTERN =
	/^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+.-]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

export type EmailStageName =
	| 'validate-contact'
	| 'draft-snapshot'
	| 'safety-check'
	| 'resend-call'
	| 'delivered';

export interface EmailStage {
	name: EmailStageName;
	status: 'running' | 'done' | 'failed';
}

export type SendFailure = 'invalid' | 'rate-limit' | 'service';
// `message` is set when a sent email needs other words than the usual ones.
export type SendResult =
	| { ok: true; message?: string }
	| { ok: false; reason: SendFailure; message: string };

// One line of the answer of /api/chat/send. `result` closes it.
export type SendEvent =
	| { type: 'stage'; stage: EmailStage }
	| { type: 'result'; result: SendResult };
