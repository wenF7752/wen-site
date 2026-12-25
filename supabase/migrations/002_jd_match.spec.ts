import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const CAP = 2_000_000;
const AMOUNT = 400_000;
const DIMENSIONS = 1536;

const setup = readFileSync(new URL('./001_rag_setup.sql', import.meta.url), 'utf8');

let db: PGlite;
const migrate = () => db.exec(readFileSync(new URL('./002_jd_match.sql', import.meta.url), 'utf8'));

beforeAll(async () => {
	db = new PGlite({ extensions: { vector } });
	// Supabase gives anon and authenticated every new table and function by default.
	// service_role gets no default here, so the migration must grant what it needs.
	await db.exec(`
		CREATE ROLE anon NOLOGIN;
		CREATE ROLE authenticated NOLOGIN;
		CREATE ROLE service_role NOLOGIN BYPASSRLS;
		ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
		ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;
	`);
	await db.exec(setup);
	await migrate();
}, 30_000);

beforeEach(async () => {
	await db.exec('RESET ROLE; TRUNCATE match_usage, documents RESTART IDENTITY');
});

afterAll(async () => {
	await db.close();
});

async function reserve(amount = AMOUNT, cap = CAP): Promise<string | null> {
	const { rows } = await db.query<{ day: string | null }>(
		'SELECT reserve_match_spend(p_amount => $1, p_cap => $2)::text AS day',
		[amount, cap]
	);
	return rows[0].day;
}

async function settle(day: string, reserved: number, actual: number) {
	await db.query('SELECT settle_match_spend(p_day => $1, p_reserved => $2, p_actual => $3)', [
		day,
		reserved,
		actual
	]);
}

async function usage() {
	const { rows } = await db.query<{ spent: number; reserved: number; runs: number }>(
		`SELECT spent_micros::int AS spent, reserved_micros::int AS reserved, runs FROM match_usage`
	);
	return rows;
}

/** A vector on one axis, so two different axes are unrelated. */
function axis(index: number, value = 1): string {
	const values = new Array<number>(DIMENSIONS).fill(0);
	values[index] = value;
	return JSON.stringify(values);
}

async function addDocument(content: string, embedding: string) {
	await db.query('INSERT INTO documents (content, metadata, embedding) VALUES ($1, $2, $3)', [
		content,
		JSON.stringify({ title: content }),
		embedding
	]);
}

async function search(text: string, embedding: string, count = 4) {
	const { rows } = await db.query<{
		id: number;
		content: string;
		metadata: { title: string };
	}>(
		`SELECT * FROM hybrid_search_documents(
			query_text => $1, query_embedding => $2, match_count => $3
		)`,
		[text, embedding, count]
	);
	return rows;
}

describe('spend cap', () => {
	it('books five runs on the UTC day and denies the sixth', async () => {
		const today = new Date().toISOString().slice(0, 10);
		for (let run = 0; run < 5; run++) expect(await reserve()).toBe(today);
		expect(await reserve()).toBeNull();
		expect(await usage()).toEqual([{ spent: 0, reserved: CAP, runs: 5 }]);
	});

	it('settles a reservation to the real cost, which still counts against the cap', async () => {
		const day = (await reserve())!;
		for (let run = 0; run < 4; run++) await reserve();
		await settle(day, AMOUNT, 57_000);
		expect(await usage()).toEqual([{ spent: 57_000, reserved: CAP - AMOUNT, runs: 5 }]);
		expect(await reserve()).toBeNull();
		expect(await reserve(CAP - (CAP - AMOUNT) - 57_000)).toBe(day);
	});

	it('denies a first reservation above the cap and writes no row', async () => {
		expect(await reserve(CAP + 1)).toBeNull();
		expect(await usage()).toEqual([]);
	});

	it('keeps the reservation when the real cost is missing', async () => {
		const day = (await reserve())!;
		await expect(
			db.query('SELECT settle_match_spend($1, $2, NULL)', [day, AMOUNT])
		).rejects.toThrow();
		expect(await usage()).toEqual([{ spent: 0, reserved: AMOUNT, runs: 1 }]);
	});
});

