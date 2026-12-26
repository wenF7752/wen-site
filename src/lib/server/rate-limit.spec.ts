import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkRate, type RateRecords } from './rate-limit';

const MINUTE = 60_000;
let clock = Date.parse('2030-01-01T00:00:00Z');

beforeEach(() => {
	// The sweep remembers when it ran last, so each test starts a day after the one before.
	clock += 24 * 60 * MINUTE;
	vi.useFakeTimers({ now: clock });
});

afterEach(() => {
	vi.useRealTimers();
});

describe('checkRate', () => {
	it('counts per bucket and per address', () => {
		const records: RateRecords = new Map();
		const call = (bucket: string, ip: string) => checkRate(bucket, ip, 2, MINUTE, records);

		expect([call('a', '1'), call('a', '1'), call('a', '1')]).toEqual([true, true, false]);
		expect(call('a', '2')).toBe(true);
		expect(call('b', '1')).toBe(true);
	});

	it('starts a new window at the first call after the old one', () => {
		const records: RateRecords = new Map();
		const call = () => checkRate('a', '1', 1, MINUTE, records);
		call();

		vi.advanceTimersByTime(MINUTE);
		expect(call()).toBe(false);

		vi.advanceTimersByTime(MINUTE);
		expect(call()).toBe(true);

		// The new window is counted from that call, not from the end of the old one.
		vi.advanceTimersByTime(MINUTE);
		expect(call()).toBe(false);
		vi.advanceTimersByTime(1);
		expect(call()).toBe(true);
	});

	it('removes the records of expired windows', () => {
		const records: RateRecords = new Map();
		for (let i = 0; i < 1000; i++) checkRate('a', `${i}`, 1, MINUTE, records);

		vi.advanceTimersByTime(MINUTE + 1);
		checkRate('a', 'late', 1, MINUTE, records);

		expect(records.size).toBe(1);
	});

	it('keeps the record of an open window when it removes others', () => {
		const records: RateRecords = new Map();
		checkRate('hour', '1', 1, 60 * MINUTE, records);
		checkRate('minute', '1', 1, MINUTE, records);

		vi.advanceTimersByTime(2 * MINUTE);

		expect(checkRate('hour', '1', 1, 60 * MINUTE, records)).toBe(false);
		expect(records.size).toBe(1);
	});
});
