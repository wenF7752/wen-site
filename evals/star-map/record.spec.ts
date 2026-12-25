import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeAll } from './record';

// The real rename, so a test can make one call of it fail.
vi.mock('node:fs', async (importOriginal) => {
	const fs = await importOriginal<typeof import('node:fs')>();
	return { ...fs, renameSync: vi.fn(fs.renameSync) };
});

let dir: string;

const contents = () =>
	Object.fromEntries(readdirSync(dir).map((name) => [name, readFileSync(join(dir, name), 'utf8')]));

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'star-map-'));
	writeFileSync(join(dir, 'a.json'), 'old');
	writeFileSync(join(dir, 'b.bin'), 'old');
});

afterEach(() => {
	rmSync(dir, { recursive: true });
});

describe('writeAll', () => {
	it('replaces every file and leaves nothing else', () => {
		writeAll(dir, [
			['a.json', 'new'],
			['b.bin', Buffer.from('new')]
		]);
		expect(contents()).toEqual({ 'a.json': 'new', 'b.bin': 'new' });
	});

	it('keeps the old files when a later write fails', () => {
		// The folder of the last file does not exist, so its write fails after the other two.
		const files: [string, string][] = [
			['a.json', 'new'],
			['b.bin', 'new'],
			['missing/c.bin', 'new']
		];
		expect(() => writeAll(dir, files)).toThrow('ENOENT');
		expect(contents()).toEqual({ 'a.json': 'old', 'b.bin': 'old' });
	});

	it('puts the old set back when a later rename fails', () => {
		const rename = vi.mocked(renameSync);
		const real = rename.getMockImplementation()!;
		rename
			.mockImplementationOnce(real)
			.mockImplementationOnce(real)
			.mockImplementationOnce(() => {
				throw new Error('rename failed');
			});
		const files: [string, string][] = [
			['a.json', 'new'],
			['added.bin', 'new'],
			['b.bin', 'new']
		];
		expect(() => writeAll(dir, files)).toThrow('rename failed');
		expect(contents()).toEqual({ 'a.json': 'old', 'b.bin': 'old' });
	});
});
