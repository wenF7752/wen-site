// Turns match events into what the page draws. It runs in the browser.

import { readLines } from '$lib/stream/lines';
import type { FallbackReason, MatchEvent, StepKind, Verdict } from '$lib/types/match';

export type RowState = 'waiting' | Verdict | 'unchecked';

export interface RowView {
	id: string;
	label: string;
	state: RowState;
	quote: string | null;
	evidenceTitle: string | null;
	reason: string | null;
	searches: string[];
}

export interface StepView {
	id: string;
	kind: StepKind;
	label: string;
	// A step takes the state of its requirement, which often arrives after the step ends.
	requirementId: string | null;
	state: RowState;
	startMs: number;
	endMs: number | null;
}

export interface RunView {
	status: 'idle' | 'running' | 'done' | 'rejected' | 'fallback';
	fallbackReason: FallbackReason | null;
	rows: RowView[];
	evidenceTitles: string[];
	steps: StepView[];
	elapsedMs: number;
}

export interface TimelineLine {
	id: string;
	label: string;
	state: RowState;
	startMs: number;
	endMs: number | null;
	retries: { startMs: number; endMs: number | null }[];
}

// What stands in for the quote of a row that has none.
export const NO_QUOTE: Record<RowState, string> = {
	waiting: 'Still checking.',
	holds: '',
	thin: '',
	breaks: 'No evidence found.',
	unchecked: 'Not checked. The run ended before the agent finished this requirement.'
};

export function emptyRun(): RunView {
	return {
		status: 'idle',
		fallbackReason: null,
		rows: [],
		evidenceTitles: [],
		steps: [],
		elapsedMs: 0
	};
}

function updateRow(view: RunView, id: string, change: Partial<RowView> & { state: RowState }) {
	return {
		...view,
		rows: view.rows.map((row) => (row.id === id ? { ...row, ...change } : row)),
		steps: view.steps.map((step) =>
			step.requirementId === id ? { ...step, state: change.state } : step
		)
	};
}

export function applyEvent(view: RunView, event: MatchEvent): RunView {
	const next: RunView = { ...view, status: 'running', elapsedMs: event.at };

	switch (event.type) {
		case 'step-start': {
			const { id, kind, label, requirementId, at } = event;
			const state = view.rows.find((row) => row.id === requirementId)?.state ?? 'waiting';
			const step = { id, kind, label, requirementId, state, startMs: at, endMs: null };
			return { ...next, steps: [...view.steps, step] };
		}
		case 'step-end':
			return {
				...next,
				steps: view.steps.map((step) =>
					step.id === event.id ? { ...step, endMs: event.at } : step
				)
			};
		case 'requirements':
			return {
				...next,
				rows: event.items.map(({ id, label }) => ({
					id,
					label,
					state: 'waiting',
					quote: null,
					evidenceTitle: null,
					reason: null,
					searches: []
				}))
			};
		case 'verdict': {
			const { requirementId, verdict, quote, evidenceTitle, reason, searches } = event;
			const change = { state: verdict, quote, evidenceTitle, reason, searches };
			const isNewTitle = evidenceTitle !== null && !view.evidenceTitles.includes(evidenceTitle);
			return {
				...updateRow(next, requirementId, change),
				evidenceTitles: isNewTitle ? [...view.evidenceTitles, evidenceTitle] : view.evidenceTitles
			};
		}
		case 'unchecked':
			return updateRow(next, event.requirementId, { state: 'unchecked' });
		case 'rejected':
			return { ...next, status: 'rejected' };
		case 'fallback':
			return { ...next, status: 'fallback', fallbackReason: event.reason };
		case 'end':
			return { ...next, status: 'done' };
	}
}

// Finishes a run whose stream stopped early: the reached verdicts stay and the other rows are not
// checked. A run without a verdict has nothing to keep.
export function closeCutRun(view: RunView): RunView | null {
	if (view.rows.every(({ state }) => state === 'waiting' || state === 'unchecked')) return null;
	const at = view.elapsedMs;
	const marked = view.rows
		.filter(({ state }) => state === 'waiting')
		.reduce((next, { id }) => applyEvent(next, { type: 'unchecked', at, requirementId: id }), view);
	return applyEvent(marked, { type: 'end', at });
}

const HEADLINE_WORDS: { verdict: Verdict; one: string; many: string }[] = [
	{ verdict: 'holds', one: 'holds', many: 'hold' },
	{ verdict: 'thin', one: 'is thin', many: 'are thin' },
	{ verdict: 'breaks', one: 'breaks', many: 'break' }
];

export function headline(view: RunView): { verdict: Verdict; text: string }[] {
	return HEADLINE_WORDS.flatMap(({ verdict, one, many }) => {
		const count = view.rows.filter((row) => row.state === verdict).length;
		return count === 0 ? [] : [{ verdict, text: `${count} ${count === 1 ? one : many}.` }];
	});
}

