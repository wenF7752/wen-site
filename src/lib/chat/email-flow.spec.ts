import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmailContact, SendEvent } from '../types/email';
import { EmailFlow } from './email-flow.svelte';

const DRAFT_FAILED = 'No draft could be written. You can write the message yourself.';
const BODY_INVALID = 'Write a message of at least 20 characters, in English.';
const NOT_CONFIRMED = 'The send could not be confirmed. Please try again.';

const contact: EmailContact = {
	name: 'Ann',
	email: 'ann@example.com',
	company: 'Acme',
	intent: 'A role'
};
const draft = { subject: 'Hello from Ann', body: 'Hi Wen, this is a drafted message.' };

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const line = (event: SendEvent) => `${JSON.stringify(event)}\n`;
const delivered = () =>
	new Response(
		line({ type: 'stage', stage: { name: 'resend-call', status: 'running' } }) +
			line({ type: 'stage', stage: { name: 'resend-call', status: 'done' } }) +
			line({ type: 'result', result: { ok: true } })
	);

// A response that the test hands out when it wants to.
function held() {
	let release!: (response: Response) => void;
	const response = new Promise<Response>((resolve) => (release = resolve));
	return { route: () => response, release };
}

type Route = () => Response | Promise<Response>;
let routes: { draft: Route; send: Route };
let requests: { url: string; body: unknown; signal: AbortSignal }[];

