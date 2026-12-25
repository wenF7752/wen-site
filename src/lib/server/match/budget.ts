// Prices, limits and the daily spend cap of the match agent.

import { JD_MAX_CHARS } from '$lib/types/match';
import { getSupabaseClient } from '../supabase';

export const RUN_LIMITS = {
	extractOutputTokens: 2500,
	judgeOutputTokens: 1000,
	judgeSteps: 2,
	queriesPerRequirement: 2,
	chunksPerSearch: 4,
	// Counted in UTF-8 bytes, see retrieval.ts.
	maxChunkChars: 1200
} as const;

export const RESERVE_MICROS = 700_000;
export const DAILY_CAP_MICROS = 2_000_000;

// A stalled database must not keep a run from its closing event.
const RPC_TIMEOUT_MS = 3000;

const INPUT_MICROS_PER_TOKEN = 2;
const OUTPUT_MICROS_PER_TOKEN = 10;

// Every token covers at least one UTF-8 byte, so a byte count bounds the token count.
// The visitor may write in any language, and one string character is at most 3 bytes.
const MAX_BYTES_PER_CHAR = 3;
// The bytes a call may send besides the job description and the chunks: instructions,
// tool schemas, requirement label and queries.
const PROMPT_BYTES = 2000;

// An error whose message is built from safe parts only, so the log may print it.
export class LogSafeError extends Error {
	override name = 'LogSafeError';
}

export interface Reservation {
	day: string;
	amountMicros: number;
}

const price = (inputTokens: number, outputTokens: number) =>
	inputTokens * INPUT_MICROS_PER_TOKEN + outputTokens * OUTPUT_MICROS_PER_TOKEN;

export function costMicros(usage: {
	inputTokens: number | undefined;
	outputTokens: number | undefined;
}): number | null {
	const { inputTokens, outputTokens } = usage;
	if (inputTokens === undefined || outputTokens === undefined) return null;
	return price(inputTokens, outputTokens);
}

export function extractWorstCaseMicros(): number {
	return price(PROMPT_BYTES + JD_MAX_CHARS * MAX_BYTES_PER_CHAR, RUN_LIMITS.extractOutputTokens);
}

export function judgeWorstCaseMicros(): number {
	const { judgeSteps, judgeOutputTokens, chunksPerSearch, maxChunkChars } = RUN_LIMITS;
	let inputTokens = 0;
	// Step n sends the prompt again, with the chunks of n searches and the n - 1 answers before it.
	for (let step = 1; step <= judgeSteps; step++) {
		inputTokens +=
			PROMPT_BYTES + step * chunksPerSearch * maxChunkChars + (step - 1) * judgeOutputTokens;
	}
	return price(inputTokens, judgeSteps * judgeOutputTokens);
}

// Null means that the daily cap denies the run.
export async function reserveRun(): Promise<Reservation | null> {
	const { data, error } = await getSupabaseClient()
		.rpc('reserve_match_spend', {
			p_amount: RESERVE_MICROS,
			p_cap: DAILY_CAP_MICROS
		})
		.abortSignal(AbortSignal.timeout(RPC_TIMEOUT_MS));
	if (error) throw new Error(`Supabase reserve error: ${error.message}`);
	return data === null ? null : { day: data, amountMicros: RESERVE_MICROS };
}

export async function settleRun(reservation: Reservation, actualMicros: number): Promise<void> {
	const { error } = await getSupabaseClient()
		.rpc('settle_match_spend', {
			p_day: reservation.day,
			p_reserved: reservation.amountMicros,
			p_actual: actualMicros
		})
		.abortSignal(AbortSignal.timeout(RPC_TIMEOUT_MS));
	if (error) throw new Error(`Supabase settle error: ${error.message}`);
}
