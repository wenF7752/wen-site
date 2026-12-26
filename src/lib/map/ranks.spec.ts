import { describe, expect, it } from 'vitest';
import { VECTOR_SIZE } from '$lib/types/star-map';
import { closestStars, rankPassages, splitVectors } from './ranks';

const vector = (...values: number[]) => new Float32Array(values);
const question = vector(1, 0);
// Against `question`, the first value of a passage vector is its similarity.
const similar = (...similarities: number[]) => similarities.map((value) => vector(value, 0));

describe('rankPassages', () => {
	it('ranks a rare word first and gives null to a passage without a matching word', () => {
		const texts = [
			'Python Python scripts',
			'A compiler for a small language',
			'Python tests',
			'Python builds',
			'Gardening notes'
		];
		const hits = rankPassages('the Python compiler', question, texts, similar(0, 0, 0, 0, 0));

		expect(hits.find((hit) => hit.star === 1)?.keyword).toBe(1);
		expect(hits.find((hit) => hit.star === 4)?.keyword).toBeNull();
	});

	it('matches a word inside a possessive and another form of the word', () => {
		const texts = ['Nothing here', 'Dinah’s saucer', 'She ranked them'];
		const hits = rankPassages('Who ranks Dinah?', question, texts, similar(0, 0, 0));

		const found = hits.filter((hit) => hit.keyword !== null).map((hit) => hit.star);

		expect(found.sort()).toEqual([1, 2]);
	});

	it('finds the Chinese passage that shares a word with a Chinese question', () => {
		const texts = ['今天天气很好。', '检索系统会合并两个排名。', '我喜欢喝茶。'];
		const hits = rankPassages('系统如何合并结果？', question, texts, similar(0.9, 0.1, 0.5));

		expect(hits.filter((hit) => hit.keyword !== null)).toEqual([
			{ star: 1, keyword: 1, vector: 3 }
		]);
		expect(hits[0].star).toBe(1);
	});

	it('merges the two ranks with 1/(50+rank) each, ties by index', () => {
		const texts = ['alpha beta', 'zebra zebra', 'zebra gamma delta epsilon', 'theta'];
		const hits = rankPassages('zebra', question, texts, similar(0.9, 0.1, 0.5, 0.7));

		// 1/51 + 1/54, then 1/52 + 1/53, then 1/51 alone, then 1/52 alone.
		expect(hits).toEqual([
			{ star: 1, keyword: 1, vector: 4 },
			{ star: 2, keyword: 2, vector: 3 },
			{ star: 0, keyword: null, vector: 1 },
			{ star: 3, keyword: null, vector: 2 }
		]);

		// Keyword 2 with vector 1 scores the same as keyword 1 with vector 2.
		const tied = rankPassages(
			'zebra',
			question,
			['zebra gamma delta', 'zebra zebra'],
			similar(0.9, 0.1)
		);
		expect(tied).toEqual([
			{ star: 0, keyword: 2, vector: 1 },
			{ star: 1, keyword: 1, vector: 2 }
		]);
	});
});

describe('closestStars', () => {
	it('returns the best 3, most similar first', () => {
		const closest = closestStars(question, similar(0.25, 0.75, 0, 1, 0.5));

		expect(closest).toEqual([
			{ star: 3, similarity: 1 },
			{ star: 1, similarity: 0.75 },
			{ star: 4, similarity: 0.5 }
		]);
	});

	it('returns as many as asked for', () => {
		const closest = closestStars(question, similar(0.25, 0.75, 0, 1, 0.5, 0.125), 5);

		expect(closest.map((entry) => entry.star)).toEqual([3, 1, 4, 0, 5]);
	});

	it('returns every star when there are fewer than 3', () => {
		expect(closestStars(question, similar(0.25, 0.75)).map((entry) => entry.star)).toEqual([1, 0]);
	});
});

describe('splitVectors', () => {
	it('cuts a buffer into one vector per passage', () => {
		const values = new Float32Array(VECTOR_SIZE * 2);
		values[VECTOR_SIZE] = 0.5;
		const vectors = splitVectors(values.buffer);

		expect(vectors.map((entry) => entry.length)).toEqual([VECTOR_SIZE, VECTOR_SIZE]);
		expect(vectors[1][0]).toBe(0.5);
	});

	it('throws on a length that is not a whole number of vectors', () => {
		expect(() => splitVectors(new ArrayBuffer(VECTOR_SIZE * 4 + 4))).toThrow(RangeError);
		expect(() => splitVectors(new ArrayBuffer(3))).toThrow(RangeError);
	});
});
