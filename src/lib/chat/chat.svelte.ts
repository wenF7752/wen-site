// The chat state that every page loads: the window, the unsent text and a question that was asked
// before the thread has loaded. Only a dynamic import reaches the thread, which keeps it out of the
// first chunk.

import { createContext, untrack } from 'svelte';
import type { Attachment } from 'svelte/attachments';
import type { Conversation } from './conversation.svelte';

// What `retry` carries over the reload, in sessionStorage.
const SAVED = 'chat-retry';

// The thread's component comes in the same step as the conversation, so that no question is sent
// into a thread that cannot be drawn.
const fetchThread = () =>
	Promise.all([import('./conversation.svelte'), import('$lib/components/chat/ChatThread.svelte')]);

export class Chat {
	text = $state('');
	#isOpen = $state(false);
	#conversation = $state.raw<Conversation | null>(null);
	#waiting = $state<string | null>(null);
	#failed = $state(false);
	#popover: HTMLElement | null = null;
	#loading = false; // true from the start of a load on, unless it fails
	#emailAsked = false;

	get isOpen() {
		return this.#isOpen;
	}

	get conversation() {
		return this.#conversation;
	}

	get waiting() {
		return this.#waiting;
	}

	get failed() {
		return this.#failed;
	}

	// The browser can open the popover before this script runs, so the element says whether it is open.
	// Nothing here tracks reactive state, which would attach the element again on each change.
	readonly window: Attachment<HTMLElement> = (node) => {
		const follow = (open: boolean) => {
			this.#isOpen = open;
			if (open) this.#load();
		};
		const onToggle = (event: Event) => follow((event as ToggleEvent).newState === 'open');
		this.#popover = node;
		node.addEventListener('toggle', onToggle);
		// A browser without popovers throws on the selector.
		if ('popover' in node && node.matches(':popover-open')) follow(true);
		untrack(() => this.#restore());
		return () => {
			node.removeEventListener('toggle', onToggle);
			this.#popover = null;
		};
	};

	open(): void {
		this.#popover?.togglePopover?.(true);
		this.#load();
	}

	// Starts to fetch the thread, so that a question asked soon after does not wait for it. The load
	// that opens the window reports a failure.
	preload(): void {
		if (!this.#loading) fetchThread().catch(() => {});
	}

	close(): void {
		this.#popover?.togglePopover?.(false);
	}

	// False when the chat did not take the text, so that the caller keeps it.
	submit(question?: string): boolean {
		const text = (question ?? this.text).trim();
		if (!text) return false;
		this.open();
		if (this.#waiting !== null) {
			// The box keeps what the visitor typed there.
			if (this.text) return false;
			this.text = text;
			return true;
		}
		if (question === undefined) this.text = '';
		if (this.#conversation) this.#conversation.ask(text);
		else this.#waiting = text;
		return true;
	}

	// A new chat. Before the thread has loaded, it drops what waits for the thread.
	clear(): void {
		this.#conversation?.clear();
		this.#waiting = null;
		this.#emailAsked = false;
	}

	openEmail(): void {
		this.open();
		if (this.#conversation) this.#conversation.email.open();
		else this.#emailAsked = true;
	}

	// A browser keeps a failed import() until the page is loaded again, so a retry is a reload.
	// False when the question cannot be saved, and then the page stays.
	retry(): boolean {
		try {
			const saved = { text: this.text, waiting: this.#waiting, email: this.#emailAsked };
			sessionStorage.setItem(SAVED, JSON.stringify(saved));
		} catch (err) {
			console.warn('[chat] the question could not be saved', err);
			return false;
		}
		location.reload();
		return true;
	}

	// Takes back what `retry` saved. It is removed first, so that another reload asks nothing again.
	#restore(): void {
		let saved: { text: string; waiting: string | null; email: boolean };
		try {
			const stored = sessionStorage.getItem(SAVED);
			if (stored === null) return;
			sessionStorage.removeItem(SAVED);
			saved = JSON.parse(stored);
		} catch (err) {
			console.warn('[chat] the saved question could not be read', err);
			return;
		}
		this.text = saved.text;
		this.open();
		if (saved.email) this.openEmail();
		if (saved.waiting) this.submit(saved.waiting);
	}

	#load(): void {
		if (this.#loading) return;
		this.#loading = true;
		this.#failed = false;
		fetchThread().then(
			([{ Conversation }]) => {
				const conversation = new Conversation();
				// The form first, so that the question says that it is open.
				if (this.#emailAsked) conversation.email.open();
				if (this.#waiting !== null) conversation.ask(this.#waiting);
				this.#waiting = null;
				this.#conversation = conversation;
			},
			(err) => {
				console.warn('[chat] thread failed to load', err);
				this.#loading = false;
				this.#failed = true;
			}
		);
	}
}

export const [getChat, setChat] = createContext<Chat>();
