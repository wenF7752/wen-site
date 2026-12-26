// The lines of a response as they arrive, without empty ones. Cancels the body when the reader stops
// early. It runs in the browser.

export async function* readLines(response: Response): AsyncGenerator<string> {
	if (!response.body) throw new Error('The response has no body.');
	const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
	let buffered = '';
	try {
		for (let done = false; !done; ) {
			const chunk = await reader.read();
			done = chunk.done;
			// The newline added at the end flushes a last line that has none.
			buffered += chunk.value ?? '\n';
			const lines = buffered.split('\n');
			buffered = lines.pop() ?? '';
			for (const line of lines) {
				if (line.trim()) yield line;
			}
		}
	} finally {
		// A failed stream rejects here with the error that `read` already threw.
		await reader.cancel().catch(() => {});
	}
}