// One line for the read step, one for the search and one per judged requirement. A retry is part of
// its requirement's line, and the quote checks are too short to draw.
export function timeline(view: RunView): TimelineLine[] {
	return view.steps
		.filter(({ kind }) => kind === 'read' || kind === 'search' || kind === 'judge')
		.map(({ id, kind, label, requirementId, state, startMs, endMs }) => ({
			id,
			label: kind === 'judge' ? label.replace(/^Judge: /, '') : label,
			state,
			startMs,
			endMs,
			retries: view.steps
				.filter((step) => step.kind === 'retry' && step.requirementId === requirementId)
				.map(({ startMs, endMs }) => ({ startMs, endMs }))
		}));
}

const DRAFT_SECTIONS: { verdict: Verdict; title: string }[] = [
	{ verdict: 'holds', title: 'Shown by your work:' },
	{ verdict: 'thin', title: 'Thin evidence:' },
	{ verdict: 'breaks', title: 'No evidence found:' }
];

// Keeps the draft inside the body limit of `emailSendSchema`.
const MAX_DRAFT_CHARS = 3999;

export function buildDraft(view: RunView, contact: { name: string; company: string }): string {
	const name = contact.name.trim();
	const company = contact.company.trim();
	const sender = name
		? `I am ${name}${company && ` from ${company}`}. `
		: company && `I am writing from ${company}. `;

	const findings = DRAFT_SECTIONS.map(({ verdict, title }) => {
		const items = view.rows.filter((row) => row.state === verdict).map((row) => `- ${row.label}`);
		return items.length === 0 ? '' : [title, ...items].join('\n');
	});

	return [
		'Hi Wen,',
		`${sender}I checked a job description against your work on wenfang.dev.`,
		...findings,
		'Could we talk about this role?',
		name
	]
		.filter(Boolean)
		.join('\n\n')
		.slice(0, MAX_DRAFT_CHARS);
}

type Check = (value: unknown) => boolean;

const isString: Check = (value) => typeof value === 'string';
const isNullableString: Check = (value) => value === null || isString(value);
const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isOneOf =
	(...allowed: unknown[]): Check =>
	(value) =>
		allowed.includes(value);
const isListOf =
	(check: Check): Check =>
	(value) =>
		Array.isArray(value) && value.every(check);

// The fields of each event beside `type` and `at`. They match `matchEventSchema`, which the page
// does not import so that the validation library stays out of its bundle.
const EVENT_FIELDS: Record<MatchEvent['type'], Record<string, Check>> = {
	'step-start': {
		id: isString,
		kind: isOneOf('read', 'search', 'retry', 'judge', 'check'),
		label: isString,
		requirementId: isNullableString
	},
	'step-end': { id: isString },
	requirements: {
		items: isListOf((item) => isRecord(item) && isString(item.id) && isString(item.label))
	},
	verdict: {
		requirementId: isString,
		verdict: isOneOf('holds', 'thin', 'breaks'),
		quote: isNullableString,
		evidenceTitle: isNullableString,
		reason: isString,
		searches: isListOf(isString)
	},
	unchecked: { requirementId: isString },
	rejected: { reason: isOneOf('not-a-jd') },
	fallback: { reason: isOneOf('budget', 'ai', 'database') },
	end: {}
};

function isMatchEvent(value: unknown): value is MatchEvent {
	if (!isRecord(value) || !Number.isFinite(value.at)) return false;
	const { type } = value;
	if (typeof type !== 'string' || !Object.hasOwn(EVENT_FIELDS, type)) return false;
	const fields = Object.entries(EVENT_FIELDS[type as MatchEvent['type']]);
	return fields.every(([field, check]) => check(value[field]));
}

function parseEvent(line: string): MatchEvent {
	const value: unknown = JSON.parse(line);
	if (!isMatchEvent(value)) throw new Error('The run has a line that is not a match event.');
	return value;
}

function closesRun({ type }: MatchEvent): boolean {
	return type === 'end' || type === 'rejected' || type === 'fallback';
}

export async function* readRun(response: Response): AsyncIterable<MatchEvent> {
	for await (const line of readLines(response)) {
		const event = parseEvent(line);
		yield event;
		if (closesRun(event)) return;
	}
	throw new Error('The run ended without a closing event.');
}

export function parseRecording(source: string): MatchEvent[] {
	return source
		.split('\n')
		.filter((line) => line.trim())
		.map(parseEvent);
}

// The replay shortens long waits. The events keep their recorded times.
const MAX_WAIT_MS = 450;
// Reading the posting is the longest wait of a run, so the replay lets it last longer.
const MAX_READ_WAIT_MS = 1400;

export async function* replayDemo(source: string, instant: boolean): AsyncIterable<MatchEvent> {
	let previous = 0;
	let readStepId: string | null = null;
	for (const event of parseRecording(source)) {
		if (event.type === 'step-start' && event.kind === 'read') readStepId = event.id;
		const endsRead = event.type === 'step-end' && event.id === readStepId;
		const wait = Math.min(event.at - previous, endsRead ? MAX_READ_WAIT_MS : MAX_WAIT_MS);
		// Events of the same millisecond arrive together.
		if (!instant && wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
		previous = event.at;
		yield event;
	}
}
