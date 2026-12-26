import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSubject, sendContactEmail } from '$lib/server/email';
import { BODY_MAX_CHARS, CONTACT_LIMITS, type SendEvent } from '$lib/types/email';
import { config as chatConfig } from './+server';
import { config as draftConfig, POST as draftRoute } from './draft/+server';
import { config as sendConfig, POST as sendRoute } from './send/+server';

const env = vi.hoisted(() => ({ OPENAI_API_KEY: '' }));
vi.mock('$env/dynamic/private', () => ({ env }));
vi.mock('$lib/server/email', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/email')>()),
	sendContactEmail: vi.fn()
}));

const send = vi.mocked(sendContactEmail);
const fetchStub = vi.fn<typeof fetch>();

const CONTACT = {
	name: 'SECRET-NAME Dana',
	email: 'secret-address@example.com',
	company: 'SECRET-COMPANY',
	intent: 'SECRET-INTENT pilot'
};
const APPROVED = { ...CONTACT, body: 'SECRET-BODY: could we talk next week?' };

const modelAnswer = (text: string) =>
	Response.json({
		id: 'resp_1',
		created_at: 0,
		model: 'gpt-6-luna',
		output: [
			{
				type: 'message',
				role: 'assistant',
				id: 'msg_1',
				content: [{ type: 'output_text', text, annotations: [] }]
			}
		],
		usage: { input_tokens: 1, output_tokens: 1 }
	});

let visitors = 0;

function post(
	route: typeof draftRoute | typeof sendRoute,
	body: unknown,
	ip = `10.3.0.${visitors++}`
) {
	const request = new Request('http://localhost/api/chat', {
		method: 'POST',
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
	const event = { request, getClientAddress: () => ip };
	// The two routes differ in their route id only, which no handler reads.
	return route(event as never) as Promise<Response>;
}

const draft = (body: unknown, ip?: string) => post(draftRoute, body, ip);
const approve = (body: unknown, ip?: string) => post(sendRoute, body, ip);

async function lines(response: Response): Promise<SendEvent[]> {
	expect(response.status).toBe(200);
	expect(response.headers.get('content-type')).toBe('application/x-ndjson');
	const text = await response.text();
	expect(text.endsWith('\n')).toBe(true);
	return text
		.trimEnd()
		.split('\n')
		.map((line) => JSON.parse(line));
}

const logged = () =>
	JSON.stringify(
		[console.log, console.warn, console.error].map((method) => vi.mocked(method).mock.calls)
	);

beforeEach(() => {
	env.OPENAI_API_KEY = 'test-key';
	send.mockReset().mockResolvedValue({ ok: true, id: 'email-id' });
	fetchStub.mockImplementation(async () => modelAnswer('Hi Wen, can we talk?'));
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

it('gives both routes the config of the chat route', () => {
	expect(draftConfig).toEqual(chatConfig);
	expect(sendConfig).toEqual(chatConfig);
});

describe('POST /api/chat/draft', () => {
	it('drafts an email for a reason of the longest length', async () => {
		const intent = 'a'.repeat(CONTACT_LIMITS.intent);

		const response = await draft({ ...CONTACT, intent });

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			subject: buildSubject(CONTACT.name, intent),
			body: 'Hi Wen, can we talk?'
		});
		expect(send).not.toHaveBeenCalled();
	});

	it.each([
		['a body that is not JSON', 'SECRET not json'],
		['a missing field', { ...CONTACT, company: undefined }],
		['a bad address', { ...CONTACT, email: 'ada.example.com' }],
		['a reason that is too long', { ...CONTACT, intent: 'a'.repeat(CONTACT_LIMITS.intent + 1) }]
	])('answers 400 to %s without a model request', async (_, body) => {
		const response = await draft(body);

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: expect.any(String) });
		expect(fetchStub).not.toHaveBeenCalled();
	});

	it('answers 503 to a provider failure and logs no field of the visitor', async () => {
		fetchStub.mockImplementation(async () =>
			Response.json(
				{ error: { message: `PROVIDER-DETAIL ${CONTACT.intent}`, type: 'x' } },
				{ status: 500 }
			)
		);

		const response = await draft(CONTACT);
		const text = await response.text();

		expect(response.status).toBe(503);
		expect(JSON.parse(text)).toEqual({ error: expect.any(String) });
		expect(text).not.toMatch(/SECRET|PROVIDER-DETAIL/);
		expect(console.error).toHaveBeenCalledOnce();
		expect(logged()).not.toMatch(/SECRET|secret-address|PROVIDER-DETAIL/i);
	});

	it('answers 503 without a key', async () => {
		env.OPENAI_API_KEY = '';

		const response = await draft(CONTACT);

		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ error: expect.any(String) });
		expect(fetchStub).not.toHaveBeenCalled();
	});

	it('answers 429 to the eleventh request in a minute', async () => {
		for (let i = 0; i < 10; i++) expect((await draft(CONTACT, '10.4.0.1')).status).toBe(200);

		const eleventh = await draft(CONTACT, '10.4.0.1');

		expect(eleventh.status).toBe(429);
		expect(await eleventh.json()).toEqual({ error: expect.any(String) });
		expect(fetchStub).toHaveBeenCalledTimes(10);
	});
});

