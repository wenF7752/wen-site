// In-memory bucketed rate limiter.
// Best-effort on serverless: state does not survive cold starts and does not
// shard across instances. Treat as defense-in-depth, not enforcement.

export type RateRecords = Map<string, { count: number; resetAt: number }>;

const buckets: RateRecords = new Map();

// Expired records are removed during a call, so no timer has to outlive a request.
const SWEEP_EVERY_MS = 60_000;
let nextSweepAt = 0;

export function checkRate(
	bucket: string,
	ip: string,
	limit: number,
	windowMs: number,
	records: RateRecords = buckets
): boolean {
	const key = `${bucket}:${ip}`;
	const now = Date.now();

	if (now >= nextSweepAt) {
		nextSweepAt = now + SWEEP_EVERY_MS;
		for (const [other, { resetAt }] of records) {
			if (now > resetAt) records.delete(other);
		}
	}

	const entry = records.get(key);

	if (!entry || now > entry.resetAt) {
		records.set(key, { count: 1, resetAt: now + windowMs });
		return true;
	}

	if (entry.count >= limit) {
		return false;
	}

	entry.count++;
	return true;
}
