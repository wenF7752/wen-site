import { APICallError } from 'ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { embedTexts } from './embedding';
import { LogSafeError, safeReason } from './log-safe';

const env = vi.hoisted(() => ({ OPENAI_API_KEY: '' }));
vi.mock('$env/dynamic/private', () => ({ env }));

const fetchStub = vi.fn<typeof fetch>();
const signal = new AbortController().signal;

const reply = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});

beforeEach(() => {
	env.OPENAI_API_KEY = 'test-key';
	vi.stubGlobal('fetch', fetchStub);
});

afterEach(() => {
	fetchStub.mockReset();
	vi.unstubAllGlobals();
});

describe('embedTexts', () => {
	it('sends one request and gives one vector per text, in order', async () => {
		const texts = ['3', '1', '2'];
		fetchStub.mockResolvedValue(
			reply(200, { data: texts.map((text) => ({ embedding: [Number(text)] })) })
		);
		expect(await embedTexts(texts, signal)).toEqual(texts.map((t) => Float32Array.of(Number(t))));
		expect(fetchStub).toHaveBeenCalledOnce();
		expect(JSON.parse(fetchStub.mock.calls[0][1]?.body as string)).toMatchObject({
			model: 'text-embedding-3-small',
			input: texts
		});
	});

	it('keeps the text out of a provider failure', async () => {
		fetchStub.mockResolvedValue(
			reply(401, { error: { message: 'bad input: SECRET', type: 'invalid_request_error' } })
		);
		const error: Error = await embedTexts(['SECRET'], signal).catch((err) => err);
		expect(error).toBeInstanceOf(LogSafeError);
		expect(error.message).toBe('Embedding error: AI_APICallError 401');
		expect(error.cause).toBeUndefined();
	});

	it('sends no request without a key', async () => {
		env.OPENAI_API_KEY = '';
		await expect(embedTexts(['a'], signal)).rejects.toThrow(
			new LogSafeError('Missing OPENAI_API_KEY')
		);
		expect(fetchStub).not.toHaveBeenCalled();
	});

	it('ends the call when the signal aborts', async () => {
		const limit = new AbortController();
		fetchStub.mockImplementation(
			(_, init) =>
				new Promise((_, reject) =>
					init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
				)
		);
		const failed = expect(embedTexts(['a'], limit.signal)).rejects.toThrow(
			new LogSafeError('Embedding error: AbortError')
		);
		await vi.waitFor(() => expect(fetchStub).toHaveBeenCalled());
		limit.abort();
		await failed;
	});
});

describe('safeReason', () => {
	const apiError = (statusCode?: number) =>
		new APICallError({
			message: 'bad input: SECRET',
			url: 'https://example.test',
			requestBodyValues: { input: 'SECRET' },
			statusCode
		});

	it.each<[string, unknown, string]>([
		[
			'a LogSafeError',
			new LogSafeError('Supabase rank_documents error 403'),
			'Supabase rank_documents error 403'
		],
		['an error with a status', apiError(429), 'AI_APICallError 429'],
		['a provider error without a status', apiError(), 'AI_APICallError'],
		['any other error', new TypeError('SECRET'), 'TypeError'],
		['a thrown string', 'SECRET', 'unknown']
	])('gives the safe part of %s', (_, err, reason) => {
		expect(safeReason(err)).toBe(reason);
	});
});
