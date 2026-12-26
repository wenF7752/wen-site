// One match run: reserve, extract the requirements, judge each of them, settle.
// The spend bound of budget.ts holds only because every limit is enforced, here and in steps.ts.

import { APICallError, type LanguageModelUsage } from 'ai';
import { env } from '$env/dynamic/private';
import type { MatchEvent, StepKind } from '$lib/types/match';
import { CHAT_PROVIDER_OPTIONS, createChatModel } from '../chat-model';
import { LogSafeError } from '../log-safe';
import {
	costMicros,
	extractWorstCaseMicros,
	judgeWorstCaseMicros,
	reserveRun,
	settleRun
} from './budget';
import { checkVerdict, type EvidenceChunk } from './evidence';
import { searchEvidence } from './retrieval';
import {
	extractRequirements,
	firstHits,
	proposeVerdict,
	type Requirement,
	type StepContext
} from './steps';

// With the time limits of reserve and settle in budget.ts, this stays below the 60 s limit
// of the route, so a slow run still sends its closing event.
const DEADLINE_MS = 50_000;

type EventBody<E = MatchEvent> = E extends MatchEvent ? Omit<E, 'at'> : never;

type Run = ReturnType<typeof createRun>;

// A provider error holds the whole prompt, so a message is logged only where it is safe: that
// of a LogSafeError, and any from reserve and settle, which carry no visitor data.
function logFailure(stage: string, err: unknown) {
	const name = err instanceof Error ? err.name : 'unknown';
	const status = APICallError.isInstance(err) ? err.statusCode : '';
	const isSafe = err instanceof LogSafeError || stage === 'reserve' || stage === 'settle';
	const message = isSafe && err instanceof Error ? err.message : '';
	console.error(`[match] ${stage} failed:`, name, status, message);
}

// The database errors of budget.ts and retrieval.ts start with "Supabase".
const isDatabaseError = (err: unknown) =>
	err instanceof Error && err.message.startsWith('Supabase');

function createReporter(emit: (event: MatchEvent) => void) {
	const started = Date.now();
	let steps = 0;

	function send(body: EventBody) {
		try {
			emit({ ...body, at: Date.now() - started });
		} catch (err) {
			// The visitor may be gone, and the run still has to settle.
			logFailure('emit', err);
		}
	}

	async function step<T>(
		kind: StepKind,
		label: string,
		requirementId: string | null,
		work: () => Promise<T>
	): Promise<T> {
		const id = `s${++steps}`;
		send({ type: 'step-start', id, kind, label, requirementId });
		try {
			return await work();
		} finally {
			send({ type: 'step-end', id });
		}
	}

	return { send, step };
}

function createRun(apiKey: string, signal: AbortSignal, report: ReturnType<typeof createReporter>) {
	const stopped = new Promise<never>((_, reject) => {
		signal.addEventListener('abort', () => reject(signal.reason), { once: true });
	});
	stopped.catch(() => {});

	return {
		model: createChatModel(apiKey),
		signal,
		report,
		spentMicros: 0,
		// Set when a database error leaves a requirement without a verdict.
		databaseFailed: false,
		// Rejects as soon as the run stops, also when the work does not react to the signal.
		async untilStopped<T>(work: () => PromiseLike<T>): Promise<T> {
			signal.throwIfAborted();
			return Promise.race([work(), stopped]);
		}
	};
}

// The cost of one unit of work, the extraction or one judge. A call whose usage stays
// unknown, because it failed or was stopped, makes the unit cost its worst case.
function createMeter(run: Run, worstMicros: number) {
	let calls = 0;
	let known = 0;
	let micros = 0;

	return {
		async call<T extends { usage: LanguageModelUsage }>(request: () => PromiseLike<T>) {
			const result = await run.untilStopped(() => {
				calls++;
				return request();
			});
			const cost = costMicros(result.usage);
			if (cost !== null) {
				known++;
				micros += cost;
			}
			return result;
		},
		charge() {
			run.spentMicros += known === calls ? micros : worstMicros;
		}
	};
}

