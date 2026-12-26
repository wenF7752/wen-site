import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';
import matchEmailSource from '$lib/components/match/MatchEmail.svelte?raw';
import { EMAIL_PATTERN, type EmailContact } from '$lib/types/email';
import { emailSendSchema } from '$lib/types/email-schemas';
import { invalidContactFields, isBodyValid, trimmed, type DraftField } from './contact';

const CONTACT: EmailContact = {
	name: 'Ann Lee',
	email: 'ann@example.com',
	company: 'Example Inc',
	intent: 'We are hiring.'
};
const BODY = 'Hello Wen, I would like to talk.';

const chars = (count: number) => 'a'.repeat(count);
// An address of exactly `count` characters.
const address = (count: number) => `${chars(count - '@example.com'.length)}@example.com`;

// What is typed, and the fields that both sides refuse.
const CASES: [string, Partial<EmailContact> & { body?: string }, DraftField[]][] = [
	['a complete email', {}, []],
	['an empty name', { name: '' }, ['name']],
	['a name of spaces, which only the caller trims', { name: '   ' }, []],
	['a name of 100', { name: chars(100) }, []],
	['a name of 101', { name: chars(101) }, ['name']],
	['an empty company', { company: '' }, ['company']],
	['a company of 100', { company: chars(100) }, []],
	['a company of 101', { company: chars(101) }, ['company']],
	['an empty reason', { intent: '' }, ['intent']],
	['a reason of 500', { intent: chars(500) }, []],
	['a reason of 501', { intent: chars(501) }, ['intent']],
	['an empty address', { email: '' }, ['email']],
	['an address of 100', { email: address(100) }, []],
	['an address of 101', { email: address(101) }, ['email']],
	['a@b', { email: 'a@b' }, ['email']],
	['two dots in a row', { email: 'a..b@c.de' }, ['email']],
	['a leading dot', { email: '.ann@example.com' }, ['email']],
	['spaces around the address', { email: ' ann@example.com ' }, ['email']],
	['a plus and two domain parts', { email: 'ann+x@example.co.uk' }, []],
	['a body of 19', { body: chars(19) }, ['body']],
	['a body of 20', { body: chars(20) }, []],
	['a body of 4000', { body: chars(4000) }, []],
	['a body of 4001', { body: chars(4001) }, ['body']],
	['a body of 19 between spaces', { body: `   ${chars(19)}   ` }, ['body']],
	['a body of 4000 between spaces', { body: `\n${chars(4000)}\n` }, []],
	['a body of spaces', { body: ' '.repeat(30) }, ['body']],
	['a body of digits', { body: '1234567890'.repeat(3) }, ['body']],
	['a body in Chinese only', { body: '你好，我们想和你聊一聊这个职位。'.repeat(2) }, ['body']],
	[
		'everything empty',
		{ name: '', email: '', company: '', intent: '', body: '' },
		['name', 'email', 'company', 'intent', 'body']
	]
];

describe('the browser checks and emailSendSchema', () => {
	it.each(CASES)('give the same verdict for %s', (_, typed, wrong) => {
		const { body = BODY, ...fields } = typed;
		const contact = { ...CONTACT, ...fields };

		const browser: DraftField[] = invalidContactFields(contact);
		if (!isBodyValid(body)) browser.push('body');
		const issues = emailSendSchema.safeParse({ ...contact, body }).error?.issues ?? [];
		const server = [...new Set(issues.map((issue) => issue.path[0]))];

		expect(browser).toEqual(wrong);
		expect(server).toEqual(wrong);
	});

	// zod escapes `-` and `.` inside its classes, which changes nothing about what matches.
	it('use the address pattern of zod', () => {
		const escaped = EMAIL_PATTERN.source
			.replace("_'+.-]", "_'+\\-\\.]")
			.replace('[A-Za-z0-9-]', '[A-Za-z0-9\\-]');
		expect(z.regexes.email.source).toBe(escaped);
		expect(EMAIL_PATTERN.flags).toBe(z.regexes.email.flags);
	});

	it('keep the schemas out of the /match form', () => {
		expect(matchEmailSource).not.toMatch(/-schemas|zod/);
	});
});

describe('trimmed', () => {
	it('trims every field and leaves the input as typed', () => {
		const typed = { name: ' Ann ', email: ' a@b.co ', company: '\tAcme\n', intent: '   ' };

		expect(trimmed(typed)).toEqual({ name: 'Ann', email: 'a@b.co', company: 'Acme', intent: '' });
		expect(typed.name).toBe(' Ann ');
	});
});
