import { describe, expect, it } from 'vitest';
import type { EvidenceTier } from '$lib/data/portfolio-content';
import { matchEventSchema } from '$lib/types/match-schemas';
import { checkVerdict, type EvidenceChunk, type ProposedVerdict } from './evidence';

const text = 'He built the “student” assistant\nand it’s used  daily — by many people with Python.';
const quote = 'built the "student" assistant and it\'s used daily - by many people';
const ownText = 'built the “student” assistant\nand it’s used  daily — by many people';

function seen(tier: EvidenceTier = 'work'): Map<number, EvidenceChunk> {
	return new Map([[1, { id: 1, text, title: 'RAG assistant', tier }]]);
}

const holds: ProposedVerdict = {
	verdict: 'holds',
	chunkId: 1,
	quote: ownText,
	reason: 'Model reason'
};

describe('checkVerdict', () => {
	it('keeps holds for an exact quote from a work chunk', () => {
		expect(checkVerdict(holds, seen())).toEqual({
			verdict: 'holds',
			quote: ownText,
			evidenceTitle: 'RAG assistant',
			reason: 'Model reason'
		});
	});

	it.each(['small', 'listed'] as const)('lowers holds to thin on a %s chunk', (tier) => {
		expect(checkVerdict(holds, seen(tier))).toEqual({
			verdict: 'thin',
			quote: ownText,
			evidenceTitle: 'RAG assistant',
			reason: 'Model reason'
		});
	});

	it('does not raise thin on a work chunk', () => {
		expect(checkVerdict({ ...holds, verdict: 'thin' }, seen()).verdict).toBe('thin');
	});

	it('matches plain quotes, dashes and spaces and returns the text of the chunk', () => {
		expect(checkVerdict({ ...holds, quote }, seen()).quote).toBe(ownText);
	});

	it.each<[string, Partial<ProposedVerdict>]>([
		['an altered quote', { quote: 'built the "faculty" assistant and it\'s used daily' }],
		['an unseen chunk id', { chunkId: 2 }],
		['a null chunk id', { chunkId: null }],
		['a null quote', { quote: null }],
		['a one-word quote', { quote: 'Python' }],
		['four words under 20 characters', { quote: 'by many people with' }],
		['three words over 20 characters', { quote: '“student” assistant\nand' }],
		['regex characters that are not in the chunk', { quote: 'built the .* assistant and (it|we)' }]
	])('gives breaks for %s', (_name, change) => {
		const checked = checkVerdict({ ...holds, ...change }, seen());

		expect(checked).toMatchObject({ verdict: 'breaks', quote: null, evidenceTitle: null });
		expect(checked.reason).not.toBe('Model reason');
	});

	it('drops the quote of a proposed breaks and keeps its reason', () => {
		expect(checkVerdict({ ...holds, verdict: 'breaks' }, seen())).toEqual({
			verdict: 'breaks',
			quote: null,
			evidenceTitle: null,
			reason: 'Model reason'
		});
	});
});

describe('matchEventSchema', () => {
	it('accepts a known type and rejects an unknown one', () => {
		expect(matchEventSchema.safeParse({ type: 'end', at: 5 }).success).toBe(true);
		expect(matchEventSchema.safeParse({ type: 'score', at: 5 }).success).toBe(false);
	});
});
