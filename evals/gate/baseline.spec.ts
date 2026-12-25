import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseline, failOutput } from './baseline';
import { CAP_MICROS, openLedger, SpendCapError } from './spend';

let dir: string;
let file: string;
let out: string;
// The visitor counter of the current day.
let counter: { spent: number; reserved: number };

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'gate-'));
	file = join(dir, 'spend.ndjson');
	out = join(dir, 'baseline.txt');
	counter = { spent: 0, reserved: 0 };
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime('2026-12-26T10:00:00Z');
});

afterEach(() => {
	vi.useRealTimers();
	rmSync(dir, { recursive: true });
});

const readCounter = async () => ({ ...counter });

/** A case run that adds `micros` to the counter, as a settled run does. */
const settling = (micros: number) =>
	vi.fn(async (name: string) => {
		counter.spent += micros;
		return `${name}: end\nPASS\n`;
	});

const run = (
	cases: string[],
	runCase: (name: string) => Promise<string>,
	options: Partial<Parameters<typeof baseline>[0]> = {}
) => baseline({ cases, readCounter, runCase, ledger: openLedger(file), out, ...options });

const charges = () =>
	readFileSync(file, 'utf8')
		.trim()
		.split('\n')
		.map((line) => JSON.parse(line))
		.map(({ what, micros }) => [what, micros]);

describe('baseline', () => {
	it('runs the cases one after the other and charges each its counter difference', async () => {
		counter.spent = 40_000;
		const costs: Record<string, number> = { a: 90_000, b: 70_000 };
		const order: string[] = [];

		await run(['a', 'b'], async (name) => {
			order.push(`start ${name}`);
			await new Promise((resolve) => setTimeout(resolve, 5));
			counter.spent += costs[name];
			order.push(`end ${name}`);
			return `${name}: end\nPASS\n`;
		});

		expect(order).toEqual(['start a', 'end a', 'start b', 'end b']);
		expect(charges()).toEqual([
			['baseline a', 90_000],
			['baseline b', 70_000]
		]);
		expect(readFileSync(out, 'utf8')).toBe('a: end\nPASS\nb: end\nPASS\n');
	});

	it('throws before the first case when the counter is above the start limit', async () => {
		counter = { spent: 600_001, reserved: 700_000 };
		const runCase = settling(1);

		await expect(run(['a'], runCase)).rejects.toThrow('2026-12-27T00:00:00.000Z');
		expect(runCase).not.toHaveBeenCalled();
		expect(existsSync(file)).toBe(false);
	});

	it('runs a case when the counter is at the start limit', async () => {
		counter.spent = 1_300_000;
		const runCase = settling(1);

		await run(['a'], runCase);
		expect(runCase).toHaveBeenCalledOnce();
	});

	it('stops at a case that the cap does not cover and keeps the output so far', async () => {
		const ledger = openLedger(file);
		ledger.reserve('earlier', 0).charge(CAP_MICROS - 800_000);
		const runCase = settling(150_000);

		await expect(run(['a', 'b'], runCase, { ledger })).rejects.toThrow(SpendCapError);
		expect(runCase).toHaveBeenCalledOnce();
		expect(readFileSync(out, 'utf8')).toBe('a: end\nPASS\n');
		expect(ledger.total()).toBe(CAP_MICROS - 650_000);
	});

	it('charges a failed case what its unsettled reservation holds', async () => {
		const failing = async () => {
			counter.reserved += 700_000;
			throw new Error('timed out');
		};

		await expect(run(['a', 'b'], failing)).rejects.toThrow('timed out');
		expect(charges()).toEqual([['baseline a', 700_000]]);
	});

	it('does not lower a charge when a reservation of someone else is settled', async () => {
		counter.reserved = 700_000;

		await run(['a'], async () => {
			counter = { spent: 150_000, reserved: 0 };
			return 'a: end\nPASS\n';
		});
		expect(charges()).toEqual([['baseline a', 150_000]]);
	});

	it('charges the worst case when the counter cannot be read after the case', async () => {
		let down = false;
		const runCase = async () => {
			down = true;
			return 'a: end\nPASS\n';
		};
		const failingRead = async () => {
			if (down) throw new Error('database down');
			return { ...counter };
		};

		await expect(run(['a'], runCase, { readCounter: failingRead })).rejects.toThrow(
			'database down'
		);
		expect(charges()).toEqual([['baseline a', 700_000]]);
		expect(readFileSync(out, 'utf8')).toBe('a: end\nPASS\n');
	});

	it('charges the worst case when the UTC day changes during the case', async () => {
		vi.setSystemTime('2026-12-26T23:59:59Z');

		await run(['a'], async () => {
			vi.setSystemTime('2026-12-27T00:00:10Z');
			return 'a: end\nPASS\n';
		});
		expect(charges()).toEqual([['baseline a', 700_000]]);
	});
});

describe('failOutput', () => {
	const exit = (code: unknown, stdout?: string) =>
		Object.assign(new Error('exit'), { code, stdout });

	it('takes the output of a run that ended with a FAIL verdict', () => {
		expect(failOutput(exit(1, 'a: end\nFAIL\n'))).toBe('a: end\nFAIL\n');
	});

	it.each([
		['a crash with no verdict', exit(1, 'a: end\n')],
		['a crash with no output', exit(1)],
		['another exit code', exit(2, 'FAIL\n')],
		['a command that did not start', exit('ENOENT', '')]
	])('throws %s again', (_, error) => {
		expect(() => failOutput(error)).toThrow(error);
	});
});
