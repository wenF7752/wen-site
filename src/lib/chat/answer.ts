// Turns the UI message stream of /api/chat into what a conversation needs. It runs in the browser.

import { readLines } from '$lib/stream/lines';
import type { ChatMessageMetadata } from '$lib/types/chat';
import type { EmailContact } from '$lib/types/email';

export type AnswerPart =
	| { type: 'metadata'; metadata: ChatMessageMetadata }
	| { type: 'text'; text: string }
	| { type: 'contact-form'; fields: Partial<EmailContact> }
	| { type: 'finish'; metadata: ChatMessageMetadata | null };

// The events of the stream that are read here. Every other one is skipped.
type WireEvent =
	| { type: 'start'; messageMetadata?: ChatMessageMetadata }
	| { type: 'text-delta'; delta: string }
	| { type: 'tool-output-available'; output: Partial<EmailContact> }
	| { type: 'finish'; messageMetadata?: ChatMessageMetadata };

// Throws when the stream breaks. Ends without `finish` when the stream was cut.
export async function* readAnswer(response: Response): AsyncIterable<AnswerPart> {
	for await (const line of readLines(response)) {
		const data = line.replace(/^data: /, '');
		if (data === '[DONE]') continue;
		const event = JSON.parse(data) as WireEvent;
		switch (event.type) {
			case 'start':
				if (event.messageMetadata) yield { type: 'metadata', metadata: event.messageMetadata };
				break;
			case 'text-delta':
				yield { type: 'text', text: event.delta };
				break;
			// The contact form is the only tool, and this event says that its fields are complete.
			case 'tool-output-available':
				yield { type: 'contact-form', fields: event.output };
				break;
			case 'finish':
				yield { type: 'finish', metadata: event.messageMetadata ?? null };
		}
	}
}
