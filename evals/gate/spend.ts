// The money record of the gate commands. Each charge is one line of the file, so another command
// sees what was spent. It does not see the running calls of that command. The embedding calls of
// a search are not charged.

import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { costMicros } from '$lib/server/match/budget';

export const CAP_MICROS = 3_000_000;

export const versionCostMicros = {
	live: costMicros,
	// gpt-6-luna: $0.10 input and $0.50 output per 1M tokens. A part of a micro counts as one.
	candidate({ inputTokens, outputTokens }: Parameters<typeof costMicros>[0]): number | null {
		if (inputTokens === undefined || outputTokens === undefined) return null;
		return Math.ceil((inputTokens + 5 * outputTokens) / 10);
	}
};

export class SpendCapError extends Error {
	override name = 'SpendCapError';
}

export interface Ledger {
	total(): number;
	// Holds `worstMicros` until `charge` is called. Throws SpendCapError when total + held passes the cap.
	reserve(what: string, worstMicros: number): { charge(micros: number): void };
}

function readTotal(file: string): number {
	if (!existsSync(file)) return 0;
	let total = 0;
	for (const line of readFileSync(file, 'utf8').split('\n')) {
		if (!line) continue;
		const { micros } = JSON.parse(line) as { micros?: unknown };
		// A total that misses a charge would widen the cap, so a bad line stops the command.
		if (typeof micros !== 'number') throw new Error(`A line without an amount in ${file}`);
		total += micros;
	}
	return total;
}

export function openLedger(file: string): Ledger {
	let held = 0;
	// A bad file stops the command before its first call.
	readTotal(file);

	return {
		total: () => readTotal(file),
		reserve(what, worstMicros) {
			const spent = readTotal(file);
			if (spent + held + worstMicros > CAP_MICROS) {
				throw new SpendCapError(
					`${what} does not fit: ${spent} spent, ${held} held, ${worstMicros} asked, cap ${CAP_MICROS}`
				);
			}
			held += worstMicros;
			return {
				charge(micros) {
					const line = { at: new Date().toISOString(), what, micros };
					appendFileSync(file, `${JSON.stringify(line)}\n`);
					held -= worstMicros;
				}
			};
		}
	};
}