// Runs one unit of work, the extraction or one judge, and charges it also when it fails.
async function metered<T>(
	run: Run,
	worstMicros: number,
	work: (context: StepContext) => Promise<T>
): Promise<T> {
	const meter = createMeter(run, worstMicros);
	try {
		return await work({
			model: run.model,
			providerOptions: CHAT_PROVIDER_OPTIONS,
			signal: run.signal,
			call: meter.call
		});
	} finally {
		meter.charge();
	}
}

// True when the requirement got a verdict.
async function judge(run: Run, requirement: Requirement, hits: EvidenceChunk[]) {
	const { id, label, queries } = requirement;

	try {
		return await run.report.step('judge', `Judge: ${label}`, id, async () => {
			const { proposed, searches, seen } = await metered(run, judgeWorstCaseMicros(), (context) =>
				proposeVerdict({ label, queries, hits }, context, (query) =>
					run.report.step('retry', `Retry: ${query}`, id, () =>
						run.untilStopped(() => searchEvidence([query], run.signal))
					)
				)
			);
			if (!proposed) {
				run.report.send({ type: 'unchecked', requirementId: id });
				return false;
			}
			const checked = await run.report.step('check', `Check the quote: ${label}`, id, async () =>
				checkVerdict(proposed, seen)
			);
			run.report.send({ type: 'verdict', requirementId: id, ...checked, searches });
			return true;
		});
	} catch (err) {
		logFailure('judge', err);
		run.databaseFailed ||= isDatabaseError(err);
		run.report.send({ type: 'unchecked', requirementId: id });
		return false;
	}
}

// Returns the event that closes the run.
async function matchRequirements(run: Run, jd: string): Promise<EventBody> {
	const extracted = await run.report.step('read', 'Read the posting', null, () =>
		metered(run, extractWorstCaseMicros(), (context) => extractRequirements(jd, context))
	);
	if (!extracted.isJobDescription) return { type: 'rejected', reason: 'not-a-jd' };

	const { requirements } = extracted;
	if (requirements.length === 0) {
		console.error('[match] extraction gave no requirement, finish reason:', extracted.finishReason);
		return { type: 'fallback', reason: 'ai' };
	}
	run.report.send({
		type: 'requirements',
		items: requirements.map(({ id, label }) => ({ id, label }))
	});

	const hits = await run.report.step('search', "Search Wen's work", null, () =>
		firstHits(requirements, (queries) =>
			run.untilStopped(() => searchEvidence(queries, run.signal))
		)
	);
	const judged = await Promise.all(
		requirements.map((requirement, i) => judge(run, requirement, hits[i]))
	);

	if (judged.includes(true)) return { type: 'end' };
	return { type: 'fallback', reason: run.databaseFailed ? 'database' : 'ai' };
}

// Never rejects: every failure becomes the closing event of the run, because a stream
// without one leaves the page waiting.
export async function runMatch({
	jd,
	signal,
	emit
}: {
	jd: string;
	signal: AbortSignal;
	emit: (event: MatchEvent) => void;
}): Promise<void> {
	const report = createReporter(emit);
	const apiKey = env.MOONSHOT_API_KEY;
	if (!apiKey) {
		console.error('[match] Missing MOONSHOT_API_KEY');
		report.send({ type: 'fallback', reason: 'ai' });
		return;
	}

	let reservation;
	try {
		reservation = await reserveRun();
	} catch (err) {
		logFailure('reserve', err);
		report.send({ type: 'fallback', reason: 'database' });
		return;
	}
	if (!reservation) {
		report.send({ type: 'fallback', reason: 'budget' });
		return;
	}

	const deadline = new AbortController();
	const timer = setTimeout(() => deadline.abort(), DEADLINE_MS);
	let run: Run | undefined;
	let closing: EventBody;
	try {
		run = createRun(apiKey, AbortSignal.any([signal, deadline.signal]), report);
		closing = await matchRequirements(run, jd);
	} catch (err) {
		logFailure('run', err);
		closing = { type: 'fallback', reason: isDatabaseError(err) ? 'database' : 'ai' };
	} finally {
		clearTimeout(timer);
	}

	// Settled before the closing event, after which the visitor may close the connection.
	try {
		await settleRun(reservation, run?.spentMicros ?? 0);
	} catch (err) {
		// The reservation stays, so the failure blocks budget and frees none.
		logFailure('settle', err);
	}
	report.send(closing);
}
