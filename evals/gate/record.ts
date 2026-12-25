// `record` judges every frozen question several times with one version and writes each answer
// as a line. A later start adds only the lines that are still missing.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createOpenAI } from '@ai-sdk/openai';
import { APICallError } from 'ai';
import { CHAT_PROVIDER_OPTIONS, createChatModel } from '$lib/server/chat-model';
import { judgeWorstCaseMicros } from '$lib/server/match/budget';
import { checkVerdict, type EvidenceChunk, type ProposedVerdict } from '$lib/server/match/evidence';
import { searchEvidence } from '$lib/server/match/retrieval';
import { proposeVerdict, type CallModel, type StepContext } from '$lib/server/match/steps';
import type { Verdict } from '$lib/types/match';
import type { Question } from './freeze';
import { openLedger, versionCostMicros, type Ledger } from './spend';

const PARALLEL = 5;
const MAX_ATTEMPTS = 3;
// The wait grows with each failed attempt, for a provider that limits the call rate.
const RETRY_WAIT_MS = 5000;
// The deadline of a whole live run, so no judgement gets less time here than on the site.
const JUDGE_TIMEOUT_MS = 50_000;

// What has to be committed before a model is asked.
const RULE_FILES = ['evals/gate_rules.py', 'evals/gate/questions.json', 'evals/cases.json'];
// The code that shapes an answer. Both versions have to be recorded with the same one.
const JUDGE_FILES = [
	'src/lib/server/match/steps.ts',
	'src/lib/server/match/evidence.ts',
	'src/lib/server/match/budget.ts',
	'src/lib/server/match/retrieval.ts',
	'src/lib/server/chat-model.ts',
	'evals/gate/record.ts'
];

export type Version = 'live' | 'candidate';

export interface ResultLine {
	question: string;
	run: number; // from 1
	version: Version;
	model: string;
	verdict: Verdict | null; // shown verdict, null: the model gave none, which counts as wrong
	quote: string | null;
	evidenceTitle: string | null;
	reason: string;
	quotedText: string | null; // text of the quoted chunk
	proposed: ProposedVerdict | null; // raw answer, before checkVerdict
	firstChunks: number[];
	seenChunks: number[]; // first hits plus a second search
	searches: string[];
	errors: string[]; // name and status of each failed attempt
	micros: number;
	ms: number;
	at: string; // ISO time
	rulesCommit: string;
	judgeHash: string;
}

// A warning means the provider dropped a setting, so the versions would differ in more
// than the model. It ends the whole run.
class ProviderWarningError extends Error {
	override name = 'ProviderWarningError';
}

// Returns the last commit of the rule files, and throws when one of them differs from HEAD.
function rulesCommit(repo: string): string {
	const git = (...args: string[]) =>
		execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();

	for (const file of RULE_FILES) {
		let committed = false;
		try {
			committed = git('rev-parse', `HEAD:${file}`) === git('hash-object', file);
		} catch {
			// Git fails for a file that HEAD or the folder does not hold.
		}
		if (!committed) throw new Error(`${file} differs from the committed version`);
	}
	return git('log', '-1', '--format=%H', '--', ...RULE_FILES);
}

function hashJudgeCode(): string {
	const hash = createHash('sha256');
	for (const file of JUDGE_FILES) {
		hash.update(file).update(readFileSync(join(import.meta.dirname, '../..', file)));
	}
	return hash.digest('hex');
}

function recordedPairs(file: string): Set<string> {
	if (!existsSync(file)) return new Set();
	const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
	return new Set(
		lines.map((line) => {
			const { question, run } = JSON.parse(line) as ResultLine;
			return `${question} ${run}`;
		})
	);
}

// Name and status only: a provider error holds the whole prompt.
function describeFailure(err: unknown): string {
	const name = err instanceof Error ? err.name : 'unknown';
	return APICallError.isInstance(err) ? `${name} ${err.statusCode}` : name;
}

