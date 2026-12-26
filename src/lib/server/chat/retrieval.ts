// Finds the passages of the knowledge base for a question of the chat. The search runs in memory
// over the recorded vectors, so only a typed question needs a request.

import { portfolioContent } from '$lib/data/portfolio-content';
import questionVectorsUrl from '$lib/data/question-vectors.bin?url&inline';
import recording from '$lib/data/question-vectors.json';
import passageVectorsUrl from '$lib/data/star-map-wen.bin?url&inline';
import { closestStars, splitVectors } from '$lib/map/ranks';
import { embedTexts } from '$lib/server/embedding';
import type { ConfidenceLevel, ContentCategory } from '$lib/types/chat';

const PASSAGE_COUNT = 5;
// A passage has to be more similar than this to count as found.
const FOUND_ABOVE = 0.1;
const MEDIUM_FROM = 0.25;
const HIGH_FROM = 0.45;

export interface Retrieval {
	confidence: ConfidenceLevel; // 'low' below 0.25, 'high' from 0.45
	categories: ContentCategory[]; // of the passages found, best first
	context: string;
}

// The vectors are inlined as data URLs, so the server bundle holds them and reads no file. The copy
// into a new Uint8Array aligns the bytes for a Float32Array.
const vectorsOf = (dataUrl: string) =>
	splitVectors(
		new Uint8Array(Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')).buffer
	);

// In the order of portfolioContent.
const passageVectors = vectorsOf(passageVectorsUrl);
const questionVectors = vectorsOf(questionVectorsUrl);
const recorded = new Map(recording.questions.map((question, i) => [question, questionVectors[i]]));

// The best five passages for a question. Throws a LogSafeError when a typed question cannot be
// embedded.
export async function retrieve(question: string, signal: AbortSignal): Promise<Retrieval> {
	const vector = recorded.get(question) ?? (await embedTexts([question], signal))[0];
	const found = closestStars(vector, passageVectors, PASSAGE_COUNT).filter(
		({ similarity }) => similarity > FOUND_ABOVE
	);
	const passages = found.map(({ star }) => portfolioContent[star]);
	const best = found[0]?.similarity ?? 0;

	return {
		confidence: best >= HIGH_FROM ? 'high' : best >= MEDIUM_FROM ? 'medium' : 'low',
		categories: [...new Set(passages.map(({ metadata }) => metadata.category))],
		context:
			passages.map(({ text }) => text).join('\n\n---\n\n') ||
			'No relevant context found in the portfolio.'
	};
}
