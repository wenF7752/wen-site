import { createOpenAI } from '@ai-sdk/openai';
import { APICallError, embedMany } from 'ai';
import { env } from '$env/dynamic/private';
import type { ContentChunk } from '$lib/data/portfolio-content';
import { CATEGORY_LABELS } from '$lib/types/chat';
import { getSupabaseClient } from '../supabase';
import { LogSafeError, RUN_LIMITS } from './budget';
import type { EvidenceChunk } from './evidence';

// The ingest script stores vectors of this model, so queries must use it too.
const EMBEDDING_MODEL_ID = 'text-embedding-3-small';
// Far below the run deadline of agent.ts, so a stalled database is not blamed on the AI service.
const SEARCH_TIMEOUT_MS = 5000;

interface SearchRow {
	id: number;
	content: string;
	metadata: Partial<ContentChunk['metadata']> | null;
}

// Cuts by UTF-8 bytes, which bounds the tokens of a chunk in any language. Stream mode
// drops a character that the cut splits.
function cutText(text: string): string {
	const bytes = new TextEncoder().encode(text).subarray(0, RUN_LIMITS.maxChunkChars);
	return new TextDecoder().decode(bytes, { stream: true });
}

function toChunk({ id, content, metadata }: SearchRow): EvidenceChunk {
	const tier = metadata?.evidence;
	return {
		id,
		text: cutText(content),
		title: metadata?.title || (metadata?.category && CATEGORY_LABELS[metadata.category]) || 'Other',
		tier: tier === 'work' || tier === 'small' ? tier : 'listed'
	};
}

async function embedQueries(queries: string[], signal: AbortSignal): Promise<number[][]> {
	const apiKey = env.OPENAI_API_KEY;
	if (!apiKey) throw new LogSafeError('Missing OPENAI_API_KEY');

	try {
		const { embeddings } = await embedMany({
			model: createOpenAI({ apiKey }).embedding(EMBEDDING_MODEL_ID),
			values: queries,
			maxRetries: 0,
			abortSignal: signal
		});
		return embeddings;
	} catch (err) {
		// The provider error holds the request and response bodies, so only name and status go on.
		const name = err instanceof Error ? err.name : 'unknown';
		const status = APICallError.isInstance(err) ? ` ${err.statusCode}` : '';
		throw new LogSafeError(`Embedding error: ${name}${status}`);
	}
}

// One result list per query, in query order.
export async function searchEvidence(
	queries: string[],
	signal: AbortSignal
): Promise<EvidenceChunk[][]> {
	const embeddings = await embedQueries(queries, signal);
	const supabase = getSupabaseClient();

	const limit = new AbortController();
	const timer = setTimeout(() => limit.abort(), SEARCH_TIMEOUT_MS);
	const searchSignal = AbortSignal.any([signal, limit.signal]);

	try {
		return await Promise.all(
			embeddings.map(async (embedding, i) => {
				const { data, error, status } = await supabase
					.rpc('hybrid_search_documents', {
						query_text: queries[i],
						query_embedding: JSON.stringify(embedding),
						match_count: RUN_LIMITS.chunksPerSearch
					})
					.abortSignal(searchSignal);
				// The database message can quote the query, so only the status and code go on.
				if (error) {
					const cause = limit.signal.aborted ? ['timeout'] : [status, error.code];
					throw new LogSafeError(['Supabase retrieval error', ...cause].filter(Boolean).join(' '));
				}
				const rows = data as SearchRow[];
				// The search has no score threshold, so it finds no row only in an empty table.
				if (rows.length === 0) {
					throw new LogSafeError('Supabase retrieval error: documents is empty');
				}
				return rows.map(toChunk);
			})
		);
	} finally {
		clearTimeout(timer);
	}
}
