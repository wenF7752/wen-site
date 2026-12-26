import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendContactEmail } from '$lib/server/email';
import { checkRate } from '$lib/server/rate-limit';
import { POST } from './+server';

vi.mock('$lib/server/email', () => ({ sendContactEmail: vi.fn() }));

const send = vi.mocked(sendContactEmail);

const DRAFT = {
	name: 'Ada Park',
	email: 'ada@example.com',
	company: 'Example Co',
	intent: 'AI Engineer',
	body: 'Hi Wen, could we talk about this role next week?'
};

function post(body: unknown, ip: string) {
	const request = new Request('http://localhost/api/match/email', {
		method: 'POST',
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
	const event = { request, getClientAddress: () => ip };
	return POST(event as unknown as Parameters<typeof POST>[0]) as Promise<Response>;
}

beforeEach(() => {
	send.mockReset().mockResolvedValue({ ok: true, id: 'email-id' });
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('POST /api/match/email', () => {
	it('sends an approved draft once', async () => {
		const response = await post(DRAFT, '10.0.1.1');

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ ok: true });
		expect(send).toHaveBeenCalledExactlyOnceWith(DRAFT);
	});

	it('passes on that an earlier version was already accepted', async () => {
		const error = { name: 'invalid_idempotent_request', message: 'PROVIDER-DETAIL-4417' };
		send.mockResolvedValue({ ok: false, error });

		const response = await post(DRAFT, '10.0.1.7');

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			ok: true,
			message: 'An earlier version of this message was already accepted.'
		});
	});

	it.each([
		['a body of 19 characters', { ...DRAFT, body: `   ${'a'.repeat(19)}   ` }],
		['a body with no letter', { ...DRAFT, body: '1234567890 !?!? 1234567890' }],
		['a bad address', { ...DRAFT, email: 'ada.example.com' }],
		['a body that is not JSON', 'not json']
	])('answers 400 to %s without a send', async (_, body) => {
		const response = await post(body, '10.0.1.2');

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ ok: false, message: expect.any(String) });
		expect(send).not.toHaveBeenCalled();
	});

	it('answers 429 to the fourth send from one IP', async () => {
		for (let i = 0; i < 3; i++) {
			expect((await post(DRAFT, '10.0.1.3')).status).toBe(200);
		}

		const fourth = await post(DRAFT, '10.0.1.3');

		expect(fourth.status).toBe(429);
		expect(await fourth.json()).toEqual({ ok: false, message: expect.any(String) });
		expect(send).toHaveBeenCalledTimes(3);
	});

	it('does not call failed attempts sent emails', async () => {
		send.mockResolvedValue({ ok: false, error: { name: 'application_error', message: 'down' } });
		vi.spyOn(console, 'error').mockImplementation(() => {});
		for (let i = 0; i < 3; i++) {
			expect((await post(DRAFT, '10.0.1.6')).status).toBe(502);
		}

		const { message } = await (await post(DRAFT, '10.0.1.6')).json();

		expect(message).not.toMatch(/already sent/);
	});

	it('shares the limit with the chat email bucket', async () => {
		for (let i = 0; i < 3; i++) checkRate('email', '10.0.1.4', 3, 60_000);

		expect((await post(DRAFT, '10.0.1.4')).status).toBe(429);
		expect(send).not.toHaveBeenCalled();
	});

	it('answers 502 to a provider failure and logs only the error name', async () => {
		const error = { name: 'validation_error', message: 'PROVIDER-DETAIL-4417' };
		send.mockResolvedValue({ ok: false, error });
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});

		const response = await post(DRAFT, '10.0.1.5');
		const text = await response.text();

		expect(response.status).toBe(502);
		expect(JSON.parse(text)).toEqual({ ok: false, message: expect.any(String) });
		expect(text).not.toContain(error.message);
		expect(log.mock.calls).toEqual([[expect.any(String), error.name]]);
	});
});
