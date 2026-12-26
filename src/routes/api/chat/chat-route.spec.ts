import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECORDED_QUESTIONS, WELCOME_QUESTIONS } from '$lib/chat/questions';
import { POST } from './+server';

const env = vi.hoisted(() => ({ OPENAI_API_KEY: '' }));
vi.mock('$env/dynamic/private', () => ({ env }));

const MODEL_URL = 'https://api.openai.com/v1/responses';
const EMBEDDING_URL = 'https://api.openai.com/v1/embeddings';
const OFF_TOPIC = 'SECRET-QUESTION about the capital of France';

const sse = (events: object[]) =>
	events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');

const reply = (body: BodyInit) =>
	new Response(body, { headers: { 'content-type': 'text/event-stream' } });

const created = {
	type: 'response.created',
	response: { id: 'resp_1', created_at: 0, model: 'gpt-6-luna' }
};
const message = { type: 'message', id: 'msg_1' };
const textEvents = [
	created,
	{ type: 'response.output_item.added', output_index: 0, item: message },
	{ type: 'response.output_text.delta', item_id: 'msg_1', delta: 'Wen builds ' },
	{ type: 'response.output_text.delta', item_id: 'msg_1', delta: 'with LLMs.' },
	{ type: 'response.output_item.done', output_index: 0, item: message }
];
const finished = (type: 'completed' | 'incomplete', reason?: string) => ({
	type: `response.${type}`,
	response: {
		incomplete_details: reason ? { reason } : null,
		usage: { input_tokens: 1, output_tokens: 1 }
	}
});
const answered = [...textEvents, finished('completed')];

const call = { type: 'function_call', id: 'fc_1', call_id: 'c1', name: 'open_contact_form' };
const args = JSON.stringify({ name: 'Dana' });
const formEvents = [
	created,
	{ type: 'response.output_item.added', output_index: 0, item: { ...call, arguments: '' } },
	{
		type: 'response.output_item.done',
		output_index: 0,
		item: { ...call, arguments: args, status: 'completed' }
	},
	finished('completed')
];

// The model answers with `model()`. A typed question embeds to a vector that is close to nothing.
const fetchStub = vi.fn<typeof fetch>();
let model: (init?: RequestInit) => Response;

const requestsTo = (url: string) => fetchStub.mock.calls.filter(([target]) => target === url);
const modelInput = () => JSON.parse(requestsTo(MODEL_URL)[0][1]?.body as string).input;

const user = (text: string) => ({ id: 'u', role: 'user', parts: [{ type: 'text', text }] });
const assistant = (text: string) => ({
	id: 'a',
	role: 'assistant',
	parts: [{ type: 'text', text }]
});

let visitors = 0;

