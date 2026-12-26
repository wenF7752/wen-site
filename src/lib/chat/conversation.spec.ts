import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessageMetadata, ChatRequest } from '../types/chat';
import { Conversation } from './conversation.svelte';

const STOPPED = 'This answer was stopped.';
const CUT = 'The connection was lost before the answer was complete.';
const FAILED = 'Something went wrong. Please try again.';

const metadata: ChatMessageMetadata = { confidence: 'high', sources: ['projects'] };
const start = { type: 'start', messageMetadata: metadata };
const delta = (text: string) => ({ type: 'text-delta', id: 't1', delta: text });
const finish = (extra: Partial<ChatMessageMetadata> = {}) => ({
	type: 'finish',
	messageMetadata: { ...metadata, ...extra }
});
const form = (output: object) => ({ type: 'tool-output-available', toolCallId: 'c1', output });

// An answer of the route that the test writes piece by piece.
function live() {
	let controller!: ReadableStreamDefaultController<Uint8Array>;
	const cancel = vi.fn();
	const response = new Response(
		new ReadableStream<Uint8Array>({ start: (c) => void (controller = c), cancel })
	);
	return {
		response,
		cancel,
		send(...events: object[]) {
			const data = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
			controller.enqueue(new TextEncoder().encode(data));
		},
		close: () => controller.close(),
		fail: () => controller.error(new TypeError('offline'))
	};
}

let answers: (Response | Error)[];
let requests: { url: string; body: ChatRequest; signal: AbortSignal }[];