describe('POST /api/chat/send', () => {
	it('sends a body of the longest length unchanged and reports each stage', async () => {
		const body = 'Hi Wen,\r\n\n"Ünïcode" 漢字 🚀 '.padEnd(BODY_MAX_CHARS, 'a');

		const all = await lines(await approve({ ...APPROVED, body }));

		expect(
			all.map((e) => (e.type === 'stage' ? `${e.stage.name} ${e.stage.status}` : e.type))
		).toEqual([
			'validate-contact running',
			'validate-contact done',
			'draft-snapshot running',
			'draft-snapshot done',
			'safety-check running',
			'safety-check done',
			'resend-call running',
			'resend-call done',
			'delivered running',
			'delivered done',
			'result'
		]);
		expect(all.at(-1)).toEqual({ type: 'result', result: { ok: true } });
		expect(send).toHaveBeenCalledOnce();
		expect(Buffer.from(send.mock.calls[0][0].body)).toEqual(Buffer.from(body));
	});

	it.each([
		['a body that is not JSON', 'SECRET not json'],
		['a short body', { ...APPROVED, body: 'SECRET' }]
	])('closes %s with a refused result and no send', async (_, body) => {
		const all = await lines(await approve(body));

		expect(all.at(-1)).toEqual({
			type: 'result',
			result: { ok: false, reason: 'invalid', message: expect.any(String) }
		});
		expect(send).not.toHaveBeenCalled();
		expect(logged()).not.toContain('SECRET');
	});

	it('closes a failure of the mail service with its reason and logs no field', async () => {
		send.mockResolvedValue({
			ok: false,
			error: { name: 'validation_error', message: `PROVIDER-DETAIL ${APPROVED.email}` }
		});

		const all = await lines(await approve(APPROVED));

		expect(all.at(-1)).toEqual({
			type: 'result',
			result: { ok: false, reason: 'service', message: expect.any(String) }
		});
		expect(JSON.stringify(all)).not.toMatch(/SECRET|secret-address|PROVIDER-DETAIL/i);
		expect(logged()).not.toMatch(/SECRET|secret-address|PROVIDER-DETAIL/i);
	});

	it('answers 429 to the eleventh request in a minute and sends nothing', async () => {
		for (let i = 0; i < 10; i++) await lines(await approve({}, '10.4.0.2'));

		const eleventh = await approve(APPROVED, '10.4.0.2');

		expect(eleventh.status).toBe(429);
		expect(await eleventh.json()).toEqual({ error: expect.any(String) });
		expect(send).not.toHaveBeenCalled();
	});
});
