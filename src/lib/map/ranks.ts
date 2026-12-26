// Ranks the passages of a document: BM25 for the keyword rank, cosine similarity for the vector
// rank, and the merge of the two. Runs in the browser and in Node, so a recorded and a typed
// question follow the same formula.

import { VECTOR_SIZE, type Closest, type Hit } from '$lib/types/star-map';

const STOP_WORDS = new Set(
	'a an and are as at be but by do does for from had has have he her his how i in is it its of on or she that the their they this to was were what when who why will with you your'.split(
		' '
	)
);

// The segmenter finds the words in text without spaces, such as Chinese.
const segmenter = new Intl.Segmenter('en', { granularity: 'word' });

function words(text: string): string[] {
	return (
		Array.from(segmenter.segment(text.toLowerCase()))
			.filter((part) => part.isWordLike)
			// The segmenter keeps "dinah’s" and "package.json" whole, and their parts must match alone.
			.flatMap((part) => part.segment.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
			.filter((word) => !STOP_WORDS.has(word))
			// A rough English stemmer, so that "ranks" and "ranked" match "rank".
			.map((word) => (word.length > 4 ? word.replace(/(ing|ed|es|s|e)$/, '') : word))
	);
}

// The BM25 score of each text with k1 = 1.2 and b = 0.75, 0 when no word of the question is in it.
function keywordScores(texts: string[], question: string): number[] {
	const documents = texts.map(words);
	const average = documents.reduce((sum, document) => sum + document.length, 0) / texts.length;
	const scores = texts.map(() => 0);
	for (const term of new Set(words(question))) {
		const counts = documents.map((document) => document.filter((word) => word === term).length);
		const holding = counts.filter((count) => count > 0).length;
		const rarity = Math.log(1 + (texts.length - holding + 0.5) / (holding + 0.5));
		counts.forEach((count, i) => {
			if (count === 0) return;
			const length = 0.25 + (0.75 * documents[i].length) / average;
			scores[i] += (rarity * count * 2.2) / (count + 1.2 * length);
		});
	}
	return scores;
}

// The model returns unit vectors, so the dot product is the cosine similarity.
function dot(a: Float32Array, b: Float32Array): number {
	return a.reduce((sum, value, i) => sum + value * b[i], 0);
}

// The indexes of the scores, highest score first. The sort is stable, so a tie goes by index.
function byScore(scores: number[]): number[] {
	return scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a]);
}

// The formula of the SQL function hybrid_search_documents.
function fused({ keyword, vector }: Hit): number {
	return (keyword === null ? 0 : 1 / (50 + keyword)) + 1 / (50 + vector);
}

// Throws a RangeError for a buffer that does not hold whole vectors.
export function splitVectors(buffer: ArrayBuffer): Float32Array[] {
	const bytes = VECTOR_SIZE * Float32Array.BYTES_PER_ELEMENT;
	if (buffer.byteLength % bytes !== 0) throw new RangeError('Broken vector file');
	return Array.from(
		{ length: buffer.byteLength / bytes },
		(_, i) => new Float32Array(buffer, i * bytes, VECTOR_SIZE)
	);
}

// Every passage once, in merged order.
export function rankPassages(
	question: string,
	questionVector: Float32Array,
	texts: string[],
	vectors: Float32Array[]
): Hit[] {
	const scores = keywordScores(texts, question);
	const keywordOrder = byScore(scores).filter((i) => scores[i] > 0);
	const vectorOrder = byScore(texts.map((_, i) => dot(questionVector, vectors[i])));
	return texts
		.map((_, star) => ({
			star,
			keyword: keywordOrder.indexOf(star) + 1 || null,
			vector: vectorOrder.indexOf(star) + 1
		}))
		.sort((a, b) => fused(b) - fused(a));
}

export function closestStars(vector: Float32Array, others: Float32Array[], count = 3): Closest[] {
	return others
		.map((other, star) => ({ star, similarity: dot(vector, other) }))
		.sort((a, b) => b.similarity - a.similarity)
		.slice(0, count);
}