export async function record({
	version,
	questions,
	runs,
	context,
	search,
	ledger,
	repo,
	out
}: {
	version: Version;
	questions: Question[];
	runs: number;
	context: Omit<StepContext, 'call' | 'signal'>;
	search: (queries: string[], signal: AbortSignal) => Promise<EvidenceChunk[][]>;
	ledger: Ledger;
	repo: string; // git root with the committed rule files
	out: string; // results file, only missing (question, run) pairs are added
}): Promise<{ added: number; missing: number }> {
	const commit = rulesCommit(repo);
	const judgeHash = hashJudgeCode();
	const model = typeof context.model === 'string' ? context.model : context.model.modelId;

	const done = recordedPairs(out);
	const queue = questions
		.flatMap((question) => Array.from({ length: runs }, (_, i) => ({ question, run: i + 1 })))
		.filter(({ question, run }) => !done.has(`${question.id} ${run}`));
	const wanted = queue.length;
	mkdirSync(dirname(out), { recursive: true });

	let added = 0;
	// Set by the error that ends the run. Running judgements finish, and no new call starts.
	let stop: { error: unknown } | undefined;

	// One attempt at a judgement. It is charged also when it fails, and a call without a
	// known usage makes it cost its worst case, as on the site.
	async function attempt(question: Question, what: string) {
		const worst = judgeWorstCaseMicros();
		const hold = ledger.reserve(what, worst);
		let calls = 0;
		let known = 0;
		let micros = 0;
		const call: CallModel = async (request) => {
			calls++;
			const result = await request();
			const cost = versionCostMicros[version](result.usage);
			if (cost !== null) {
				known++;
				micros += cost;
			}
			if (result.warnings?.length) {
				throw new ProviderWarningError(`Provider warning: ${JSON.stringify(result.warnings)}`);
			}
			return result;
		};

		const signal = AbortSignal.timeout(JUDGE_TIMEOUT_MS);
		let outcome;
		try {
			const proposal = await proposeVerdict(question, { ...context, signal, call }, (query) =>
				search([query], signal)
			);
			outcome = { proposal };
		} catch (error) {
			outcome = { error };
		}
		const charged = known === calls ? micros : worst;
		// Outside the try: a charge that cannot be written must not lead to another paid call.
		hold.charge(charged);
		return { ...outcome, micros: charged };
	}

	async function judge({ question, run }: { question: Question; run: number }) {
		const what = `judge ${basename(out, '.ndjson')} ${question.id} run ${run}`;
		const errors: string[] = [];
		let micros = 0;

		while (!stop) {
			const started = Date.now();
			const outcome = await attempt(question, what);
			micros += outcome.micros;

			if ('error' in outcome) {
				if (outcome.error instanceof ProviderWarningError) throw outcome.error;
				errors.push(describeFailure(outcome.error));
				if (errors.length === MAX_ATTEMPTS) {
					console.error(`${what} stays missing:`, errors.join(', '));
					return;
				}
				await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS * errors.length));
				continue;
			}

			const { proposed, searches, seen } = outcome.proposal;
			const checked = proposed && checkVerdict(proposed, seen);
			const line: ResultLine = {
				question: question.id,
				run,
				version,
				model,
				verdict: checked?.verdict ?? null,
				quote: checked?.quote ?? null,
				evidenceTitle: checked?.evidenceTitle ?? null,
				reason: checked?.reason ?? '',
				// A checked quote always comes from the chunk that the answer names.
				quotedText: checked?.quote ? seen.get(proposed!.chunkId!)!.text : null,
				proposed,
				firstChunks: question.hits.map((chunk) => chunk.id),
				seenChunks: [...seen.keys()],
				searches,
				errors,
				micros,
				ms: Date.now() - started,
				at: new Date().toISOString(),
				rulesCommit: commit,
				judgeHash
			};
			appendFileSync(out, `${JSON.stringify(line)}\n`);
			added++;
			return;
		}
	}

	await Promise.all(
		Array.from({ length: PARALLEL }, async () => {
			for (let pair; !stop && (pair = queue.shift()); ) {
				await judge(pair).catch((error) => (stop ??= { error }));
			}
		})
	);
	if (stop) throw stop.error;
	return { added, missing: wanted - added };
}

// The model of each version and its options. The candidate needs the Responses API, and the
// installed SDK sends its reasoning effort only when forced.
function versionContext(version: Version): Omit<StepContext, 'call' | 'signal'> {
	const name = version === 'live' ? 'MOONSHOT_API_KEY' : 'OPENAI_API_KEY';
	const apiKey = process.env[name];
	if (!apiKey) throw new Error(`Missing ${name}`);
	return version === 'live'
		? { model: createChatModel(apiKey), providerOptions: CHAT_PROVIDER_OPTIONS }
		: {
				model: createOpenAI({ apiKey }).responses('gpt-6-luna'),
				providerOptions: { openai: { reasoningEffort: 'low', forceReasoning: true } }
			};
}

export async function main(args: string[]): Promise<void> {
	// Everything here is checked before the first paid call.
	const [command] = args;
	if (args.length !== 1 || !['live', 'candidate', 'mongodb'].includes(command)) {
		throw new Error(`record takes live, candidate or mongodb, got: ${args.join(' ')}`);
	}
	const version: Version = command === 'candidate' ? 'candidate' : 'live';
	const context = versionContext(version);
	// The second search of a judgement embeds its query, for both versions.
	if (!process.env.OPENAI_API_KEY) throw new Error('Missing OPENAI_API_KEY');

	let questions: Question[] = JSON.parse(
		readFileSync(join(import.meta.dirname, 'questions.json'), 'utf8')
	);
	if (command === 'mongodb') {
		questions = questions.filter(({ label }) => /mongo/i.test(label));
		if (questions.length !== 1) throw new Error(`${questions.length} MongoDB questions, not 1`);
	}
	const ledger = openLedger(join(import.meta.dirname, 'spend.ndjson'));

	const { added, missing } = await record({
		version,
		questions,
		runs: command === 'mongodb' ? 20 : 5,
		context,
		search: searchEvidence,
		ledger,
		repo: join(import.meta.dirname, '../..'),
		out: join(import.meta.dirname, 'results', `${command}.ndjson`)
	});
	console.log(`added ${added}, missing ${missing}, spent ${ledger.total()} micros`);
	if (missing > 0) console.log('Run the same command again to fill the missing judgements.');
}
