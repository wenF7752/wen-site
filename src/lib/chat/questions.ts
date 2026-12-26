// The questions that the site itself suggests. The chat answers each from a recorded vector, so
// record them again after an edit: `node evals/gate/run.mjs ../star-map/record-questions`.

import type { ContentCategory } from '$lib/types/chat';

export const WELCOME_QUESTIONS: readonly string[] = [
	'What AI skills does Wen have?',
	'How does Wen use AI in development?',
	'Tell me about the RAG chatbot.'
];

const FOLLOW_UPS: Record<ContentCategory, string[]> = {
	workflow: [
		'How does Wen use AI in his development workflow?',
		'What does the Architect-Build-Validate-Ship pipeline look like?'
	],
	skills: [
		'What AI engineering skills does Wen have?',
		'What is context engineering and harness engineering?'
	],
	projects: [
		'Tell me about the RAG chatbot on this site.',
		"What projects showcase Wen's AI skills?"
	],
	background: ["What is Wen's technical stack?", 'What kind of engineer is Wen?'],
	philosophy: ["What is Wen's development philosophy?", 'How does Wen evaluate AI-generated code?'],
	experience: ["What is Wen's current role?", 'What has Wen built recently?']
};

// In the order of the vectors in question-vectors.bin.
export const RECORDED_QUESTIONS: readonly string[] = [
	...WELCOME_QUESTIONS,
	...Object.values(FOLLOW_UPS).flat()
];

// Questions about the categories that the answer did not draw on, shuffled.
export function followUps(answered: ContentCategory[], count: number): string[] {
	const pool = Object.entries(FOLLOW_UPS).flatMap(([category, questions]) =>
		answered.includes(category as ContentCategory) ? [] : questions
	);
	for (let i = pool.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[pool[i], pool[j]] = [pool[j], pool[i]];
	}
	return pool.slice(0, count);
}
