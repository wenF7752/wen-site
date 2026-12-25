import type { EvalGateSummary, RuleId } from '../types/eval-gate';

export type VersionId = 'live' | 'candidate';

export interface Ball {
	id: string;
	label: string; // "MongoDB, right in 3 of 5 runs"
	fate: 'pass' | 'stuck' | 'bounce'; // all, some, or no run right
	rightShare: number; // 0 to 1
	column: number;
	fromY: number;
	hitY: number;
	toY: number;
	delayMs: number;
	fallMs: number;
}

export interface StageView {
	balls: Ball[];
	gateY: number;
	height: number;
	totalMs: number;
	tone: 'ships' | 'blocked' | 'live';
	headline: string;
	reason: string;
	rules: { id: RuleId; text: string; value: string; held: boolean }[];
}

// Pixels: the grid pitch below the gate, the ball diameter and the row step above the gate.
// The narrow sizes are for the phone grid of 7 columns.
const WIDE = { pitch: 62, size: 42, step: 62 };
const NARROW = { pitch: 46, size: 34, step: 20 };

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

export function stageView(
	summary: EvalGateSummary,
	version: VersionId,
	columns: number
): StageView {
	const { runs, questions, maxExtraWrong } = summary;
	const { live } = summary.versions;
	const shown = summary.versions[version];
	const { pitch, size, step } = columns > 7 ? WIDE : NARROW;
	const rows = Math.ceil(questions.length / columns);
	const gateY = rows * step + 105;

	// Balls with a wrong run stay at the gate and stack upwards per column. Stuck ones go first,
	// so that a column with a stuck ball has one on the gate itself.
	const heldY = new Map<number, number>();
	const stacked = new Array<number>(columns).fill(0);
	shown.right
		.map((right, i) => ({ right, i }))
		.filter(({ right }) => right < runs)
		.sort((a, b) => Number(b.right > 0) - Number(a.right > 0))
		.forEach(({ right, i }) => {
			const below = stacked[i % columns]++;
			heldY.set(i, below === 0 && right > 0 ? gateY : gateY - size / 2 - 2 - below * size);
		});

	const balls = questions.map(({ id, label }, i): Ball => {
		const right = shown.right[i];
		const column = i % columns;
		const row = Math.floor(i / columns);
		const fate = right === runs ? 'pass' : right === 0 ? 'bounce' : 'stuck';
		return {
			id,
			label: `${label}, right in ${right} of ${runs} runs`,
			fate,
			rightShare: right / runs,
			column,
			fromY: (row + 0.5) * step,
			hitY: fate === 'pass' ? gateY : gateY - size / 2,
			toY: heldY.get(i) ?? gateY + 25 + (row + 0.5) * pitch,
			delayMs: 60 + ((row * 5 + column * 3) % questions.length) * 42 + row * 60,
			fallMs: fate === 'pass' ? 900 : 1250
		};
	});

	const lines: Record<RuleId, { text: string; value: string }> = {
		'false-claims': {
			text: 'Never claim proof that is not there',
			value: plural(shown.falseClaims, 'false claim')
		},
		quotes: {
			text: 'Every quote exists in the source',
			value: `${shown.missingQuotes ? `${shown.missingQuotes} not found` : 'All found'}. Blocked by the code: ${shown.blockedQuotes} made up, ${shown.rejectedQuotes} real but not accepted`
		},
		'extra-wrong': {
			text: `At most ${maxExtraWrong} more wrong answers than live`,
			value: `${shown.wrongTotal} wrong, live had ${live.wrongTotal}`
		}
	};
	const rules = shown.rules.map(({ id, held }) => ({ id, ...lines[id], held }));
	// The live version has no rule against itself, so its third line is the number to reach.
	if (version === 'live') {
		rules.push({
			id: 'extra-wrong',
			text: 'The score to beat',
			value: `${shown.rightTotal} of ${summary.answers} right`,
			held: true
		});
	}

	const causes: Record<RuleId, string> = {
		'false-claims': `claimed proof that does not exist ${plural(shown.falseClaims, 'time')}`,
		quotes: `showed ${plural(shown.missingQuotes, 'quote')} that the source does not hold`,
		'extra-wrong': `gave ${shown.wrongTotal} wrong answers and live gave ${live.wrongTotal}`
	};
	const broken = shown.rules.find(({ held }) => !held)?.id;
	let reason: string;
	if (version === 'live') {
		reason = broken
			? `This version answers on /match today. It breaks a rule itself: it ${causes[broken]}.`
			: 'This version answers on /match today. A candidate has to match it.';
	} else if (broken) {
		const limit =
			broken === 'extra-wrong'
				? `The rules allow ${maxExtraWrong} more.`
				: 'One is enough to stop it.';
		reason = `The cheaper model ${causes[broken]}. ${limit}`;
	} else {
		reason = 'The cheaper model kept every rule.';
	}

	const tone = version === 'live' ? 'live' : summary.outcome;

	return {
		balls,
		gateY,
		height: rows * (pitch + step) + 130,
		totalMs: Math.max(...balls.map(({ delayMs, fallMs }) => delayMs + fallMs)),
		tone,
		headline: { live: 'Live now.', ships: 'Ships.', blocked: 'Blocked.' }[tone],
		reason,
		rules
	};
}