beforeEach(() => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	requests = [];
	routes = { draft: () => answer(draft), send: delivered };
	vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
		requests.push({ url, body: JSON.parse(init.body as string), signal: init.signal! });
		return url === '/api/chat/draft' ? routes.draft() : routes.send();
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

async function reviewing(): Promise<EmailFlow> {
	const flow = new EmailFlow();
	flow.open(contact);
	await flow.submit();
	return flow;
}

describe('EmailFlow', () => {
	it('goes from the form over draft and review to sent', async () => {
		const pendingDraft = held();
		const pendingSend = held();
		routes = { draft: pendingDraft.route, send: pendingSend.route };
		const flow = new EmailFlow();
		expect([flow.step, flow.isOpen]).toEqual(['closed', false]);
		flow.open();
		expect([flow.step, flow.isOpen]).toEqual(['form', true]);
		flow.contact = { ...contact, name: '  Ann  ' };

		const submitted = flow.submit();
		expect([flow.step, flow.isOpen]).toEqual(['drafting', true]);
		pendingDraft.release(answer(draft));
		await submitted;
		expect([flow.step, flow.isOpen]).toEqual(['review', true]);
		expect([flow.subject, flow.body, flow.notice]).toEqual([draft.subject, draft.body, '']);

		flow.body = '  Hi Wen, I changed this message.\n';
		const sent = flow.send();
		expect([flow.step, flow.isOpen]).toEqual(['sending', true]);
		pendingSend.release(delivered());
		await sent;
		expect([flow.step, flow.isOpen]).toEqual(['sent', false]);
		expect(flow.stages).toEqual([{ name: 'resend-call', status: 'done' }]);

		expect(flow.body).toBe('Hi Wen, I changed this message.');
		expect(requests.map(({ url, body }) => ({ url, body }))).toEqual([
			{ url: '/api/chat/draft', body: contact },
			{ url: '/api/chat/send', body: { ...contact, body: flow.body } }
		]);
	});

	it('makes no second request for a second submit or send', async () => {
		const flow = new EmailFlow();
		flow.open(contact);
		await Promise.all([flow.submit(), flow.submit()]);
		await Promise.all([flow.send(), flow.send()]);
		await flow.send();
		expect(requests.map(({ url }) => url)).toEqual(['/api/chat/draft', '/api/chat/send']);
	});

	it('asks for nothing while a field or the body is not valid', async () => {
		const flow = new EmailFlow();
		flow.open({ ...contact, email: 'ann@' });
		await flow.submit();
		expect([flow.step, requests.length]).toEqual(['form', 0]);

		flow.contact.email = contact.email;
		await flow.submit();
		flow.body = 'too short';
		await flow.send();
		expect([flow.step, flow.notice, requests.length]).toEqual(['review', BODY_INVALID, 1]);
	});

	it('drops the draft that arrives after a cancel', async () => {
		const pending = held();
		routes.draft = pending.route;
		const flow = new EmailFlow();
		flow.open(contact);
		const submitted = flow.submit();
		flow.cancel();
		expect(requests[0].signal.aborted).toBe(true);
		flow.open();
		pending.release(answer(draft));
		await submitted;
		expect([flow.step, flow.body, flow.subject, flow.notice]).toEqual(['form', '', '', '']);
	});

	it('does not cancel an email that is being sent', async () => {
		const pending = held();
		routes.send = pending.route;
		const flow = await reviewing();
		const sent = flow.send();
		flow.cancel();
		expect([flow.step, flow.body]).toEqual(['sending', draft.body]);
		expect(requests[1].signal.aborted).toBe(false);
		pending.release(delivered());
		await sent;
		expect(flow.step).toBe('sent');
	});

	it.each([
		['a refusal', () => answer({ error: 'No.' }, 503)],
		['an answer without a body text', () => answer({ subject: 'Only a subject' })],
		['a lost connection', () => Promise.reject(new TypeError('offline'))]
	])('opens an empty review with a notice after %s of the draft', async (_, route) => {
		routes.draft = route;
		const flow = await reviewing();
		expect([flow.step, flow.body, flow.subject]).toEqual(['review', '', '']);
		expect(flow.notice).toBe(DRAFT_FAILED);
	});

	it('keeps the message of the visitor when a later draft fails', async () => {
		const flow = await reviewing();
		flow.body = 'Words that the visitor wrote alone.';
		flow.edit();
		expect(flow.step).toBe('form');
		routes.draft = () => answer({ error: 'No.' }, 429);
		await flow.submit();
		expect([flow.step, flow.body]).toEqual(['review', 'Words that the visitor wrote alone.']);
		expect(flow.notice).toBe(DRAFT_FAILED);
	});

	it('keeps a message that the visitor changed and takes only the new subject', async () => {
		const flow = await reviewing();
		flow.body = 'Words that the visitor wrote alone.';
		routes.draft = () => answer({ subject: 'Hello from Anne', body: 'Hi Wen, a second draft.' });
		for (const name of ['Anne', 'Annie']) {
			flow.edit();
			flow.contact.name = name;
			await flow.submit();
			expect([flow.step, flow.subject, flow.body, flow.notice]).toEqual([
				'review',
				'Hello from Anne',
				'Words that the visitor wrote alone.',
				''
			]);
		}
	});

	it.each([
		['was not changed', async () => {}],
		['was only trimmed by a failed send', (flow: EmailFlow) => flow.send()],
		['was emptied', async (flow: EmailFlow) => void (flow.body = ' \n')]
	])('replaces a message that %s with the new draft', async (_, change) => {
		routes.draft = () => answer({ ...draft, body: `${draft.body}\n` });
		routes.send = () => answer({ error: 'No.' }, 503);
		const flow = await reviewing();
		await change(flow);
		flow.edit();
		routes.draft = () => answer({ subject: 'New', body: 'Hi Wen, a second draft.' });
		await flow.submit();
		expect([flow.subject, flow.body]).toEqual(['New', 'Hi Wen, a second draft.']);
	});

	it.each([
		[
			'a refused email',
			() =>
				new Response(
					line({ type: 'result', result: { ok: false, reason: 'service', message: 'Try later.' } })
				),
			'Try later.'
		],
		['a 429', () => answer({ error: 'Too many requests.' }, 429), 'Too many requests.'],
		['an error page', () => new Response('<html>', { status: 504 }), NOT_CONFIRMED],
		['a stream without a result', () => new Response(''), NOT_CONFIRMED],
		[
			'a connection that breaks',
			() =>
				new Response(
					new ReadableStream({
						pull: (controller) => controller.error(new TypeError('offline'))
					})
				),
			NOT_CONFIRMED
		]
	])('returns to the review after %s', async (_, route, notice) => {
		routes.send = route;
		const flow = await reviewing();
		await flow.send();
		expect([flow.step, flow.notice, flow.body]).toEqual(['review', notice, draft.body]);
		expect(flow.contact).toEqual(contact);

		routes.send = delivered;
		await flow.send();
		expect([flow.step, flow.notice]).toEqual(['sent', '']);
	});

	it('keeps the sentence of an accepted send for the card', async () => {
		const message = 'An earlier version of this message was already accepted.';
		const result = { ok: true as const, message };
		routes.send = () => new Response(line({ type: 'result', result }));
		const flow = await reviewing();
		await flow.send();
		expect([flow.step, flow.sentNote, flow.notice]).toEqual(['sent', message, '']);
	});

	it('fills only the empty fields when it opens with fields', () => {
		const flow = new EmailFlow();
		flow.open({ name: 'Ann' });
		flow.contact.company = 'Typed';
		flow.open({ name: 'Bob', company: 'Acme', intent: 'A role' });
		expect(flow.contact).toEqual({ name: 'Ann', email: '', company: 'Typed', intent: 'A role' });
		expect(flow.step).toBe('form');
	});

	it('starts a new email after one that was sent', async () => {
		const flow = await reviewing();
		await flow.send();
		flow.open();
		expect([flow.step, flow.body, flow.subject]).toEqual(['form', '', '']);
		expect(flow.stages).toEqual([]);
		expect(flow.contact).toEqual(contact);
	});
});