describe('hybrid search', () => {
	async function addNeighbours() {
		for (let i = 0; i < 8; i++) await addDocument(`General note number ${i}`, axis(0, 1 + i));
	}

	it('finds a rare keyword whose vector is far away', async () => {
		await addNeighbours();
		await addDocument('Deployed services with Kubernetes', axis(0, -1));
		const rows = await search('kubernetes', axis(0));
		expect(rows).toHaveLength(4);
		expect(rows[0].content).toBe('Deployed services with Kubernetes');
		expect(rows[0].metadata).toEqual({ title: 'Deployed services with Kubernetes' });
	});

	it('needs only one word of the query to match', async () => {
		await addNeighbours();
		await addDocument('Deployed services with Kubernetes', axis(0, -1));
		const rows = await search('terraform helm kubernetes ansible', axis(0));
		expect(rows[0].content).toBe('Deployed services with Kubernetes');
	});

	it('finds by vector when no word matches', async () => {
		await addNeighbours();
		await addDocument('Unrelated words entirely', axis(1));
		const rows = await search('zzzz', axis(1));
		expect(rows[0].content).toBe('Unrelated words entirely');
	});

	it('searches every row even when the planner prefers the vector index', async () => {
		await addNeighbours();
		await db.exec('SET enable_seqscan = off; SET enable_sort = off');
		try {
			expect(await search('zzzz', axis(1), 20)).toHaveLength(8);
		} finally {
			await db.exec('RESET enable_seqscan; RESET enable_sort');
		}
	});

	it.each([
		'foo & | ! :*',
		"it's (a) <-> test \\ 'quoted'",
		'http://example.com/a\\b?x=1&y=2',
		'C++',
		'',
		'the and of'
	])('takes %j as plain words', async (text) => {
		await addDocument('General note', axis(0));
		expect(await search(text, axis(0))).toHaveLength(1);
	});

	// The english configuration drops the signs, so "C++" and "C#" are both the word "c".
	it('cannot tell C++ from C# by keyword', async () => {
		await addNeighbours();
		await addDocument('Wrote C# tools', axis(0, -1));
		expect((await search('C++', axis(0)))[0].content).toBe('Wrote C# tools');
	});
});

describe('access', () => {
	const calls = [
		'SELECT reserve_match_spend(1, 10)',
		'SELECT settle_match_spend(current_date, 1, 1)',
		`SELECT * FROM hybrid_search_documents('a', '${axis(0)}', 1)`
	];

	describe.each(['anon', 'authenticated'])('%s', (role) => {
		it.each(calls)('cannot run %.45s', async (call) => {
			await db.exec(`SET ROLE ${role}`);
			await expect(db.query(call)).rejects.toThrow(/permission denied for function/);
		});

		it('cannot read or write the counter', async () => {
			await reserve();
			await db.exec(`SET ROLE ${role}`);
			await expect(usage()).rejects.toThrow(/permission denied for table match_usage/);
			await expect(
				db.query('INSERT INTO match_usage (day) VALUES (current_date + 1)')
			).rejects.toThrow(/permission denied for table match_usage/);
		});

		it('cannot erase the counter', async () => {
			await reserve();
			await db.exec(`SET ROLE ${role}`);
			await expect(db.query('TRUNCATE match_usage')).rejects.toThrow(
				/permission denied for table match_usage/
			);
		});
	});

	it('lets service_role run all three functions', async () => {
		await addDocument('General note', axis(0));
		await db.exec('SET ROLE service_role');
		const day = (await reserve())!;
		await settle(day, AMOUNT, 57_000);
		expect(await search('note', axis(0))).toHaveLength(1);
		expect(await usage()).toEqual([{ spent: 57_000, reserved: 0, runs: 1 }]);
	});
});

describe('re-run', () => {
	it('keeps the counted spend', async () => {
		await reserve();
		await migrate();
		await migrate();
		expect(await usage()).toEqual([{ spent: 0, reserved: AMOUNT, runs: 1 }]);
	});
});
