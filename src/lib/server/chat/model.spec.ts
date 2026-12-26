import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LogSafeError } from '$lib/server/log-safe';
import { streamAnswer, type AnswerEvent } from './model';

const env = vi.hoisted(() => ({ OPENAI_API_KEY: '' }));
vi.mock('$env/dynamic/private', () => ({ env }));

const fetchStub = vi.fn<typeof fetch>();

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

const toolEvents = (args: string) => {
	const call = { type: 'function_call', id: 'fc_1', call_id: 'c1', name: 'open_contact_form' };
	return [
		created,
		{ type: 'response.output_item.added', output_index: 0, item: { ...call, arguments: '' } },
		{
			type: 'response.function_call_arguments.delta',
			item_id: 'fc_1',
			output_index: 0,
			delta: args
		},
		{
			type: 'response.output_item.done',
			output_index: 0,
			item: { ...call, arguments: args, status: 'completed' }
		},
		finished('completed')
	];
};

const ask = (signal = new AbortController().signal) =>
	streamAnswer({ turns: [{ role: 'user', text: 'SECRET' }], context: 'CONTEXT', signal });

async function collect(answer = ask()) {
	const events: AnswerEvent[] = [];
	for await (const event of answer) events.push(event);
	return events;
}

beforeEach(() => {
	env.OPENAI_API_KEY = 'test-key';
	vi.stubGlobal('fetch', fetchStub);
	vi.spyOn(console, 'warn');
	vi.spyOn(console, 'error');
});