beforeEach(() => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	answers = [];
	requests = [];
	vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
		requests.push({ url, body: JSON.parse(init.body as string), signal: init.signal! });
		const answer = answers.shift()!;
		if (answer instanceof Error) throw answer;
		return answer;
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function next() {
	const answer = live();
	answers.push(answer.response);
	return answer;
}

const idle = (chat: Conversation) => vi.waitFor(() => expect(chat.status).toBe('idle'));
const lines = (chat: Conversation) => chat.messages.map(({ text, problem }) => [text, problem]);

async function answered(chat: Conversation, question: string, ...events: object[]) {
	const answer = next();
	chat.ask(question);
	answer.send(start, ...events, finish());
	answer.close();
	await idle(chat);
}

describe('Conversation', () => {
	it('goes from waiting over streaming to idle while the text grows', async () => {
		const chat = new Conversation();
		const answer = next();
		chat.ask('  What does Wen build?  ');
		expect(chat.status).toBe('waiting');
		expect(lines(chat)).toEqual([
			['What does Wen build?', null],
			['', null]
		]);
		expect(chat.messages.map(({ role }) => role)).toEqual(['user', 'assistant']);
		expect(chat.messages[1].metadata).toBeNull();

		answer.send(start);
		await vi.waitFor(() => expect(chat.messages[1].metadata).toEqual(metadata));
		expect(chat.status).toBe('waiting');

		answer.send(delta('Wen builds '));
		await vi.waitFor(() => expect(chat.messages[1].text).toBe('Wen builds '));
		expect(chat.status).toBe('streaming');

		answer.send(delta('LLM products.'), finish({ truncated: true }));
		answer.close();
		await idle(chat);
		expect(chat.messages[1]).toMatchObject({
			text: 'Wen builds LLM products.',
			metadata: { ...metadata, truncated: true },
			problem: null
		});
		expect(requests.map(({ url }) => url)).toEqual(['/api/chat']);
	});

	it('asks nothing for a blank question', () => {
		const chat = new Conversation();
		chat.ask('  \n');
		expect([chat.status, chat.messages.length, requests.length]).toEqual(['idle', 0, 0]);
	});

	it('stops a running answer for a new question and drops its late parts', async () => {
		const chat = new Conversation();
		const first = next();
		chat.ask('One?');
		first.send(start, delta('Half of'));
		await vi.waitFor(() => expect(chat.messages[1].text).toBe('Half of'));

		const second = next();
		chat.ask('Two?');
		expect(requests.length).toBe(2);
		expect(requests.map(({ signal }) => signal.aborted)).toEqual([true, false]);
		expect(chat.status).toBe('waiting');

		first.send(delta(' the answer'), form({ name: 'Ann' }), finish());
		await vi.waitFor(() => expect(first.cancel).toHaveBeenCalled());
		expect(chat.status).toBe('waiting');
		expect(chat.email.step).toBe('closed');

		second.send(start, delta('Whole.'), finish());
		second.close();
		await idle(chat);
		expect(lines(chat)).toEqual([
			['One?', null],
			['Half of', STOPPED],
			['Two?', null],
			['Whole.', null]
		]);
		expect(requests[1].body.messages.map(({ parts }) => parts[0].text)).toEqual([
			'One?',
			'Half of',
			'Two?'
		]);
	});

	it('keeps the text on stop', async () => {
		const chat = new Conversation();
		const answer = next();
		chat.ask('One?');
		answer.send(start, delta('Half of'));
		await vi.waitFor(() => expect(chat.status).toBe('streaming'));

		chat.stop();
		expect([chat.status, requests[0].signal.aborted]).toEqual(['idle', true]);
		answer.fail();
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(lines(chat)[1]).toEqual(['Half of', STOPPED]);
		expect(console.warn).not.toHaveBeenCalled();
	});

	it('leaves a whole answer alone on stop and retry', async () => {
		const chat = new Conversation();
		await answered(chat, 'One?', delta('Whole.'));
		chat.stop();
		chat.retry();
		expect(lines(chat)[1]).toEqual(['Whole.', null]);
		expect(requests.length).toBe(1);
	});

	it('replaces the broken answer on retry and sends the same question', async () => {
		const chat = new Conversation();
		await answered(chat, 'One?', delta('First.'));
		answers.push(new TypeError('offline'));
		chat.ask('Two?');
		await idle(chat);

		const answer = next();
		chat.retry();
		answer.send(start, delta('Second.'), finish());
		answer.close();
		await idle(chat);
		expect(lines(chat)).toEqual([
			['One?', null],
			['First.', null],
			['Two?', null],
			['Second.', null]
		]);
		expect(requests[2].body.messages.map(({ parts }) => parts)).toEqual(
			requests[1].body.messages.map(({ parts }) => parts)
		);
	});

	it('empties the list on clear during an answer, and nothing appears later', async () => {
		const chat = new Conversation();
		const answer = next();
		chat.ask('One?');
		answer.send(start, delta('Half of'));
		await vi.waitFor(() => expect(chat.status).toBe('streaming'));
		chat.email.open();

		chat.clear();
		expect([chat.status, chat.messages.length]).toEqual(['idle', 0]);
		expect([chat.email.step, requests[0].signal.aborted]).toEqual(['closed', true]);

		answer.send(delta(' the answer'), form({}), finish());
		await vi.waitFor(() => expect(answer.cancel).toHaveBeenCalled());
		expect([chat.status, chat.messages.length, chat.email.step]).toEqual(['idle', 0, 'closed']);
	});

	it.each([
		['a 429', 429, JSON.stringify({ error: 'Too many requests.' }), 'Too many requests.'],
		['a 500', 500, JSON.stringify({ error: FAILED }), FAILED],
		['an error page', 504, '<html>', FAILED]
	])('says what happened after %s', async (_, status, body, problem) => {
		answers.push(new Response(body, { status }));
		const chat = new Conversation();
		chat.ask('One?');
		await idle(chat);
		expect(lines(chat)[1]).toEqual(['', problem]);
	});

	it('says that the connection was lost when the request fails', async () => {
		answers.push(new TypeError('offline'));
		const chat = new Conversation();
		chat.ask('One?');
		await idle(chat);
		expect(lines(chat)[1]).toEqual(['', CUT]);
	});

	it.each([
		['breaks', (answer: ReturnType<typeof live>) => answer.fail()],
		['ends without finish', (answer: ReturnType<typeof live>) => answer.close()]
	])('keeps the text of a stream that %s', async (_, end) => {
		const chat = new Conversation();
		const answer = next();
		chat.ask('One?');
		answer.send(start, delta('Half of'));
		await vi.waitFor(() => expect(chat.status).toBe('streaming'));
		end(answer);
		await idle(chat);
		expect(lines(chat)[1]).toEqual(['Half of', CUT]);
	});

	it('takes the problem from an answer that the server could not finish', async () => {
		const chat = new Conversation();
		const answer = next();
		chat.ask('One?');
		answer.send(start, delta('Half of'), finish({ error: { message: FAILED } }));
		answer.close();
		await idle(chat);
		expect(lines(chat)[1]).toEqual(['Half of', FAILED]);
	});

	it('posts only id, role and text parts of the last ten messages with text', async () => {
		const chat = new Conversation();
		for (const n of [1, 2, 3, 4, 5]) await answered(chat, `Q${n}`, delta(`A${n}`));
		await answered(chat, 'Q6', form({}));
		await answered(chat, 'Q7', delta('A7'));

		const posted = requests[6].body.messages;
		expect(posted.map(({ parts }) => parts[0].text)).toEqual(
			'Q2 A2 Q3 A3 Q4 A4 Q5 A5 Q6 Q7'.split(' ')
		);
		expect(posted.at(-1)).toEqual({
			id: chat.messages.at(-2)!.id,
			role: 'user',
			parts: [{ type: 'text', text: 'Q7' }]
		});
		for (const message of posted) expect(Object.keys(message)).toEqual(['id', 'role', 'parts']);
		expect(new Set(chat.messages.map(({ id }) => id)).size).toBe(14);
	});

	it('announces an answer once, when it has ended', async () => {
		const chat = new Conversation();
		const answer = next();
		chat.ask('One?');
		answer.send(start, delta('**Half** of `it`'));
		await vi.waitFor(() => expect(chat.status).toBe('streaming'));
		expect(chat.announcement).toBe('');

		answer.send(finish());
		answer.close();
		await idle(chat);
		expect(chat.announcement).toBe('Half of it');
	});

	it('announces that an answer was cut or stopped', async () => {
		const chat = new Conversation();
		const answer = next();
		chat.ask('One?');
		answer.send(start, delta('Half of'), finish({ truncated: true }));
		answer.close();
		await idle(chat);
		expect(chat.announcement).toBe('Half of The answer was cut at its length limit.');

		next();
		chat.ask('Two?');
		chat.stop();
		expect(chat.announcement).toBe(STOPPED);
	});

	it('announces that an answer opened the contact form', async () => {
		const chat = new Conversation();
		await answered(chat, 'email Wen', form({}));
		expect(chat.announcement).toBe('The contact form is open.');

		chat.email.cancel();
		await answered(chat, 'One?', delta('Ask him.'), form({}));
		expect(chat.announcement).toBe('Ask him. The contact form is open.');

		await answered(chat, 'Two?', delta('Whole.'));
		expect(chat.announcement).toBe('Whole.');
	});

	it('says where to change the details when the form is already open', async () => {
		const sentence = 'The form is open above. Change your details there.';
		const chat = new Conversation();
		chat.email.open({ email: 'old@example.com' });

		await answered(chat, 'Use new@example.com', form({ email: 'new@example.com' }));
		expect(chat.email.contact.email).toBe('old@example.com');
		expect(chat.messages[1]).toMatchObject({ text: sentence, metadata: null, problem: null });
		expect(chat.announcement).toBe(sentence);

		await answered(chat, 'One?', delta('Sure.'), form({}), form({}));
		expect(chat.messages[3]).toMatchObject({ text: `Sure.\n\n${sentence}`, metadata });
		expect(chat.announcement).toBe(`Sure.\n\n${sentence}`);
	});

	it('announces only an opened form when one answer asks for it twice', async () => {
		const chat = new Conversation();
		await answered(chat, 'email Wen', form({}), form({}));
		expect(chat.messages[1].text).toBe('');
		expect(chat.announcement).toBe('The contact form is open.');
	});

	it('opens the form with the fields of the model and reports it with each question', async () => {
		const chat = new Conversation();
		await answered(chat, 'email Wen', form({ name: 'Ann' }));
		expect([chat.email.step, chat.email.contact.name]).toEqual(['form', 'Ann']);

		await answered(chat, 'One?');
		chat.email.cancel();
		await answered(chat, 'Two?');
		expect(requests.map(({ body }) => body.emailFormOpen)).toEqual([false, true, false]);
	});
});
