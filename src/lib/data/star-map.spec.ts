import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { splitPassages } from '../map/passages';
import { splitVectors } from '../map/ranks';
import { passageKey } from '../server/map/search';
import type { Hit } from '../types/star-map';
import { starMapFileSchema, starMapSamplesFileSchema } from '../types/star-map-schemas';
import { portfolioContent } from './portfolio-content';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const data = read('./star-map.json');
const sampleData = read('./star-map-samples.json');
const aliceText = read('../../../evals/star-map/alice.txt');
const posting: string = JSON.parse(read('../../../evals/demo-jd.json')).jd;

const { wen } = starMapFileSchema.parse(JSON.parse(data));
const { alice, job } = starMapSamplesFileSchema.parse(JSON.parse(sampleData));
const skies = [wen, alice, job];

const upTo = (count: number) => Array.from({ length: count }, (_, i) => i);

describe('the recorded star map', () => {
	// This fails after an edit of the knowledge base until the map is recorded again.
	// The chat finds the passage of a vector by its position, so the order counts too.
	it('has one star for each passage of the knowledge base, in its order', () => {
		const recorded = wen.stars.map(({ key, title, text }) => [key, title, text]);
		const current = portfolioContent.map(({ text, metadata }) => [
			passageKey(text),
			metadata.title,
			text
		]);
		expect(recorded).toEqual(current);
	});

	it('holds the example questions', () => {
		expect(skies.map((sky) => sky.searches.map(({ question }) => question))).toEqual([
			[
				'Model Context Protocol integration GitHub',
				'token usage spending controls',
				'Docker CI/CD pipeline project',
				'LLM evaluation release gating',
				'What did Wen do to stop hallucinations?'
			],
			[
				'Why does Alice follow the rabbit?',
				'What happens when she drinks from the bottle?',
				'How does everyone get dry?',
				'Who is Dinah?'
			],
			['Do I need to know Python?', 'Who checks the quality of answers?']
		]);
	});

	it('ranks every star once in each search, with vector ranks without a gap', () => {
		for (const { stars, searches } of skies) {
			for (const { question, hits } of searches) {
				const found = hits.map(({ star }) => star).sort((a, b) => a - b);
				const vector = hits.map((hit) => hit.vector).sort((a, b) => a - b);
				expect(found, question).toEqual(upTo(stars.length));
				expect(vector, question).toEqual(upTo(stars.length).map((i) => i + 1));
			}
		}
	});

	it('cites a passage that holds a quote of /match for that query', () => {
		const lines: { searches: string[]; quote: string | null }[] = read(
			'../../../evals/gate/results/live.ndjson'
		)
			.split('\n')
			.filter(Boolean)
			.map((line) => JSON.parse(line));

		for (const { question, cited } of wen.searches) {
			const quotes = lines.flatMap(({ searches, quote }) =>
				quote && searches.includes(question) ? [quote] : []
			);
			const quoted = wen.stars.filter(({ text }) => quotes.some((quote) => text.includes(quote)));
			if (quoted.length === 0) expect(cited, question).toBeNull();
			else expect(quoted, question).toContain(wen.stars[cited!]);
		}
		for (const { question, cited } of [...alice.searches, ...job.searches]) {
			expect(cited, question).toBeNull();
		}
	});

	it('has one vector for each star', () => {
		for (const { id, stars } of skies) {
			const file = new Uint8Array(readFileSync(new URL(`./star-map-${id}.bin`, import.meta.url)));
			expect(splitVectors(file.buffer), id).toHaveLength(stars.length);
		}
	});

	it('merges the two ranks of a sample search as an upload does', () => {
		const fused = ({ keyword, vector }: Hit) =>
			(keyword === null ? 0 : 1 / (50 + keyword)) + 1 / (50 + vector);
		for (const { question, hits } of [...alice.searches, ...job.searches]) {
			const merged = [...hits].sort((a, b) => fused(b) - fused(a) || a.star - b.star);
			expect(hits, question).toEqual(merged);
		}
	});

	it('splits the sample sources as an upload does', () => {
		expect(alice.stars.map(({ text }) => text)).toEqual(splitPassages(aliceText).passages);
		expect(job.stars.map(({ text }) => text)).toEqual(splitPassages(posting).passages);
	});

	// The sample text is public domain, and the name of its source is a trademark.
	it('does not name the source of the Alice text', () => {
		for (const content of [data, sampleData, aliceText]) {
			expect(content).not.toMatch(/gutenberg/i);
		}
	});
});
