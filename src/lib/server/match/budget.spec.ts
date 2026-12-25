import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_REQUIREMENTS } from '$lib/types/match';
import {
	costMicros,
	extractWorstCaseMicros,
	judgeWorstCaseMicros,
	RESERVE_MICROS,
	reserveRun,
	settleRun
} from './budget';
import { createTestDb } from './pglite-rpc';

let db: Awaited<ReturnType<typeof createTestDb>>;

vi.mock('../supabase', () => ({ getSupabaseClient: () => db.client }));

beforeAll(async () => {
	db = await createTestDb();
}, 30_000);

beforeEach(async () => {
	await db.sql('TRUNCATE match_usage');
});

afterAll(async () => {
	await db.close();
});

describe('cost', () => {
	it('keeps the worst case of one run within the reservation', () => {
		const worst = extractWorstCaseMicros() + MAX_REQUIREMENTS * judgeWorstCaseMicros();
		expect(worst).toBeLessThanOrEqual(RESERVE_MICROS);
	});

	it('prices input and output tokens', () => {
		expect(costMicros({ inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe(12_000_000);
	});

	it('gives null when usage is missing', () => {
		expect(costMicros({ inputTokens: undefined, outputTokens: 5 })).toBeNull();
		expect(costMicros({ inputTokens: 5, outputTokens: undefined })).toBeNull();
	});
});

describe('reservation', () => {
	it('allows two runs in flight and denies the third', async () => {
		const day = new Date().toISOString().slice(0, 10);
		for (let run = 0; run < 2; run++) {
			expect(await reserveRun()).toEqual({ day, amountMicros: RESERVE_MICROS });
		}
		expect(await reserveRun()).toBeNull();
	});

	it('settles a reservation to the real cost', async () => {
		await settleRun((await reserveRun())!, 57_000);
		const rows = await db.sql(
			'SELECT spent_micros::int AS spent, reserved_micros::int AS reserved FROM match_usage'
		);
		expect(rows).toEqual([{ spent: 57_000, reserved: 0 }]);
	});

	it('throws when the database fails', async () => {
		const reservation = (await reserveRun())!;
		await db.sql('ALTER TABLE match_usage RENAME TO moved');
		try {
			await expect(reserveRun()).rejects.toThrow('Supabase reserve error');
			await expect(settleRun(reservation, 1)).rejects.toThrow('Supabase settle error');
		} finally {
			await db.sql('ALTER TABLE moved RENAME TO match_usage');
		}
	});
});
