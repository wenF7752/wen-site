import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { portfolioContent } from './portfolio-content.js';

const kbText = portfolioContent.map((chunk) => chunk.text).join('\n');

function staticFile(name: string): string {
	return readFileSync(new URL(`../../../static/${name}`, import.meta.url), 'utf8');
}

describe('portfolioContent', () => {
	it('gives every chunk a title', () => {
		for (const { text, metadata } of portfolioContent) {
			expect(metadata.title?.trim(), text).toBeTruthy();
		}
	});

	it('derives the evidence tier from the category', () => {
		for (const { text, metadata } of portfolioContent) {
			const tier =
				metadata.category === 'experience'
					? 'work'
					: metadata.category === 'projects'
						? 'small'
						: 'listed';
			expect(metadata.evidence, text).toBe(tier);
		}
	});

	it('keeps every chunk within 1200 characters', () => {
		for (const { text } of portfolioContent) {
			expect(text.length, text).toBeLessThanOrEqual(1200);
		}
	});

	it.each(['held-out', 'scheduled rebuilds', 'Omabite', 'declines'])('mentions %s', (phrase) => {
		expect(kbText).toContain(phrase);
	});
});

describe.each([
	['knowledge base', kbText],
	['llms.txt', staticFile('llms.txt')],
	['llms-full.txt', staticFile('llms-full.txt')]
])('%s', (_name, content) => {
	it.each(['kimi-k2', 'Lovable', 'Bolt'])('does not mention %s', (term) => {
		expect(content).not.toContain(term);
	});
});
