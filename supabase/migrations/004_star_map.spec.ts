import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const AMOUNT = 100;
const CAP = 4 * AMOUNT;
const DIMENSIONS = 1536;

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const migration = () => read('./004_star_map.sql');

let db: PGlite;
const migrate = () => db.exec(migration());

beforeAll(async () => {
	db = new PGlite({ extensions: { vector } });
	// Supabase gives anon and authenticated every new table and function by default.
	// service_role gets no default here, so the migrations must grant what it needs.
	await db.exec(`
		CREATE ROLE anon NOLOGIN;
		CREATE ROLE authenticated NOLOGIN;
		CREATE ROLE service_role NOLOGIN BYPASSRLS;
		ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
		ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;
	`);
	for (const file of ['./001_rag_setup.sql', './002_jd_match.sql', './003_documents_rls.sql']) {
		await db.exec(read(file));
	}
	await migrate();
}, 30_000);

beforeEach(async () => {
	await db.exec('RESET ROLE; TRUNCATE map_usage, documents RESTART IDENTITY');
});

afterAll(async () => {
	await db.close();
});

/** A vector that is zero after the given values. */
function embedding(...values: number[]): string {
	return JSON.stringify([...values, ...new Array<number>(DIMENSIONS - values.length).fill(0)]);
}

async function addDocument(content: string, vectorText: string, title = content) {
	await db.query('INSERT INTO documents (content, metadata, embedding) VALUES ($1, $2, $3)', [
		content,
		JSON.stringify({ title }),
		vectorText
	]);
}

async function rank(text: string, vectorText: string) {
	const { rows } = await db.query<{
		content: string;
		metadata: { title: string };
		keyword_rank: number | null;
		vector_rank: number;
	}>('SELECT * FROM rank_documents(query_text => $1, query_embedding => $2)', [text, vectorText]);
	return rows;
}

async function charge(amount = AMOUNT, cap = CAP): Promise<boolean | null> {
	const { rows } = await db.query<{ booked: boolean | null }>(
		'SELECT charge_map_spend(p_amount => $1, p_cap => $2) AS booked',
		[amount, cap]
	);
	return rows[0].booked;
}

async function usage() {
	const { rows } = await db.query<{ day: string; spent: number; documents: number }>(
		'SELECT day::text, spent_micros::int AS spent, documents FROM map_usage'
	);
	return rows;
}

const today = () => new Date().toISOString().slice(0, 10);

describe('ranked search', () => {
	it('keeps the order of hybrid_search_documents on random tables', async () => {
		// Park-Miller, so a failing table is the same on every run.
		let state = 1;
		const below = (limit: number) => (state = (state * 48271) % 2147483647) % limit;
		const words = [
			'Kubernetes',
			'rust',
			'deploy',
			'deployed',
			'tools',
			'the',
			'and',
			'of',
			"it's",
			"'quoted'",
			'C++',
			'a\\b'
		];
		const sentence = (length: number) =>
			Array.from({ length }, () => words[below(words.length)]).join(' ');
		// Few directions, so vector ties are common.
		const direction = () => embedding(1 + below(2), below(3), below(2));
		const questions = ['', 'the and of', "it's 'quoted' rust"];

		for (let table = 0; table < 40; table++) {
			await db.exec('TRUNCATE documents RESTART IDENTITY');
			const size = 1 + below(12);
			for (let row = 0; row < size; row++) {
				await addDocument(sentence(1 + below(4)), direction(), `row ${row}`);
			}
			const question = questions[table] ?? sentence(1 + below(4));
			const vectorText = direction();

			const ranked = await rank(question, vectorText);
			const { rows: hybrid } = await db.query<{ content: string; metadata: unknown }>(
				'SELECT content, metadata FROM hybrid_search_documents($1, $2, $3)',
				[question, vectorText, size + 1]
			);

			expect(ranked).toHaveLength(size);
			expect(
				ranked.map(({ content, metadata }) => ({ content, metadata })),
				`table ${table}, question ${JSON.stringify(question)}`
			).toEqual(hybrid);
		}
	}, 30_000);

	it('ranks every row by vector, and only the matching rows by keyword', async () => {
		await addDocument('General note', embedding(1, 0));
		await addDocument('Deployed services with Kubernetes', embedding(1, 1));
		await addDocument('Wrote Rust tools', embedding(0, 1));
		const rows = await rank('kubernetes rust', embedding(1, 0));
		const ranks = Object.fromEntries(
			rows.map((row) => [row.metadata.title, [row.keyword_rank, row.vector_rank]])
		);
		expect(ranks).toEqual({
			'General note': [null, 1],
			'Deployed services with Kubernetes': [1, 2],
			'Wrote Rust tools': [2, 3]
		});
	});
});

