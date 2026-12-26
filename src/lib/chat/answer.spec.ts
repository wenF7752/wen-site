import { describe, expect, it } from 'vitest';
import type { ChatMessageMetadata } from '$lib/types/chat';
import { readAnswer, type AnswerPart } from './answer';

const sse = (events: (object | string)[]) =>
	events
		.map((event) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`)
		.join('');

async function collect(body: BodyInit): Promise<AnswerPart[]> {
	const parts: AnswerPart[] = [];
	for await (const part of readAnswer(new Response(body))) parts.push(part);
	return parts;
}

// The events of /api/chat, in the order that the route writes them.
const metadata: ChatMessageMetadata = { confidence: 'high', sources: ['projects'] };
const truncated = { ...metadata, truncated: true };
const start = { type: 'start', messageMetadata: metadata };
const finish = { type: 'finish', messageMetadata: truncated };
const answered = [
	start,
	{ type: 'text-start', id: 't1' },
	{ type: 'text-delta', id: 't1', delta: 'Wen builds ' },
	{ type: 'text-delta', id: 't1', delta: 'with LLMs.' },
	{ type: 'text-end', id: 't1' },
	finish,
	'[DONE]'
];
const toolCall = (toolCallId: string, fields: object) => [
	{ type: 'tool-input-available', toolCallId, toolName: 'open_contact_form', input: fields },
	{ type: 'tool-output-available', toolCallId, output: fields }
];

const opening: AnswerPart = { type: 'metadata', metadata };

describe('readAnswer', () => {
	it('turns an answer into metadata, text and finish', async () => {
		await expect(collect(sse(answered))).resolves.toEqual([
			opening,
			{ type: 'text', text: 'Wen builds ' },
			{ type: 'text', text: 'with LLMs.' },
			{ type: 'finish', metadata: truncated }
		]);
	});

	it('gives the contact form once per tool call', async () => {
		const events = [
			start,
			...toolCall('c1', { name: 'Dana' }),
			...toolCall('c2', {}),
			finish,
			'[DONE]'
		];

		await expect(collect(sse(events))).resolves.toEqual([
			opening,
			{ type: 'contact-form', fields: { name: 'Dana' } },
			{ type: 'contact-form', fields: {} },
			{ type: 'finish', metadata: truncated }
		]);
	});

	it('skips unknown events and gives a finish without metadata as null', async () => {
		const events = [{ type: 'start' }, { type: 'data-later', data: 1 }, { type: 'finish' }];

		await expect(collect(sse(events))).resolves.toEqual([{ type: 'finish', metadata: null }]);
	});

	it('throws on a line that is no JSON', async () => {
		await expect(collect(sse([start, '{"type":']))).rejects.toThrow(SyntaxError);
	});

	it('ends without finish when the stream was cut', async () => {
		await expect(collect(sse(answered.slice(0, 3)))).resolves.toEqual([
			opening,
			{ type: 'text', text: 'Wen builds ' }
		]);
	});
});
