// The email of the chat: contact form, draft, review and send. Each action checks its step first, so
// a double click sends nothing twice. No action rejects.

import { invalidContactFields, isBodyValid, trimmed } from '$lib/email/contact';
import { readLines } from '$lib/stream/lines';
import type {
	ContactField,
	EmailContact,
	EmailDraft,
	EmailStage,
	SendEvent
} from '$lib/types/email';

export type EmailStep = 'closed' | 'form' | 'drafting' | 'review' | 'sending' | 'sent';

const DRAFT_FAILED = 'No draft could be written. You can write the message yourself.';
const BODY_INVALID = 'Write a message of at least 20 characters, in English.';
// The mail service drops a repeat of the same message, so trying again is safe.
const NOT_CONFIRMED = 'The send could not be confirmed. Please try again.';

// A little above the 60 seconds that a route may take.
const REQUEST_LIMIT_MS = 65_000;

function post(path: string, body: object, signal: AbortSignal): Promise<Response> {
	return fetch(path, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
		signal
	});
}

// Checked by hand, which keeps zod out of the browser.
function isDraft(value: unknown): value is EmailDraft {
	const draft = value as Partial<EmailDraft> | null;
	return typeof draft?.subject === 'string' && typeof draft.body === 'string';
}

export class EmailFlow {
	contact = $state<EmailContact>({ name: '', email: '', company: '', intent: '' });
	body = $state('');
	#step = $state<EmailStep>('closed');
	#subject = $state('');
	#stages = $state.raw<readonly EmailStage[]>([]);
	#notice = $state('');
	#sentNote = $state('');
	// The body of the last draft that was taken. Another body is the visitor's own.
	#drafted = '';
	// The draft request whose answer counts. A cancel drops it.
	#draft: AbortController | null = null;

	get step() {
		return this.#step;
	}

	get subject() {
		return this.#subject;
	}

	get stages() {
		return this.#stages;
	}

	get notice() {
		return this.#notice;
	}

	// What the mail service's answer adds to a sent email. Empty for a plain send.
	get sentNote() {
		return this.#sentNote;
	}

	get isOpen() {
		return this.#step !== 'closed' && this.#step !== 'sent';
	}

	open(fields: Partial<EmailContact> = {}): void {
		for (const field of Object.keys(this.contact) as ContactField[]) {
			this.contact[field] ||= fields[field] ?? '';
		}
		if (!this.isOpen) this.#reset('form');
	}

	async submit(): Promise<void> {
		const sender = trimmed(this.contact);
		if (this.#step !== 'form' || invalidContactFields(sender).length) return;
		const request = (this.#draft = new AbortController());
		const timer = setTimeout(() => request.abort(), REQUEST_LIMIT_MS);
		this.#step = 'drafting';
		this.#subject = '';
		this.#stages = [];
		this.#notice = '';

		let draft: EmailDraft | null = null;
		try {
			const response = await post('/api/chat/draft', sender, request.signal);
			const data: unknown = await response.json();
			if (!response.ok || !isDraft(data)) throw new Error(`No draft: ${response.status}`);
			draft = data;
		} catch (err) {
			console.warn('[chat] draft failed', err);
		} finally {
			clearTimeout(timer);
		}
		if (this.#draft !== request) return;

		this.#step = 'review';
		// A failure leaves the body, which may hold what the visitor wrote before going back to the form.
		if (draft) {
			this.#subject = draft.subject;
			// A new draft does not replace words of the visitor. send() only trims, which changes none.
			const body = this.body.trim();
			if (!body || body === this.#drafted.trim()) this.body = this.#drafted = draft.body;
		} else this.#notice = DRAFT_FAILED;
	}

	async send(): Promise<void> {
		if (this.#step !== 'review') return;
		// The server trims the body, so this is exactly what the mail service gets.
		const body = this.body.trim();
		if (!isBodyValid(body)) {
			this.#notice = BODY_INVALID;
			return;
		}
		this.body = body;
		this.#step = 'sending';
		this.#stages = [];
		this.#notice = '';

		let notice = NOT_CONFIRMED;
		try {
			const response = await post(
				'/api/chat/send',
				{ ...trimmed(this.contact), body },
				AbortSignal.timeout(REQUEST_LIMIT_MS)
			);
			if (!response.ok) {
				const { error } = await response.json();
				notice = error ?? NOT_CONFIRMED;
			} else {
				for await (const line of readLines(response)) {
					const event = JSON.parse(line) as SendEvent;
					if (event.type === 'stage') this.#report(event.stage);
					else if (event.result.ok) {
						this.#sentNote = event.result.message ?? '';
						this.#step = 'sent';
						return;
					} else notice = event.result.message;
				}
			}
		} catch (err) {
			console.warn('[chat] send failed', err);
		}
		this.#notice = notice;
		this.#step = 'review';
	}

	edit(): void {
		if (this.#step !== 'review') return;
		this.#notice = '';
		this.#step = 'form';
	}

	cancel(): void {
		if (this.#step === 'sending') return;
		this.#draft?.abort();
		this.#draft = null;
		this.#reset('closed');
	}

	// What the visitor typed into the fields stays for the next time.
	#reset(step: 'closed' | 'form'): void {
		this.#step = step;
		this.body = '';
		this.#subject = '';
		this.#stages = [];
		this.#notice = '';
	}

	#report(stage: EmailStage): void {
		const known = this.#stages.some(({ name }) => name === stage.name);
		this.#stages = known
			? this.#stages.map((old) => (old.name === stage.name ? stage : old))
			: [...this.#stages, stage];
	}
}