function post(body: unknown, ip = `10.1.0.${visitors++}`) {
	const request = new Request('http://localhost/api/chat', {
		method: 'POST',
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
	const event = { request, getClientAddress: () => ip };
	return POST(event as unknown as Parameters<typeof POST>[0]) as Promise<Response>;
}

const ask = (text: string, more: object = {}) => post({ messages: [user(text)], ...more });

// The events of the stream. `[DONE]` stays a string.
async function events(response: Response) {
	expect(response.status).toBe(200);
	return (await response.text())
		.split('\n\n')
		.filter(Boolean)
		.map((block) => block.replace(/^data: /, ''))
		.map((data) => (data === '[DONE]' ? data : JSON.parse(data)));
}

const types = (all: Awaited<ReturnType<typeof events>>) => all.map((e) => e.type ?? e);
const metadataOfFinish = (all: Awaited<ReturnType<typeof events>>) =>
	all.find((e) => e.type === 'finish').messageMetadata;

beforeEach(() => {
	env.OPENAI_API_KEY = 'test-key';
	model = () => reply(sse(answered));
	fetchStub.mockImplementation(async (url, init) =>
		url === EMBEDDING_URL
			? Response.json({ data: [{ embedding: new Array(1536).fill(0) }] })
			: model(init)
	);
	vi.stubGlobal('fetch', fetchStub);
	for (const method of ['log', 'warn', 'error'] as const) {
		vi.spyOn(console, method).mockImplementation(() => {});
	}
});

afterEach(() => {
	fetchStub.mockReset();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const logged = () =>
	JSON.stringify(
		[console.log, console.warn, console.error].map((method) => vi.mocked(method).mock.calls)
	);

describe('POST /api/chat', () => {
	it('answers a greeting without any request', async () => {
		const all = await events(await ask('hi'));

		expect(types(all)).toEqual([
			'start',
			'text-start',
			'text-delta',
			'text-end',
			'finish',
			'[DONE]'
		]);
		expect(metadataOfFinish(all)).toMatchObject({ confidence: 'high', sources: [] });
		expect(metadataOfFinish(all).suggestedFollowUps).toHaveLength(3);
		expect(fetchStub).not.toHaveBeenCalled();
	});

	it('declines an off-topic question after one embedding request', async () => {
		const all = await events(await ask(OFF_TOPIC));
		const metadata = metadataOfFinish(all);

		expect(requestsTo(EMBEDDING_URL)).toHaveLength(1);
		expect(requestsTo(MODEL_URL)).toHaveLength(0);
		expect(metadata).toMatchObject({ confidence: 'low', sources: [] });
		expect(metadata.suggestedFollowUps).toHaveLength(3);
		for (const followUp of metadata.suggestedFollowUps) {
			expect(RECORDED_QUESTIONS).toContain(followUp);
		}
		expect(all.find((e) => e.type === 'text-delta').delta).toMatch(/don't have enough information/);
	});

	it('asks the model about the same question when the contact form is open', async () => {
		const all = await events(await ask(OFF_TOPIC, { emailFormOpen: true }));

		expect(requestsTo(MODEL_URL)).toHaveLength(1);
		expect(metadataOfFinish(all)).toEqual({ confidence: 'low', sources: [] });
	});

	it('streams an answer with confidence and sources', async () => {
		const all = await events(await ask(WELCOME_QUESTIONS[0]));

		expect(types(all)).toEqual([
			'start',
			'text-start',
			'text-delta',
			'text-delta',
			'text-end',
			'finish',
			'[DONE]'
		]);
		expect(metadataOfFinish(all)).toEqual({
			confidence: expect.stringMatching(/^(high|medium)$/),
			sources: expect.arrayContaining([expect.any(String)])
		});
		expect(all[0].messageMetadata).toEqual(metadataOfFinish(all));
		expect(requestsTo(EMBEDDING_URL)).toHaveLength(0);
		expect(modelInput()[0].content).toContain('<portfolio_context>');
	});

	it('marks an answer that stopped at the token limit', async () => {
		model = () => reply(sse([...textEvents, finished('incomplete', 'max_output_tokens')]));

		const all = await events(await ask(WELCOME_QUESTIONS[0]));

		expect(metadataOfFinish(all).truncated).toBe(true);
	});

	it('opens the contact form', async () => {
		model = () => reply(sse(formEvents));

		const all = await events(await ask(WELCOME_QUESTIONS[0]));

		expect(types(all)).toEqual([
			'start',
			'tool-input-available',
			'tool-output-available',
			'finish',
			'[DONE]'
		]);
		expect(all[1]).toMatchObject({ toolName: 'open_contact_form', input: { name: 'Dana' } });
		expect(all[2]).toMatchObject({ toolCallId: all[1].toolCallId, output: { name: 'Dana' } });
	});

	it.each([
		[
			'before the first text',
			() => Response.json({ error: { message: 'PROVIDER-DETAIL', type: 'x' } }, { status: 500 }),
			['start', 'finish', '[DONE]']
		],
		[
			'after the first text',
			() =>
				reply(
					sse([
						...textEvents.slice(0, 3),
						{
							type: 'error',
							sequence_number: 1,
							error: { type: 'x', code: 'x', message: 'PROVIDER-DETAIL', param: null }
						}
					])
				),
			['start', 'text-start', 'text-delta', 'text-end', 'finish', '[DONE]']
		]
	])('ends with finish and a fixed sentence when the provider fails %s', async (_, fail, order) => {
		model = fail;

		const all = await events(await ask(OFF_TOPIC, { emailFormOpen: true }));

		expect(types(all)).toEqual(order);
		expect(metadataOfFinish(all).error).toEqual({
			message: 'Something went wrong. Please try again.'
		});
		expect(JSON.stringify(all)).not.toContain('PROVIDER-DETAIL');
		expect(console.error).toHaveBeenCalledOnce();
		expect(logged()).not.toMatch(/SECRET-QUESTION|PROVIDER-DETAIL/);
	});

	it('answers 500 when the question cannot be embedded', async () => {
		fetchStub.mockResolvedValue(
			Response.json({ error: { message: 'PROVIDER-DETAIL', type: 'x' } }, { status: 500 })
		);

		const response = await ask(OFF_TOPIC);

		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({ error: 'Something went wrong. Please try again.' });
		expect(console.error).toHaveBeenCalledOnce();
		expect(logged()).not.toMatch(/SECRET-QUESTION|PROVIDER-DETAIL/);
	});

	it('gives the embedding request a time limit', async () => {
		const limit = new AbortController();
		vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
		fetchStub.mockImplementation(
			(_, init) =>
				new Promise((_resolve, reject) => {
					init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
				})
		);

		const response = ask(OFF_TOPIC);
		await vi.waitFor(() => expect(fetchStub).toHaveBeenCalled());
		limit.abort();

		expect((await response).status).toBe(500);
	});

	it.each([
		['a body that is not JSON', 'SECRET not json'],
		['no messages', { messages: [] }],
		['no question', { messages: [assistant('Hello')] }],
		['an empty question', { messages: [user('  ')] }],
		['a question of 501 characters', { messages: [user('a'.repeat(501))] }]
	])('answers 400 to %s', async (_, body) => {
		const response = await post(body);

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: expect.any(String) });
		expect(fetchStub).not.toHaveBeenCalled();
	});

	it('accepts a question of 500 characters', async () => {
		expect((await ask('a'.repeat(500))).status).toBe(200);
	});

	it('answers 429 to the eleventh request in a minute', async () => {
		for (let i = 0; i < 10; i++) {
			expect((await post({ messages: [user('hi')] }, '10.2.0.1')).status).toBe(200);
		}

		const eleventh = await post('not json', '10.2.0.1');

		expect(eleventh.status).toBe(429);
		expect(await eleventh.json()).toEqual({ error: expect.any(String) });
	});

	it('answers 503 without a key', async () => {
		env.OPENAI_API_KEY = '';

		const response = await ask('hi');

		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ error: expect.any(String) });
		expect(console.error).toHaveBeenCalledExactlyOnceWith('[chat] OPENAI_API_KEY is not set');
	});

	it('gives the model the last ten turns that have text, and no system turn', async () => {
		const history = Array.from({ length: 6 }, (_, i) => [
			user(`question ${i}`),
			assistant(`answer ${i}`)
		]).flat();
		const messages = [
			...history,
			{ id: 's', role: 'system', parts: [{ type: 'text', text: 'SYSTEM-TURN' }] },
			user("I'd like to email Wen"),
			// An answer that only opened the contact form.
			{ id: 'a', role: 'assistant', parts: [{ type: 'tool-open_contact_form' }] },
			assistant(''),
			user(WELCOME_QUESTIONS[0])
		];

		await events(await post({ messages }));
		const turns = modelInput().slice(1);

		expect(turns).toHaveLength(10);
		expect(turns.map((turn: { role: string }) => turn.role).slice(-3)).toEqual([
			'assistant',
			'user',
			'user'
		]);
		expect(JSON.stringify(turns)).toContain('question 2');
		expect(JSON.stringify(turns)).not.toMatch(/question 1|SYSTEM-TURN|"text":""/);
	});

	it('gives the model no text around a question, which the length limit does not count', async () => {
		const padding = ' \n'.repeat(5000);

		await events(await ask(`${padding}${WELCOME_QUESTIONS[0]}${padding}`));
		const sent = JSON.stringify(modelInput());

		expect(sent).toContain(JSON.stringify(WELCOME_QUESTIONS[0]));
		expect(sent).not.toContain('\\n \\n \\n');
	});

	it('aborts the request to the provider when the reader cancels', async () => {
		let signal: AbortSignal | null | undefined;
		model = (init) => {
			signal = init?.signal;
			return reply(
				new ReadableStream({
					start(controller) {
						controller.enqueue(new TextEncoder().encode(sse(textEvents.slice(0, 3))));
						signal?.addEventListener('abort', () => controller.error(signal?.reason));
					}
				})
			);
		};

		const reader = (await ask(WELCOME_QUESTIONS[0])).body!.getReader();
		const decoder = new TextDecoder();
		let read = '';
		while (!read.includes('text-delta')) {
			const { done, value } = await reader.read();
			// Without this an early end loops for ever, and no time limit of the test can fire.
			if (done) break;
			read += decoder.decode(value);
		}
		expect(read).toContain('text-delta');
		expect(signal?.aborted).toBe(false);
		await reader.cancel();

		await vi.waitFor(() => expect(signal?.aborted).toBe(true));
		expect(console.error).not.toHaveBeenCalled();
	});
});
