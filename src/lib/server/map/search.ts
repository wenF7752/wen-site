// The server side of the star map: star keys, embeddings, the ranked search and the daily charge.

import { createHash } from 'node:crypto';
import { createOpenAI } from '@ai-sdk/openai';
import { APICallError, embedMany } from 'ai';
import { env } from '$env/dynamic/private';
import type { RankedPassage } from '$lib/types/star-map';
import { LogSafeError } from '../match/budget';
import { getSupabaseClient } from '../supabase';

export const DAILY_CAP_MICROS = 500_000;

// The ingest script stores vectors of this model, so questions and documents must use it too.
const EMBEDDING_MODEL_ID = 'text-embedding-3-small';
// The model costs $0.02 per million tokens, which is 50 tokens per micro-dollar. A token covers
// at least one UTF-8 byte, so the byte count bounds the price from above.
const BYTES_PER_MICRO = 50;
// A stalled database must not keep a visitor waiting.
const RPC_TIMEOUT_MS = 3000;

// The part of supabase-js that the map uses. PGlite answers the same shape.
export interface MapDatabase {
	rpc(
		name: string,
		args: Record<string, unknown>
	): {
		abortSignal(signal: AbortSignal): PromiseLike<{
			data: unknown;
			error: { code?: string } | null;
			status?: number;
		}>;
	};
}

interface RankRow {
	content: string;
	keyword_rank: number | null;
	vector_rank: number;
}

// The error for a bad setting is not a LogSafeError, so a route would log only its name.
export function mapDatabase(): MapDatabase {
	try {
		return getSupabaseClient();
	} catch {
		throw new LogSafeError('Supabase settings missing or invalid');
	}
}

// Row ids change on each ingest, so a star is known by its text.
export function passageKey(text: string): string {
	return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

// One vector per text, in the order of the texts.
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
		// The provider error holds the request and response bodies, so only name and status go on.
		const name = err instanceof Error ? err.name : 'unknown';
		const status = APICallError.isInstance(err) ? ` ${err.statusCode}` : '';
		throw new LogSafeError(`Embedding error: ${name}${status}`);
	}
}

async function callDatabase(
	db: MapDatabase,
	name: string,
	args: Record<string, unknown>
): Promise<unknown> {
	const limit = AbortSignal.timeout(RPC_TIMEOUT_MS);
	const failure = (...parts: (string | number | undefined)[]) => {
		const cause = limit.aborted ? ['timeout'] : parts;
		return new LogSafeError([`Supabase ${name} error`, ...cause].filter(Boolean).join(' '));
	};

	// An error of the database can quote the question, whether the call returns or throws it, so
	// only its name, status and code go on.
	let response;
	try {
		response = await db.rpc(name, args).abortSignal(limit);
	} catch (err) {
		throw failure(err instanceof Error ? err.name : 'unknown');
	}
	const { data, error, status } = response;
	// Status 0 means that no response came back.
	if (error) throw failure(status === 0 ? 'unreachable' : status, error.code);
	return data;
}

// Every passage of the knowledge base, in merged order.
export async function rankDocuments(
	db: MapDatabase,
	question: string,
	vector: Float32Array
): Promise<RankedPassage[]> {
	const rows = (await callDatabase(db, 'rank_documents', {
		query_text: question,
		query_embedding: JSON.stringify(Array.from(vector))
	})) as RankRow[];
	// The search has no score threshold, so it finds no row only in an empty table.
	if (rows.length === 0) {
		throw new LogSafeError('Supabase rank_documents error: documents is empty');
	}
	return rows.map((row) => ({
		key: passageKey(row.content),
		keyword: row.keyword_rank,
		vector: row.vector_rank
	}));
}

// Books the price of a document before it is embedded. False means that the daily cap denies it.
export async function chargeDocument(db: MapDatabase, texts: string[]): Promise<boolean> {
	const bytes = texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0);
	const booked = await callDatabase(db, 'charge_map_spend', {
		p_amount: Math.ceil(bytes / BYTES_PER_MICRO),
		p_cap: DAILY_CAP_MICROS
	});
	return booked === true;
}
