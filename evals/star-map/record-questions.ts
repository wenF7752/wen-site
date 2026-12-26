// Records one vector for each question that the site suggests, so that the chat answers them
// without an embedding call. Run with `node evals/gate/run.mjs ../star-map/record-questions`.

import { join } from 'node:path';
import { RECORDED_QUESTIONS } from '$lib/chat/questions';
import { embedTexts } from '$lib/server/embedding';
import { writeAll } from './record';

const EMBED_TIMEOUT_MS = 60_000;

export async function main(): Promise<void> {
	const questions = [...RECORDED_QUESTIONS];
	const vectors = await embedTexts(questions, AbortSignal.timeout(EMBED_TIMEOUT_MS));
	const recordedOn = new Date().toISOString().slice(0, 10);
	writeAll(join(import.meta.dirname, '../../src/lib/data'), [
		['question-vectors.json', `${JSON.stringify({ recordedOn, questions }, null, '\t')}\n`],
		// A Float32Array holds its numbers little-endian on every machine that runs this.
		[
			'question-vectors.bin',
			Buffer.concat(vectors.map((v) => Buffer.from(v.buffer, v.byteOffset, v.byteLength)))
		]
	]);
	console.log(`Recorded ${questions.length} questions.`);
}
