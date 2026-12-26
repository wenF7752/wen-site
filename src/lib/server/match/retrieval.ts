import type { ContentChunk } from '$lib/data/portfolio-content';
import { CATEGORY_LABELS } from '$lib/types/chat';
import { embedTexts } from '../embedding';
import { LogSafeError } from '../log-safe';
import { getSupabaseClient } from '../supabase';
import { RUN_LIMITS } from './budget';
import type { EvidenceChunk } from './evidence';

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

// One result list per query, in query order.
export async function searchEvidence(
	queries: string[],
	signal: AbortSignal
): Promise<EvidenceChunk[][]> {
	const embeddings = await embedTexts(queries, signal);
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
						query_embedding: JSON.stringify(Array.from(embedding)),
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
