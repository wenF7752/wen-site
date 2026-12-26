// Answers one question of the chat as a UI message stream. A greeting and a question that is close
// to nothing get a fixed text, every other one goes to the model. Neither the question nor a provider
// message reaches the log.

import { json } from '@sveltejs/kit';
import { createUIMessageStreamResponse, type UIMessageChunk } from 'ai';
import { z } from 'zod/v4';
import { env } from '$env/dynamic/private';
import { followUps } from '$lib/chat/questions';
import { streamAnswer, type AnswerEvent, type ChatTurn } from '$lib/server/chat/model';
import { retrieve, type Retrieval } from '$lib/server/chat/retrieval';
import { safeReason } from '$lib/server/log-safe';
import { checkRate } from '$lib/server/rate-limit';
import { CHAT_QUESTION_MAX_CHARS, type ChatMessageMetadata } from '$lib/types/chat';
import type { RequestHandler } from './$types';

const MAX_REQUEST_MESSAGES = 100;
const MAX_MODEL_TURNS = 10;
// Leaves the model its own time limit within the limit of the route.
const EMBED_TIMEOUT_MS = 10_000;

const GREETING_PATTERN =
	/^\s*(hi|hello|hey|howdy|greetings|good\s*(morning|afternoon|evening)|what'?s\s*up|yo|sup)\b/i;
const GREETING_TEXT =
	"Hey! I'm Wen's portfolio assistant. I can tell you about his AI workflow, technical skills, projects, and engineering philosophy. What would you like to know?";
const DECLINE_TEXT =
	"I don't have enough information to answer that confidently. I'm best at questions about Wen's AI workflow, technical skills, projects, and engineering philosophy. Try one of the suggestions below!";
const FAILED_TEXT = 'Something went wrong. Please try again.';

const requestSchema = z.object({
	messages: z
		.array(
			z.object({
				id: z.string(),
				role: z.enum(['user', 'assistant', 'system']),
				parts: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional()
			})
		)
		.min(1)
		.max(MAX_REQUEST_MESSAGES),
	emailFormOpen: z.boolean().optional()
});

type Message = z.infer<typeof requestSchema>['messages'][number];

const textOf = ({ parts = [] }: Message) =>
	parts.map((part) => (part.type === 'text' ? (part.text ?? '') : '')).join('');

// A turn without text, such as an answer that only opened the contact form, tells the model nothing,
// and the provider accepts two turns of the visitor in a row. The length limit counts the trimmed
// question, so the model gets the trimmed text.
function modelTurns(messages: Message[]): ChatTurn[] {
	return messages
		.flatMap((message) => {
			const { role } = message;
			const text = textOf(message).trim();
			return role === 'system' || !text ? [] : [{ role, text }];
		})
		.slice(-MAX_MODEL_TURNS);
}

async function* fixedAnswer(text: string): AsyncIterable<AnswerEvent> {
	yield { type: 'text', text };
	yield { type: 'end', truncated: false };
}

// The stream ends with `finish`, also when the answer fails. A reader that cancels aborts `signal`.
function answerResponse(
	metadata: ChatMessageMetadata,
	answer: (signal: AbortSignal) => AsyncIterable<AnswerEvent>
) {
	const visitor = new AbortController();
	// A cancelled stream takes no more chunks.
	let open = true;
	const stream = new ReadableStream<UIMessageChunk>({
		async start(controller) {
			const write = (chunk: UIMessageChunk) => {
				if (open) controller.enqueue(chunk);
			};
			let textId: string | undefined;
			let finalMetadata = metadata;

			write({ type: 'start', messageMetadata: metadata });
			try {
				for await (const event of answer(visitor.signal)) {
					if (event.type === 'text') {
						if (!textId) {
							textId = crypto.randomUUID();
							write({ type: 'text-start', id: textId });
						}
						write({ type: 'text-delta', id: textId, delta: event.text });
					} else if (event.type === 'contact-form') {
						const toolCallId = crypto.randomUUID();
						const toolName = 'open_contact_form';
						write({ type: 'tool-input-available', toolCallId, toolName, input: event.fields });
						write({ type: 'tool-output-available', toolCallId, output: event.fields });
					} else if (event.truncated) {
						finalMetadata = { ...metadata, truncated: true };
					}
				}
			} catch (err) {
				// After a cancel the failure is the abort itself.
				if (open) console.error('[chat] answer failed:', safeReason(err));
				finalMetadata = { ...metadata, error: { message: FAILED_TEXT } };
			}
			if (textId) write({ type: 'text-end', id: textId });
			write({ type: 'finish', messageMetadata: finalMetadata });
			if (open) controller.close();
		},
		cancel() {
			open = false;
			visitor.abort();
		}
	});

	return createUIMessageStreamResponse({ stream });
}

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	if (!checkRate('chat', getClientAddress(), 10, 60_000)) {
		return json({ error: 'Too many requests. Please try again in a minute.' }, { status: 429 });
	}
	if (!env.OPENAI_API_KEY) {
		console.error('[chat] OPENAI_API_KEY is not set');
		return json({ error: 'Chat service is not configured.' }, { status: 503 });
	}

	const parsed = requestSchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) {
		return json({ error: 'Invalid request body.' }, { status: 400 });
	}

	const { messages, emailFormOpen } = parsed.data;
	const asked = messages.findLast(({ role }) => role === 'user');
	const question = asked ? textOf(asked).trim() : '';
	if (!question) {
		return json({ error: 'No user message found.' }, { status: 400 });
	}
	if (question.length > CHAT_QUESTION_MAX_CHARS) {
		return json(
			{ error: `Message too long. Please keep it under ${CHAT_QUESTION_MAX_CHARS} characters.` },
			{ status: 400 }
		);
	}

	if (GREETING_PATTERN.test(question)) {
		const metadata: ChatMessageMetadata = {
			confidence: 'high',
			sources: [],
			suggestedFollowUps: followUps([], 3)
		};
		return answerResponse(metadata, () => fixedAnswer(GREETING_TEXT));
	}

	let retrieval: Retrieval;
	try {
		retrieval = await retrieve(question, AbortSignal.timeout(EMBED_TIMEOUT_MS));
	} catch (err) {
		console.error('[chat] retrieval failed:', safeReason(err));
		return json({ error: FAILED_TEXT }, { status: 500 });
	}
	const { confidence, categories, context } = retrieval;
	const metadata: ChatMessageMetadata = { confidence, sources: categories };

	// With the form open, a turn such as "my email is x@y.com" is close to nothing and still counts.
	if (confidence === 'low' && !emailFormOpen) {
		return answerResponse({ ...metadata, suggestedFollowUps: followUps(categories, 3) }, () =>
			fixedAnswer(DECLINE_TEXT)
		);
	}

	const turns = modelTurns(messages);
	return answerResponse(metadata, (signal) => streamAnswer({ turns, context, signal }));
};

export const config = {
	runtime: 'nodejs22.x',
	maxDuration: 60
};
