import { describe, expect, it } from 'vitest';
import type { EvalGateSummary, RuleId, VersionSummary } from '../types/eval-gate.js';
import { stageView } from './gate-view.js';

const QUESTIONS = 33;

// Right runs per question: all 5 except the given positions.
function version(
	model: string,
	wrong: Record<number, number>,
	overrides: Partial<VersionSummary> = {},
	broken: RuleId[] = []
): VersionSummary {
	const right = Array.from({ length: QUESTIONS }, (_, i) => wrong[i] ?? 5);
	const rightTotal = right.reduce((sum, n) => sum + n, 0);
	const ids: RuleId[] = ['false-claims', 'quotes'];
	if (model !== 'live') ids.push('extra-wrong');
	return {
		model,
		right,
		rightTotal,
		wrongTotal: QUESTIONS * 5 - rightTotal,
		falseClaims: 0,
		missingQuotes: 0,
		blockedQuotes: 0,
		rejectedQuotes: 0,
		retries: 0,
		rules: ids.map((id) => ({ id, held: !broken.includes(id) })),
		...overrides
	};
}

function summary(
	live: VersionSummary,
	candidate: VersionSummary,
	outcome: EvalGateSummary['outcome']
): EvalGateSummary {
	return {
		recordedOn: '2026-12-25',
		runs: 5,
		answers: QUESTIONS * 5,
		priceRatio: 20,
		maxExtraWrong: 3,
		questions: Array.from({ length: QUESTIONS }, (_, i) => ({
			id: `case/${i}`,
			label: `Requirement ${i}`,
			expected: 'holds'
		})),
		versions: { live, candidate },
		outcome
	};
}

// Positions 5, 12 and 19 share a column on the narrow grid, 5 and 22 on the wide one.
const MIXED = { 1: 3, 5: 0, 12: 2, 16: 4, 19: 0, 22: 0 };

const blocked = summary(
	version('live', { 12: 3 }, { blockedQuotes: 1 }),
	version('candidate', MIXED, { falseClaims: 2, blockedQuotes: 1, rejectedQuotes: 4 }, [
		'false-claims',
		'extra-wrong'
	]),
	'blocked'
);

const ships = summary(
	version('live', { 12: 3 }),
	version('candidate', { 28: 4 }, { blockedQuotes: 1 }),
	'ships'
);

describe.each([17, 7])('stageView geometry on %i columns', (columns) => {
	const view = stageView(blocked, 'candidate', columns);

	it('draws one ball per question, filled by its right runs', () => {
		expect(view.balls).toHaveLength(QUESTIONS);
		expect(view.balls[1]).toMatchObject({
			id: 'case/1',
			label: 'Requirement 1, right in 3 of 5 runs',
			fate: 'stuck',
			rightShare: 0.6,
			column: 1
		});
		expect(view.balls[0]).toMatchObject({ fate: 'pass', rightShare: 1 });
		expect(view.balls[5]).toMatchObject({ fate: 'bounce', rightShare: 0 });
		expect(view.balls[columns].column).toBe(0);
	});

	it('ends a pass below the gate, a stuck ball on it and a bounce above it', () => {
		for (const ball of view.balls) {
			if (ball.fate === 'pass') expect(ball.toY, ball.id).toBeGreaterThan(view.gateY);
			if (ball.fate === 'stuck') expect(ball.toY, ball.id).toBe(view.gateY);
			if (ball.fate === 'bounce') expect(ball.toY, ball.id).toBeLessThan(view.gateY);
			expect(ball.fromY, ball.id).toBeLessThan(ball.hitY);
			expect(ball.hitY, ball.id).toBeLessThanOrEqual(view.gateY);
			expect(ball.toY, ball.id).toBeGreaterThan(0);
			expect(ball.toY, ball.id).toBeLessThan(view.height);
		}
	});

	it('gives every ball its own place', () => {
		const places = new Set(view.balls.map(({ column, toY }) => `${column}:${toY}`));
		expect(places.size).toBe(QUESTIONS);
	});

	it('ends with the last ball', () => {
		const ends = view.balls.map(({ delayMs, fallMs }) => delayMs + fallMs);
		expect(view.totalMs).toBe(Math.max(...ends));
	});
});