afterEach(() => {
	fetchStub.mockReset();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('streamAnswer', () => {
	it('sends the settings of the chat model, and the SDK drops none', async () => {
		fetchStub.mockResolvedValue(reply(sse([...textEvents, finished('completed')])));
		await collect(
			streamAnswer({
				turns: [
					{ role: 'user', text: 'first' },
					{ role: 'assistant', text: 'second' },
					{ role: 'user', text: 'third' }
				],
				context: 'CONTEXT',
				signal: new AbortController().signal
			})
		);

		expect(fetchStub).toHaveBeenCalledOnce();
		const [url, init] = fetchStub.mock.calls[0];
		const body = JSON.parse(init?.body as string);
		expect(url).toBe('https://api.openai.com/v1/responses');
		expect(body).toMatchObject({
			model: 'gpt-6-luna',
			reasoning: { effort: 'none' },
			store: false,
			stream: true,
			max_output_tokens: expect.any(Number),
			tools: [{ type: 'function', name: 'open_contact_form', strict: false }]
		});
		expect(body.tools).toHaveLength(1);
		expect(body.input.map((item: { role: string }) => item.role)).toEqual([
			'developer',
			'user',
			'assistant',
			'user'
		]);
		expect(body.input[0].content).toContain('<portfolio_context>\nCONTEXT\n</portfolio_context>');
		expect(console.warn).not.toHaveBeenCalled();
	});

	it('gives the text parts in order and one end', async () => {
		fetchStub.mockResolvedValue(reply(sse([...textEvents, finished('completed')])));
		expect(await collect()).toEqual([
			{ type: 'text', text: 'Wen builds ' },
			{ type: 'text', text: 'with LLMs.' },
			{ type: 'end', truncated: false }
		]);
	});

	it('marks an answer that stopped at the token limit', async () => {
		fetchStub.mockResolvedValue(
			reply(sse([...textEvents, finished('incomplete', 'max_output_tokens')]))
		);
		expect((await collect()).at(-1)).toEqual({ type: 'end', truncated: true });
	});

	it('opens the contact form with the fields that were filled', async () => {
		const args = JSON.stringify({ name: 'Dana', email: '', company: ' Acme ', other: 'x' });
		fetchStub.mockResolvedValue(reply(sse(toolEvents(args))));
		expect(await collect()).toEqual([
			{ type: 'contact-form', fields: { name: 'Dana', company: 'Acme' } },
			{ type: 'end', truncated: false }
		]);
	});

	it('opens an empty form when the arguments are not usable', async () => {
		fetchStub.mockResolvedValue(reply(sse(toolEvents('null'))));
		expect((await collect())[0]).toEqual({ type: 'contact-form', fields: {} });
	});

	const brokenAfterText = () => {
		let sent = false;
		return new ReadableStream({
			pull(controller) {
				if (sent) return controller.error(new TypeError('terminated: SECRET'));
				sent = true;
				controller.enqueue(new TextEncoder().encode(sse(textEvents.slice(0, 3))));
			}
		});
	};

	it.each([
		[
			'an HTTP 500',
			() =>
				new Response(JSON.stringify({ error: { message: 'bad input: SECRET', type: 'x' } }), {
					status: 500
				})
		],
		['a stream that breaks', () => reply(brokenAfterText())],
		['a stream that ends early', () => reply(sse(textEvents))],
		[
			'an error event',
			() =>
				reply(
					sse([
						created,
						{
							type: 'error',
							sequence_number: 1,
							error: { type: 'x', code: 'x', message: 'SECRET', param: null }
						}
					])
				)
		]
	])('throws a LogSafeError without the prompt for %s', async (_, response) => {
		fetchStub.mockResolvedValue(response());
		const error: Error = await collect().catch((err) => err);
		expect(error).toBeInstanceOf(LogSafeError);
		expect(error.message).not.toMatch(/SECRET|CONTEXT/);
		expect(error.cause).toBeUndefined();
		expect(console.error).not.toHaveBeenCalled();
	});

	const errorEvent = (code: string) =>
		reply(
			sse([
				created,
				{
					type: 'error',
					sequence_number: 1,
					error: { type: 'x', code, message: 'SECRET', param: null }
				}
			])
		);

	it.each([
		['insufficient_quota', 'insufficient_quota'],
		['SECRET words', 'unknown'],
		['a'.repeat(65), 'unknown']
	])('names the error code %s of a stream as %s', async (code, named) => {
		fetchStub.mockResolvedValue(errorEvent(code));
		await expect(collect()).rejects.toThrow(new LogSafeError(`Chat model error: ${named}`));
	});

	it.each([
		['a refusal', [created, finished('completed')]],
		[
			'only white space',
			[
				...textEvents.slice(0, 2),
				{ type: 'response.output_text.delta', item_id: 'msg_1', delta: ' \n' },
				finished('completed')
			]
		]
	])('fails an answer with no text and no form: %s', async (_, events) => {
		fetchStub.mockResolvedValue(reply(sse(events)));
		await expect(collect()).rejects.toThrow(new LogSafeError('Chat model error: answer was empty'));
	});

	it('names the time limit when no response comes in time', async () => {
		const limit = new AbortController();
		vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
		fetchStub.mockImplementation(
			(_, init) =>
				new Promise((_resolve, reject) => {
					init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
				})
		);
		const answer = collect().catch((err) => err);
		await vi.waitFor(() => expect(fetchStub).toHaveBeenCalled());
		limit.abort(new DOMException('The operation timed out', 'TimeoutError'));

		expect(await answer).toEqual(new LogSafeError('Chat model error: timed out'));
	});

	it('sends no request without a key', async () => {
		env.OPENAI_API_KEY = '';
		await expect(collect()).rejects.toThrow(new LogSafeError('Missing OPENAI_API_KEY'));
		expect(fetchStub).not.toHaveBeenCalled();
	});

	it('aborts the request when the signal aborts', async () => {
		fetchStub.mockImplementation(
			(_, init) =>
				new Promise((_resolve, reject) => {
					init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
				})
		);
		const controller = new AbortController();
		const answer = collect(ask(controller.signal)).catch((err) => err);
		await vi.waitFor(() => expect(fetchStub).toHaveBeenCalled());
		controller.abort();

		expect(await answer).toBeInstanceOf(LogSafeError);
		expect(fetchStub.mock.calls[0][1]?.signal?.aborted).toBe(true);
	});
});
