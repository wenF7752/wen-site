// `baseline` runs the `/match` cases against the running dev server, one at a time, and charges
// each what the visitor counter grew by. It writes the output of the cases to baseline.txt.

import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { DAILY_CAP_MICROS, RESERVE_MICROS } from '$lib/server/match/budget';
import { getSupabaseClient } from '$lib/server/supabase';
import type { LabelledCase } from './freeze';
import { openLedger, type Ledger } from './spend';

// A run is denied when the counter leaves no room for its reservation.
const START_LIMIT_MICROS = DAILY_CAP_MICROS - RESERVE_MICROS;

interface Counter {
	spent: number;
	reserved: number;
}

const utcDay = () => new Date().toISOString().slice(0, 10);

export async function baseline({
	cases,
	readCounter,
	runCase,
	ledger,
	out
}: {
	cases: string[];
	readCounter: () => Promise<Counter>;
	runCase: (name: string) => Promise<string>; // output of match_eval.py for one case
	ledger: Ledger;
	out: string;
}): Promise<void> {
	for (const name of cases) {
		const day = utcDay();
		const before = await readCounter();
		if (before.spent + before.reserved > START_LIMIT_MICROS) {
			const next = new Date();
			next.setUTCHours(24, 0, 0, 0);
			throw new Error(
				`${name}: the visitor counter holds ${before.spent + before.reserved} micros, above the start limit of ${START_LIMIT_MICROS}. Wait until ${next.toISOString()}.`
			);
		}

		const hold = ledger.reserve(`baseline ${name}`, RESERVE_MICROS);
		// Stays the worst case when the counter cannot tell the cost.
		let micros = RESERVE_MICROS;
		try {
			appendFileSync(out, await runCase(name));
		} finally {
			try {
				const after = await readCounter();
				// The counter has one row per day. A reservation that did not settle counts as
				// spent, and one that someone else settled does not lower the difference.
				if (utcDay() === day) {
					micros = after.spent - before.spent + Math.max(0, after.reserved - before.reserved);
				}
			} finally {
				hold.charge(micros);
			}
		}
	}
}

async function readCounter(): Promise<Counter> {
	const { data, error } = await getSupabaseClient()
		.from('match_usage')
		.select('spent_micros, reserved_micros')
		.eq('day', utcDay())
		.maybeSingle();
	if (error) throw new Error(`Supabase counter error: ${error.message}`);
	// A day without a run has no row.
	return { spent: data?.spent_micros ?? 0, reserved: data?.reserved_micros ?? 0 };
}

// A FAIL verdict exits 1 too, and is a result of the baseline. A crash prints no verdict.
export function failOutput(error: unknown): string {
	const { code, stdout } = error as { code?: unknown; stdout?: string };
	if (code === 1 && stdout?.endsWith('FAIL\n')) return stdout;
	throw error;
}

async function runCase(name: string): Promise<string> {
	const script = join(import.meta.dirname, '../match_eval.py');
	try {
		return (await promisify(execFile)('python3', [script, name])).stdout;
	} catch (error) {
		return failOutput(error);
	}
}

export async function main(args: string[]): Promise<void> {
	// Everything here is checked before the first paid run.
	if (args.length > 0) throw new Error(`baseline takes no arguments, got: ${args.join(' ')}`);
	const out = join(import.meta.dirname, '../baseline.txt');
	if (existsSync(out)) throw new Error(`${out} exists. Delete it to run the baseline again.`);
	const cases: LabelledCase[] = JSON.parse(
		readFileSync(join(import.meta.dirname, '../cases.json'), 'utf8')
	);

	await baseline({
		cases: cases.map(({ name }) => name),
		readCounter,
		runCase,
		ledger: openLedger(join(import.meta.dirname, 'spend.ndjson')),
		out
	});
}
