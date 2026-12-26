// The messages of the chat and the one answer that is running. A new question, a stop and a new chat
// abort it. An aborted answer keeps the text that had arrived and says that it was stopped.

import type { ChatMessageMetadata, ChatRequest } from '$lib/types/chat';
import { readAnswer } from './answer';
import { EmailFlow } from './email-flow.svelte';

export interface ThreadMessage {
	id: string;
	role: 'user' | 'assistant';
	text: string;
	// null until the first event, for the visitor's own, and for an answer with no words of the model
	metadata: ChatMessageMetadata | null;
	problem: string | null; // why the answer is not whole
	openedForm: boolean;
}

const MAX_POSTED_MESSAGES = 10;

const STOPPED = 'This answer was stopped.';
const CUT = 'The connection was lost before the answer was complete.';
const FAILED = 'Something went wrong. Please try again.';
export const CUT_AT_LIMIT = 'The answer was cut at its length limit.';
const FORM_OPEN = 'The contact form is open.';
const CHANGE_IN_FORM = 'The form is open above. Change your details there.';

const message = (role: ThreadMessage['role'], text: string): ThreadMessage => ({
	id: crypto.randomUUID(),
	role,
	text,
	metadata: null,
	problem: null,
	openedForm: false
});

export class Conversation {
	readonly email = new EmailFlow();
	#messages = $state<ThreadMessage[]>([]);
	#status = $state<'idle' | 'waiting' | 'streaming'>('idle');
	#request: AbortController | null = null;

	get messages(): readonly ThreadMessage[] {
		return this.#messages;
	}

	get status() {
		return this.#status;
	}

	// What a screen reader says about the last answer. It is empty while the answer runs, so that the
	// answer is heard once and not piece by piece.
	get announcement(): string {
		const last = this.#messages.at(-1);
		if (this.#status !== 'idle' || last?.role !== 'assistant') return '';
		return [
			last.text.replaceAll(/\*\*|`/g, ''),
			last.problem ?? (last.metadata?.truncated && CUT_AT_LIMIT),
			last.openedForm && FORM_OPEN
		]
			.filter(Boolean)
			.join(' ');
	}

	ask(question: string): void {
		const text = question.trim();
		if (!text) return;
		this.stop();
		this.#messages.push(message('user', text));
		// An answer that only opened the contact form has no text and tells the model nothing.
		const posted: ChatRequest['messages'] = this.#messages
			.filter((old) => old.text)
			.slice(-MAX_POSTED_MESSAGES)
			.map(({ id, role, text }) => ({ id, role, parts: [{ type: 'text', text }] }));
		this.#messages.push(message('assistant', ''));
		this.#status = 'waiting';
		// The message as the list holds it, so that a change to it is seen.
		void this.#answer(posted, this.#messages[this.#messages.length - 1]);
	}

	retry(): void {
		if (!this.#messages.at(-1)?.problem) return;
		const [question] = this.#messages.splice(-2);
		this.ask(question.text);
	}

	stop(): void {
		if (this.#status === 'idle') return;
		this.#request?.abort();
		this.#messages[this.#messages.length - 1].problem = STOPPED;
		this.#status = 'idle';
	}

	clear(): void {
		this.stop();
		this.#messages = [];
		this.email.cancel();
	}

	async #answer(messages: ChatRequest['messages'], answer: ThreadMessage): Promise<void> {
		const request = (this.#request = new AbortController());
		const body: ChatRequest = { messages, emailFormOpen: this.email.isOpen };
		// Stays when the request fails, or when the stream breaks or ends before `finish`.
		let problem: string | null = CUT;
		let formWasOpen = false;
		try {
			const response = await fetch('/api/chat', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body),
				signal: request.signal
			});
			if (!response.ok) {
				// The page of a gateway error is no JSON.
				const data = await response.json().catch(() => null);
				problem = data?.error ?? FAILED;
			} else {
				for await (const part of readAnswer(response)) {
					if (request.signal.aborted) return;
					if (part.type === 'text') {
						answer.text += part.text;
						this.#status = 'streaming';
					} else if (part.type === 'contact-form') {
						if (this.email.isOpen && !answer.openedForm) formWasOpen = true;
						else answer.openedForm = true;
						this.email.open(part.fields);
					} else {
						answer.metadata = part.metadata ?? answer.metadata;
						if (part.type === 'finish') problem = part.metadata?.error?.message ?? null;
					}
				}
			}
		} catch (err) {
			if (!request.signal.aborted) console.warn('[chat] answer failed', err);
		}
		if (request.signal.aborted) return;
		// An open form keeps what the visitor typed, so the answer says where to change it.
		if (formWasOpen) {
			// A confidence and sources stand for words of the model only.
			if (!answer.text) answer.metadata = null;
			answer.text = [answer.text, CHANGE_IN_FORM].filter(Boolean).join('\n\n');
		}
		answer.problem = problem;
		this.#status = 'idle';
	}
}
