import { describe, expect, it, vi } from 'vitest';
import { readLines } from './lines';

function chunked(text: string, size: number): Response {
	const bytes = new TextEncoder().encode(text);
	return new Response(
		new ReadableStream({
			start(controller) {
				for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
				controller.close();
			}
		})
	);
}

async function collect(response: Response): Promise<string[]> {
	const lines: string[] = [];
	for await (const line of readLines(response)) lines.push(line);
	return lines;
}

describe('readLines', () => {
	// One byte at a time splits every line and every multi-byte character.
	it.each([1, 3, 100])('joins pieces of %i bytes and skips empty lines', async (size) => {
		const response = chunked('Python – “ok”\n\n  \n深色 🚀\n', size);

		await expect(collect(response)).resolves.toEqual(['Python – “ok”', '深色 🚀']);
	});

	it('gives a last line without a line break', async () => {
		await expect(collect(chunked('one\ntwo', 2))).resolves.toEqual(['one', 'two']);
	});

	it('throws without a body', async () => {
		await expect(collect(new Response(null))).rejects.toThrow('no body');
	});

	it('throws when the connection breaks', async () => {
		const response = new Response(
			new ReadableStream({
				pull(controller) {
					controller.error(new Error('connection lost'));
				}
			})
		);

		await expect(collect(response)).rejects.toThrow('connection lost');
	});

	it('cancels the body when the reader stops early', async () => {
		const cancel = vi.fn();
		const response = new Response(
			new ReadableStream({
				start(controller) {
					controller.enqueue(new TextEncoder().encode('one\ntwo\n'));
				},
				cancel
			})
		);

		for await (const line of readLines(response)) {
			expect(line).toBe('one');
			break;
		}

		await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
	});
});
