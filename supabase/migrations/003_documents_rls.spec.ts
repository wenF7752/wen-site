import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

let db: PGlite;

beforeAll(async () => {
	db = new PGlite({ extensions: { vector } });
	// Supabase gives anon and authenticated every new table by default.
	await db.exec(`
		CREATE ROLE anon NOLOGIN;
		CREATE ROLE authenticated NOLOGIN;
		ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
		ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;
	`);
	await db.exec(read('./001_rag_setup.sql'));
	await db.exec(read('./003_documents_rls.sql'));
	await db.exec(read('./003_documents_rls.sql'));
	await db.exec(`INSERT INTO documents (content) VALUES ('a chunk')`);
}, 30_000);

afterAll(async () => {
	await db.close();
});

describe.each(['anon', 'authenticated'])('%s', (role) => {
	it('sees no chunk and cannot add one', async () => {
		await db.exec(`SET ROLE ${role}`);

		expect((await db.query('SELECT * FROM documents')).rows).toEqual([]);
		await expect(db.query(`INSERT INTO documents (content) VALUES ('x')`)).rejects.toThrow(
			/row-level security/
		);

		await db.exec('RESET ROLE');
	});
});
