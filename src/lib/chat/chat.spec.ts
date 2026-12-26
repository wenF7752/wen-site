import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatRequest } from '../types/chat';
import { Chat } from './chat.svelte';

// The parts of a popover element that the chat uses. The browser fires `toggle` for each change.
function popover(open = false) {
	const element = Object.assign(new EventTarget(), {
		popover: 'auto',
		shown: open,
		matches: (selector: string) => selector === ':popover-open' && element.shown,
		togglePopover(force: boolean) {
			if (force === element.shown) return;
			element.shown = force;
			const newState = force ? 'open' : 'closed';
			element.dispatchEvent(Object.assign(new Event('toggle'), { newState }));
		}
	});
	return element as typeof element & HTMLElement;
}

let requests: ChatRequest[];

beforeEach(() => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	requests = [];
	// No answer comes, so each question stays as it was sent.
	vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
		requests.push(JSON.parse(init.body as string));
		return new Promise<Response>(() => {});
	});
});

afterEach(() => {
	vi.doUnmock('./conversation.svelte');
	vi.doUnmock('$lib/components/chat/ChatThread.svelte');
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function shell(element = popover()) {
	const chat = new Chat();
	const detach = chat.window(element) as () => void;
	return { chat, element, detach };
}

const loaded = (chat: Chat) => vi.waitFor(() => expect(chat.conversation).not.toBeNull());
const asked = () =>
	requests.map(({ messages }) => messages.map(({ parts }) => parts[0].text).join(' | '));

describe('Chat', () => {
	it('opens the window, holds the question until the thread has loaded and asks it once', async () => {
		const { chat, element } = shell();
		chat.text = '  What does Wen build? \n';
		chat.submit();
		expect([element.shown, chat.isOpen]).toEqual([true, true]);
		expect([chat.text, chat.waiting, chat.conversation]).toEqual([
			'',
			'What does Wen build?',
			null
		]);
		expect(requests).toEqual([]);

		await loaded(chat);
		expect(chat.waiting).toBeNull();
		expect(asked()).toEqual(['What does Wen build?']);
		chat.close();
		chat.open();
		expect(asked()).toHaveLength(1);
	});

	it('leaves a second question in the box while the first one waits', async () => {
		const { chat } = shell();
		chat.submit('One?');
		chat.text = 'Two?';
		chat.submit();
		expect([chat.waiting, chat.text]).toEqual(['One?', 'Two?']);
		chat.submit('Three?');
		expect(chat.text).toBe('Two?');

		await loaded(chat);
		expect([asked(), chat.text]).toEqual([['One?'], 'Two?']);
		chat.submit();
		expect([asked(), chat.text, chat.waiting]).toEqual([['One?', 'One? | Two?'], '', null]);
	});

	it('puts a second question from elsewhere into the empty box', () => {
		const { chat } = shell();
		chat.submit('One?');
		expect(chat.submit('Two?')).toBe(true);
		expect([chat.waiting, chat.text]).toEqual(['One?', 'Two?']);
		// The box is taken, so the caller has to keep this one.
		expect(chat.submit('Three?')).toBe(false);
	});

	it('drops the waiting question and the asked form on a new chat', async () => {
		const { chat } = shell();
		chat.openEmail();
		chat.submit('One?');
		chat.clear();
		expect(chat.waiting).toBeNull();
		await loaded(chat);
		expect([requests, chat.conversation!.email.step]).toEqual([[], 'closed']);

		chat.submit('Two?');
		chat.clear();
		expect(chat.conversation!.messages).toEqual([]);
	});

	it('keeps the box when the question comes from elsewhere', async () => {
		const { chat } = shell();
		chat.text = 'A draft';
		chat.submit('One?');
		await loaded(chat);
		expect([asked(), chat.text]).toEqual([['One?'], 'A draft']);
	});

	it('opens nothing for an empty text', () => {
		const { chat, element } = shell();
		chat.submit();
		chat.submit(' \n');
		expect([element.shown, chat.isOpen, chat.waiting]).toEqual([false, false, null]);
	});

	it.each(['./conversation.svelte', '$lib/components/chat/ChatThread.svelte'])(
		'keeps the question and sends nothing when %s cannot be loaded',
		async (module) => {
			vi.doMock(module, () => {
				throw new Error('offline');
			});
			const { chat } = shell();
			chat.submit('One?');
			await vi.waitFor(() => expect(chat.failed).toBe(true));
			expect([chat.waiting, chat.conversation]).toEqual(['One?', null]);
			expect(requests).toEqual([]);
		}
	);

	// The part of sessionStorage that the chat uses, and the reload of the page.
	function browser() {
		const stored = new Map<string, string>();
		const reload = vi.fn();
		vi.stubGlobal('sessionStorage', {
			getItem: (key: string) => stored.get(key) ?? null,
			setItem: (key: string, value: string) => void stored.set(key, value),
			removeItem: (key: string) => void stored.delete(key)
		});
		vi.stubGlobal('location', { reload });
		return { stored, reload };
	}

	it('reloads on retry, and the next page asks the saved question once', async () => {
		const { stored, reload } = browser();
		vi.doMock('./conversation.svelte', () => {
			throw new Error('offline');
		});
		const { chat } = shell();
		chat.openEmail();
		chat.submit('One?');
		chat.text = 'A draft';
		await vi.waitFor(() => expect(chat.failed).toBe(true));
		expect(reload).not.toHaveBeenCalled();
		chat.retry();
		expect(reload).toHaveBeenCalledOnce();

		vi.doUnmock('./conversation.svelte');
		const next = shell();
		expect([next.element.shown, next.chat.waiting, next.chat.text]).toEqual([
			true,
			'One?',
			'A draft'
		]);
		expect(stored.size).toBe(0);
		await loaded(next.chat);
		expect(asked()).toEqual(['One?']);
		expect(next.chat.conversation!.email.step).toBe('form');

		const third = shell();
		expect([third.element.shown, third.chat.waiting, third.chat.text]).toEqual([false, null, '']);
	});

	it('opens the window again after a retry without a question', () => {
		browser();
		shell().chat.retry();
		expect(shell().element.shown).toBe(true);
	});

	it('does not reload when the question cannot be saved', () => {
		const { reload } = browser();
		vi.stubGlobal('sessionStorage', {
			getItem: () => null,
			setItem: () => {
				throw new Error('quota');
			}
		});
		expect(shell().chat.retry()).toBe(false);
		expect(reload).not.toHaveBeenCalled();
	});

	it('follows the toggle event and loads the thread for a window that the browser opened', async () => {
		const { chat, element } = shell();
		expect(chat.isOpen).toBe(false);
		element.togglePopover(true);
		expect(chat.isOpen).toBe(true);
		await loaded(chat);
		element.togglePopover(false);
		expect(chat.isOpen).toBe(false);
	});

	it('sees a window that was open before the script ran', async () => {
		const { chat } = shell(popover(true));
		expect(chat.isOpen).toBe(true);
		await loaded(chat);
		chat.close();
		expect(chat.isOpen).toBe(false);
	});

	it('removes the listener with the element', () => {
		const { chat, element, detach } = shell();
		detach();
		element.togglePopover(true);
		expect(chat.isOpen).toBe(false);
	});

	it('opens the contact form, also when asked before the thread has loaded', async () => {
		const { chat, element } = shell();
		chat.openEmail();
		chat.submit('One?');
		expect(element.shown).toBe(true);
		await loaded(chat);
		expect(chat.conversation!.email.step).toBe('form');
		expect(requests[0].emailFormOpen).toBe(true);

		chat.conversation!.email.cancel();
		chat.openEmail();
		expect(chat.conversation!.email.step).toBe('form');
	});

	it('fetches the thread ahead of the first question and opens nothing', async () => {
		vi.resetModules();
		const fetched = vi.fn();
		vi.doMock('$lib/components/chat/ChatThread.svelte', () => {
			fetched();
			return { default: {} };
		});
		const { chat, element } = shell();
		chat.preload();
		await vi.waitFor(() => expect(fetched).toHaveBeenCalled());
		expect([element.shown, chat.conversation, chat.failed]).toEqual([false, null, false]);
	});

	it('leaves a failed fetch ahead to the load that opens the window', async () => {
		vi.resetModules();
		vi.doMock('$lib/components/chat/ChatThread.svelte', () => {
			throw new Error('offline');
		});
		const { chat } = shell();
		chat.preload();
		await new Promise((done) => setTimeout(done, 20));
		expect(chat.failed).toBe(false);
		chat.open();
		await vi.waitFor(() => expect(chat.failed).toBe(true));
	});
});
