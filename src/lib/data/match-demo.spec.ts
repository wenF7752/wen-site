import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseRecording } from '../match/run-view.js';
import { portfolioContent } from './portfolio-content.js';

// Parsing fails on any line that is not a valid match event.
const events = parseRecording(
	readFileSync(new URL('./match-demo.ndjson', import.meta.url), 'utf8')
);
const verdicts = events.flatMap((event) => (event.type === 'verdict' ? [event] : []));

describe('the recorded demo run', () => {
	it('is a finished run, closed by `end`', () => {
		expect(events.at(-1)?.type).toBe('end');
		expect(events.filter(({ type }) => type === 'fallback' || type === 'rejected')).toEqual([]);
	});

	it('quotes the knowledge base in every holds and thin verdict', () => {
		expect(verdicts.length).toBeGreaterThan(0);
		for (const { requirementId, verdict, quote } of verdicts) {
			if (verdict === 'breaks') {
				expect(quote, requirementId).toBeNull();
				continue;
			}
			const found = portfolioContent.some(({ text }) => quote !== null && text.includes(quote));
			expect(found, `${requirementId}: ${quote}`).toBe(true);
		}
	});
});
