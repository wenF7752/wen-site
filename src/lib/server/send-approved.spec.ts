import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendContactEmail } from '$lib/server/email';
import type { EmailStage } from '$lib/types/email';
import { sendApproved } from './send-approved';

vi.mock('$lib/server/email', () => ({ sendContactEmail: vi.fn() }));

const send = vi.mocked(sendContactEmail);

const APPROVED = {
	name: 'Ada Park',
	email: 'ada@example.com',
	company: 'Example Co',
	intent: 'AI Engineer',
	body: 'Hi Wen, could we talk about this role next week?'
};
const CHECKS_PASSED = [
	'validate-contact running',
	'validate-contact done',
	'draft-snapshot running',
	'draft-snapshot done',
	'safety-check running',
	'safety-check done'
];

async function run(input: unknown, ip: string) {
	const stages: string[] = [];
	const report = ({ name, status }: EmailStage) => stages.push(`${name} ${status}`);
	return { result: await sendApproved(input, ip, report), stages };
}

beforeEach(() => {
	send.mockReset().mockResolvedValue({ ok: true, id: 'email-id' });
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('sendApproved', () => {
	it('sends the trimmed body once and reports the stages in order', async () => {
		const { result, stages } = await run({ ...APPROVED, body: `  ${APPROVED.body}\n` }, '10.0.2.1');

		expect(result).toEqual({ ok: true });
		expect(send).toHaveBeenCalledExactlyOnceWith(APPROVED);
		expect(stages).toEqual([
			...CHECKS_PASSED,
			'resend-call running',
			'resend-call done',
			'delivered running',
			'delivered done'
		]);
	});

	it.each([
		['a body of 19 characters', { ...APPROVED, body: `   ${'a'.repeat(19)}   ` }, 'draft-snapshot'],
		['a body with no letter', { ...APPROVED, body: '1234567890 !?!? 1234567890' }, 'safety-check'],
		['a bad address', { ...APPROVED, email: 'ada.example.com' }, 'validate-contact'],
		['no input', null, 'validate-contact']
	])('stops %s at its stage and leaves the limit unused', async (label, input, stage) => {
		const ip = `invalid ${label}`;

		const { result, stages } = await run(input, ip);

		expect(result).toEqual({ ok: false, reason: 'invalid', message: expect.any(String) });
		expect(stages).toEqual([
			...CHECKS_PASSED.slice(0, CHECKS_PASSED.indexOf(`${stage} running`) + 1),
			`${stage} failed`
		]);
		expect(send).not.toHaveBeenCalled();
		for (let i = 0; i < 3; i++) expect((await run(APPROVED, ip)).result.ok).toBe(true);
	});

	it('refuses the fourth send of an address in an hour', async () => {
		for (let i = 0; i < 3; i++) await run(APPROVED, '10.0.2.2');

		const { result, stages } = await run(APPROVED, '10.0.2.2');

		expect(result).toEqual({ ok: false, reason: 'rate-limit', message: expect.any(String) });
		expect(stages).toEqual([...CHECKS_PASSED, 'resend-call running', 'resend-call failed']);
		expect(send).toHaveBeenCalledTimes(3);
	});

	it('answers a failure of the mail service with a fixed sentence and logs only the error name', async () => {
		const error = { name: 'validation_error', message: 'PROVIDER-DETAIL-4417' };
		send.mockResolvedValue({ ok: false, error });
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});

		const { result, stages } = await run(APPROVED, '10.0.2.3');

		expect(result).toEqual({ ok: false, reason: 'service', message: expect.any(String) });
		expect(JSON.stringify(result)).not.toContain(error.message);
		expect(stages.at(-1)).toBe('resend-call failed');
		// The service's message can quote what the visitor typed.
		expect(log.mock.calls).toEqual([[expect.any(String), error.name]]);
	});

	it('says that an earlier version was accepted when the service refuses the reused key', async () => {
		const error = { name: 'invalid_idempotent_request', message: 'PROVIDER-DETAIL-4417' };
		send.mockResolvedValue({ ok: false, error });

		const { result, stages } = await run(APPROVED, '10.0.2.6');

		expect(result).toEqual({
			ok: true,
			message: 'An earlier version of this message was already accepted.'
		});
		expect(stages.at(-1)).toBe('delivered done');
	});

	it('does not throw when the mail call throws', async () => {
		send.mockRejectedValue(new TypeError('PROVIDER-DETAIL-4417'));
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});

		const { result } = await run(APPROVED, '10.0.2.4');

		expect(result).toEqual({ ok: false, reason: 'service', message: expect.any(String) });
		expect(log.mock.calls).toEqual([[expect.any(String), 'TypeError']]);
	});

	it('sends although nobody can take the stages', async () => {
		const closed = () => {
			throw new TypeError('Controller is already closed');
		};

		expect(await sendApproved(APPROVED, '10.0.2.5', closed)).toEqual({ ok: true });
		expect(send).toHaveBeenCalledOnce();
	});
});
