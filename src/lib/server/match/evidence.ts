import type { EvidenceTier } from '$lib/data/portfolio-content';
import type { Verdict } from '$lib/types/match';

export interface EvidenceChunk {
	id: number;
	text: string;
	title: string;
	tier: EvidenceTier;
}

export interface ProposedVerdict {
	verdict: Verdict;
	chunkId: number | null;
	quote: string | null;
	reason: string;
}

export interface CheckedVerdict {
	verdict: Verdict;
	quote: string | null;
	evidenceTitle: string | null;
	reason: string;
}

// Shorter quotes, such as a bare skill name, prove nothing about a requirement.
const MIN_QUOTE_CHARS = 20;
const MIN_QUOTE_WORDS = 4;

const UNSUPPORTED_REASON = 'No quote from the knowledge base supports this requirement.';

// Maps curly quotes and dashes to plain ones. It swaps one character for one character,
// so a position in the result is the same position in `text`.
function plainMarks(text: string): string {
	return text
		.replace(/[\u2018-\u201B]/g, "'")
		.replace(/[\u201C-\u201F]/g, '"')
		.replace(/[\u2010-\u2015\u2212]/g, '-');
}

// Returns the part of `text` that the quote points at. Whitespace runs, curly quotes
// and dashes may differ, everything else has to be exact.
function findQuote(text: string, quote: string): string | null {
	const words = plainMarks(quote).trim().split(/\s+/);
	if (words.length < MIN_QUOTE_WORDS || words.join(' ').length < MIN_QUOTE_CHARS) return null;

	const pattern = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
	const match = new RegExp(pattern).exec(plainMarks(text));
	return match && text.slice(match.index, match.index + match[0].length);
}

export function checkVerdict(
	proposed: ProposedVerdict,
	seen: ReadonlyMap<number, EvidenceChunk>
): CheckedVerdict {
	const unsupported = { verdict: 'breaks' as const, quote: null, evidenceTitle: null };

	if (proposed.verdict === 'breaks') return { ...unsupported, reason: proposed.reason };

	const chunk = proposed.chunkId === null ? undefined : seen.get(proposed.chunkId);
	const quote = chunk && proposed.quote !== null ? findQuote(chunk.text, proposed.quote) : null;
	if (!chunk || quote === null) return { ...unsupported, reason: UNSUPPORTED_REASON };

	return {
		verdict: chunk.tier === 'work' ? proposed.verdict : 'thin',
		quote,
		evidenceTitle: chunk.title,
		reason: proposed.reason
	};
}
