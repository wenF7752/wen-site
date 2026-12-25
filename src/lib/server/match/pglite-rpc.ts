// An in-memory database for the specs and the star map recorder. It runs the real migration
// files in PGlite.

import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';

const MIGRATIONS = [
	'001_rag_setup.sql',
	'002_jd_match.sql',
	'003_documents_rls.sql',
	'004_star_map.sql'
];

export async function createTestDb() {
	const db = new PGlite({ extensions: { vector } });
	// Supabase has these roles, and 002 grants to them.
	await db.exec(
		'CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN'
	);
	for (const file of MIGRATIONS) {
		const url = new URL(`../../../../supabase/migrations/${file}`, import.meta.url);
		await db.exec(readFileSync(url, 'utf8'));
	}

	// Answers in the shape of supabase-js: JSON values, and errors in the result.
	async function call(name: string, args: Record<string, unknown>) {
		const params = Object.keys(args)
			.map((key, i) => `${key} => $${i + 1}`)
			.join(', ');
		try {
			const { rows } = await db.query<{ value: unknown }>(
				`SELECT to_jsonb(r) AS value FROM ${name}(${params}) r`,
				Object.values(args)
			);
			const { rows: functions } = await db.query<{ many: boolean; empty: boolean }>(
				`SELECT proretset AS many, prorettype = 'void'::regtype AS empty
				FROM pg_proc WHERE proname = $1`,
				[name]
			);
			const { many, empty } = functions[0];
			const values = rows.map((row) => row.value);
			return { data: many ? values : empty ? null : values[0], error: null };
		} catch (err) {
			return { data: null, error: { message: (err as Error).message } };
		}
	}

	return {
		client: {
			rpc(name: string, args: Record<string, unknown>) {
				const result = call(name, args);
				// A PGlite query cannot be cancelled, so the signal is accepted and ignored.
				return Object.assign(result, { abortSignal: () => result });
			}
		},
		async sql(text: string): Promise<Record<string, unknown>[]> {
			const results = await db.exec(text);
			return (results.at(-1)?.rows ?? []) as Record<string, unknown>[];
		},
		close: () => db.close()
	};
}
