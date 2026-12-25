// `freeze` fixes what both versions judge. It reads the requirements of each labelled posting,
// gives each label one of them, runs the first search and writes questions.json.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHAT_PROVIDER_OPTIONS, createChatModel } from '$lib/server/chat-model';
import { extractWorstCaseMicros } from '$lib/server/match/budget';
import type { EvidenceChunk } from '$lib/server/match/evidence';
import { searchEvidence } from '$lib/server/match/retrieval';
import {
	extractRequirements,
	firstHits,
	type CallModel,
	type Requirement,
	type StepContext
} from '$lib/server/match/steps';
import type { Verdict } from '$lib/types/match';
import { openLedger, versionCostMicros, type Ledger } from './spend';

const MAX_EXTRACTIONS = 5;

/** One entry of evals/cases.json. */
export interface LabelledCase {
	name: string;
	jd: string;
	expected: { pattern: string; allowed: Verdict[]; no_evidence: boolean }[];
}

export interface Question {
	id: string; // "{case name}/{position}"
	label: string; // the requirement text the judge gets
	expected: Verdict;
	noEvidence: boolean;
	queries: string[];
	hits: EvidenceChunk[];
}

// The model words its own requirement labels, so a label of a case is found by pattern.
// In label order, each pattern takes the first requirement that no earlier one took.
function assign({ expected }: LabelledCase, requirements: Requirement[]) {
	const free = [...requirements];
	return expected.map(({ pattern }) => {
		const regex = new RegExp(pattern, 'i');
		const i = free.findIndex(({ label }) => regex.test(label));
		return i < 0 ? undefined : free.splice(i, 1)[0];
	});
}

// Extracts until every label of the case has a requirement of its own, and returns them
// in label order.
async function labelledRequirements(
	posting: LabelledCase,
	context: Omit<StepContext, 'call' | 'signal'>,
	ledger: Ledger
): Promise<Requirement[]> {
	const call: CallModel = async (request) => {
		const worst = extractWorstCaseMicros();
		const hold = ledger.reserve(`extract ${posting.name}`, worst);
		// A call that throws has no usage, so it costs its worst case.
		let micros = worst;
		try {
			const result = await request();
			micros = versionCostMicros.live(result.usage) ?? worst;
			return result;
		} finally {
			hold.charge(micros);
		}
	};
	const { signal } = new AbortController();

	let unmatched: string[] = [];
	for (let attempt = 1; attempt <= MAX_EXTRACTIONS; attempt++) {
		const { requirements } = await extractRequirements(posting.jd, { ...context, signal, call });
		const assigned = assign(posting, requirements);
		if (assigned.every((requirement) => requirement !== undefined)) return assigned;
		unmatched = posting.expected.filter((_, i) => !assigned[i]).map(({ pattern }) => pattern);
	}
	throw new Error(
		`${posting.name}: after ${MAX_EXTRACTIONS} extractions, no requirement for ${unmatched.join(', ')}`
	);
}

export async function freeze({
	cases,
	context,
	search,
	ledger
}: {
	cases: LabelledCase[];
	context: Omit<StepContext, 'call' | 'signal'>;
	search: (queries: string[]) => Promise<EvidenceChunk[][]>;
	ledger: Ledger;
}): Promise<Question[]> {
	const questions: Question[] = [];
	for (const posting of cases) {
		const requirements = await labelledRequirements(posting, context, ledger);
		const hits = await firstHits(requirements, search);
		questions.push(
			...posting.expected.map(({ allowed, no_evidence }, i) => ({
				id: `${posting.name}/${i + 1}`,
				label: requirements[i].label,
				expected: allowed[0],
				noEvidence: no_evidence,
				queries: requirements[i].queries,
				hits: hits[i]
			}))
		);
	}
	return questions;
}

export async function main(args: string[]): Promise<void> {
	// Everything here is checked before the first paid call.
	if (args.length > 0) throw new Error(`freeze takes no arguments, got: ${args.join(' ')}`);
	const out = join(import.meta.dirname, 'questions.json');
	if (existsSync(out)) throw new Error(`${out} exists. Delete it to freeze again.`);
	const apiKey = process.env.MOONSHOT_API_KEY;
	if (!apiKey) throw new Error('Missing MOONSHOT_API_KEY');
	const cases: LabelledCase[] = JSON.parse(
		readFileSync(join(import.meta.dirname, '../cases.json'), 'utf8')
	);

	const questions = await freeze({
		cases,
		context: { model: createChatModel(apiKey), providerOptions: CHAT_PROVIDER_OPTIONS },
		search: (queries) => searchEvidence(queries, new AbortController().signal),
		ledger: openLedger(join(import.meta.dirname, 'spend.ndjson'))
	});
	writeFileSync(out, `${JSON.stringify(questions, null, '\t')}\n`, { flag: 'wx' });

	// One line per pair, to read for a requirement that only shares a keyword with its label.
	const patterns = cases.flatMap(({ expected }) => expected.map(({ pattern }) => pattern));
	questions.forEach(({ id, label }, i) => console.log(`${id}  ${patterns[i]}  ->  ${label}`));
}