it('stacks a second stuck ball of a column above the gate', () => {
	const view = stageView(
		summary(version('live', {}), version('candidate', { 0: 2, 17: 2 }), 'ships'),
		'candidate',
		17
	);

	expect(view.balls[0].toY).toBe(view.gateY);
	expect(view.balls[17].toY).toBeLessThan(view.gateY);
});

describe('stageView texts', () => {
	it('blocks with the first broken rule and its number', () => {
		const view = stageView(blocked, 'candidate', 17);

		expect(view).toMatchObject({ tone: 'blocked', headline: 'Blocked.' });
		expect(view.reason).toBe(
			'The cheaper model claimed proof that does not exist 2 times. One is enough to stop it.'
		);
		expect(view.rules).toEqual([
			{
				id: 'false-claims',
				text: 'Never claim proof that is not there',
				value: '2 false claims',
				held: false
			},
			{
				id: 'quotes',
				text: 'Every quote exists in the source',
				value: 'All found. Blocked by the code: 1 made up, 4 real but not accepted',
				held: true
			},
			{
				id: 'extra-wrong',
				text: 'At most 3 more wrong answers than live',
				value: `${blocked.versions.candidate.wrongTotal} wrong, live had 2`,
				held: false
			}
		]);
	});

	it('names missing quotes', () => {
		const view = stageView(
			summary(
				version('live', {}),
				version('candidate', {}, { missingQuotes: 1 }, ['quotes']),
				'blocked'
			),
			'candidate',
			17
		);

		expect(view.reason).toBe(
			'The cheaper model showed 1 quote that the source does not hold. One is enough to stop it.'
		);
		expect(view.rules[1]).toMatchObject({
			value: '1 not found. Blocked by the code: 0 made up, 0 real but not accepted'
		});
	});

	it('names both wrong counts when only the extra wrong rule breaks', () => {
		const view = stageView(
			summary(
				version('live', { 12: 3 }),
				version('candidate', { 1: 0, 2: 4 }, {}, ['extra-wrong']),
				'blocked'
			),
			'candidate',
			17
		);

		expect(view.reason).toBe(
			'The cheaper model gave 6 wrong answers and live gave 2. The rules allow 3 more.'
		);
	});

	it('ships a candidate that kept every rule', () => {
		const view = stageView(ships, 'candidate', 17);

		expect(view).toMatchObject({
			tone: 'ships',
			headline: 'Ships.',
			reason: 'The cheaper model kept every rule.'
		});
		expect(view.rules.every(({ held }) => held)).toBe(true);
	});

	it('shows the live version as the score to beat', () => {
		const view = stageView(blocked, 'live', 17);

		expect(view).toMatchObject({
			tone: 'live',
			headline: 'Live now.',
			reason: 'This version answers on /match today. A candidate has to match it.'
		});
		expect(view.rules[1].value).toBe(
			'All found. Blocked by the code: 1 made up, 0 real but not accepted'
		);
		expect(view.rules[2]).toEqual({
			id: 'extra-wrong',
			text: 'The score to beat',
			value: '163 of 165 right',
			held: true
		});
	});

	it('says so when live breaks a rule', () => {
		const view = stageView(
			summary(
				version('live', { 20: 4 }, { falseClaims: 1 }, ['false-claims']),
				version('candidate', {}),
				'ships'
			),
			'live',
			17
		);

		expect(view).toMatchObject({ tone: 'live', headline: 'Live now.' });
		expect(view.reason).toBe(
			'This version answers on /match today. It breaks a rule itself: it claimed proof that does not exist 1 time.'
		);
		expect(view.rules[0]).toMatchObject({ value: '1 false claim', held: false });
	});
});