describe('daily charge', () => {
	it('books up to the cap on the UTC day and returns false above it', async () => {
		for (let run = 0; run < 4; run++) expect(await charge()).toBe(true);
		expect(await charge()).toBe(false);
		expect(await charge(1)).toBe(false);
		expect(await usage()).toEqual([{ day: today(), spent: CAP, documents: 4 }]);
	});

	it('writes no row when the first amount is above the cap', async () => {
		expect(await charge(CAP + 1)).toBe(false);
		expect(await usage()).toEqual([]);
	});

	it('books exactly 4 of 10 parallel charges at a cap for 4', async () => {
		const booked = await Promise.all(Array.from({ length: 10 }, () => charge()));
		expect(booked.filter((result) => result === true)).toHaveLength(4);
		expect(await usage()).toEqual([{ day: today(), spent: CAP, documents: 4 }]);
	});
});

describe('access', () => {
	const calls = [
		'SELECT charge_map_spend(1, 10)',
		`SELECT * FROM rank_documents('a', '${embedding(1)}')`
	];
	const denied = /permission denied for table map_usage/;

	describe.each(['anon', 'authenticated'])('%s', (role) => {
		it.each(calls)('cannot run %.35s', async (call) => {
			await db.exec(`SET ROLE ${role}`);
			await expect(db.query(call)).rejects.toThrow(/permission denied for function/);
		});

		it('cannot read, write or truncate the counter', async () => {
			await charge();
			await db.exec(`SET ROLE ${role}`);
			await expect(usage()).rejects.toThrow(denied);
			await expect(
				db.query('INSERT INTO map_usage (day) VALUES (current_date + 1)')
			).rejects.toThrow(denied);
			await expect(db.query('UPDATE map_usage SET spent_micros = 0')).rejects.toThrow(denied);
			await expect(db.query('TRUNCATE map_usage')).rejects.toThrow(denied);
		});
	});

	it('lets service_role run both functions', async () => {
		await addDocument('General note', embedding(1));
		await db.exec('SET ROLE service_role');
		expect(await charge()).toBe(true);
		expect(await rank('note', embedding(1))).toHaveLength(1);
		expect(await usage()).toEqual([{ day: today(), spent: AMOUNT, documents: 1 }]);
	});
});

describe('the migration file', () => {
	it('keeps the counted spend when it runs again', async () => {
		await charge();
		await migrate();
		await migrate();
		expect(await usage()).toEqual([{ day: today(), spent: AMOUNT, documents: 1 }]);
	});

	it('names in its header the statements that remove all its objects', async () => {
		const drops = [...migration().matchAll(/^-- +(DROP .+;)$/gm)].map((match) => match[1]);
		const left = async () => {
			const { rows } = await db.query<Record<string, boolean>>(`
				SELECT to_regprocedure('rank_documents(text, vector)') IS NOT NULL AS search,
					to_regprocedure('charge_map_spend(bigint, bigint)') IS NOT NULL AS charge,
					to_regclass('map_usage') IS NOT NULL AS counter
			`);
			return rows[0];
		};
		expect(await left()).toEqual({ search: true, charge: true, counter: true });
		await db.exec(drops.join('\n'));
		expect(await left()).toEqual({ search: false, charge: false, counter: false });
		await migrate();
	});
});
