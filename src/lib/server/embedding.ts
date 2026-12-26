// The one embedding call of the server. The ingest script runs outside SvelteKit and has its own.

import { createOpenAI } from '@ai-sdk/openai';
import { embedMany } from 'ai';
import { env } from '$env/dynamic/private';
import { LogSafeError, safeReason } from './log-safe';

// The ingest script stores vectors of this model, so questions and documents must use it too.
const EMBEDDING_MODEL_ID = 'text-embedding-3-small';

// One vector per text, in the order of the texts. Throws a LogSafeError.
export async function embedTexts(texts: string[], signal: AbortSignal): Promise<Float32Array[]> {
	const apiKey = env.OPENAI_API_KEY;
	if (!apiKey) throw new LogSafeError('Missing OPENAI_API_KEY');

	try {
		const { embeddings } = await embedMany({
			model: createOpenAI({ apiKey }).embedding(EMBEDDING_MODEL_ID),
			values: texts,
			maxRetries: 0,
			abortSignal: signal
		});
		return embeddings.map((embedding) => Float32Array.from(embedding));
	} catch (err) {
		// The provider error holds the request and response bodies, so only its safe part goes on.
		throw new LogSafeError(`Embedding error: ${safeReason(err)}`);
	}
}
