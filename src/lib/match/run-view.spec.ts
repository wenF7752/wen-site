import { afterEach, describe, expect, it, vi } from 'vitest';
import { emailSendSchema } from '$lib/types/email-schemas';
import type { MatchEvent } from '$lib/types/match';
import { matchEventSchema } from '$lib/types/match-schemas';
import {
	applyEvent,
	buildDraft,
	closeCutRun,
	emptyRun,
	headline,
	parseRecording,
	readRun,
	replayDemo,
	timeline
} from './run-view';

function verdict(
	requirementId: string,
	result: 'holds' | 'thin' | 'breaks',
	title: string | null
): MatchEvent {
	return {
		type: 'verdict',
		at: 40,
		requirementId,
		verdict: result,
		quote: title && `Quote for ${requirementId}`,
		evidenceTitle: title,
		reason: `Reason ${requirementId}`,
		searches: [`query ${requirementId}`]
	};
}

const labels = ['Retrieval', 'Evaluation', 'Python – “production”', 'Kubernetes', 'Terraform'];

const events: MatchEvent[] = [
	{ type: 'step-start', at: 0, id: 's1', kind: 'read', label: 'Read', requirementId: null },
	{ type: 'step-end', at: 10, id: 's1' },
	{ type: 'requirements', at: 10, items: labels.map((label, i) => ({ id: `r${i + 1}`, label })) },
	{ type: 'step-start', at: 20, id: 's2', kind: 'judge', label: 'Judge', requirementId: 'r1' },
	{ type: 'step-start', at: 20, id: 's3', kind: 'retry', label: 'Retry', requirementId: 'r4' },
	{ type: 'step-end', at: 30, id: 's2' },
	verdict('r1', 'holds', 'RAG assistant'),
	verdict('r2', 'holds', 'RAG assistant'),
	verdict('r3', 'thin', 'Skills list'),
	verdict('r4', 'breaks', null),
	{ type: 'unchecked', at: 45, requirementId: 'r5' },
	{ type: 'end', at: 50 }
];

const ndjson = events.map((event) => JSON.stringify(event)).join('\n') + '\n';
const finished = events.reduce(applyEvent, emptyRun());

function chunked(text: string, size: number): Response {
	const bytes = new TextEncoder().encode(text);
	return new Response(
		new ReadableStream({
			start(controller) {
				for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
				controller.close();
			}
		})
	);
}

async function collect(source: AsyncIterable<MatchEvent>): Promise<MatchEvent[]> {
	const received: MatchEvent[] = [];
	for await (const event of source) received.push(event);
	return received;
}

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('applyEvent', () => {
	it('builds rows, evidence titles and steps', () => {
		expect(finished.status).toBe('done');
		expect(finished.elapsedMs).toBe(50);
		expect(finished.rows.map((row) => row.state)).toEqual([
			'holds',
			'holds',
			'thin',
			'breaks',
			'unchecked'
		]);
		expect(finished.rows[0]).toEqual({
			id: 'r1',
			label: 'Retrieval',
			state: 'holds',
			quote: 'Quote for r1',
			evidenceTitle: 'RAG assistant',
			reason: 'Reason r1',
			searches: ['query r1']
		});
		expect(finished.evidenceTitles).toEqual(['RAG assistant', 'Skills list']);
		expect(
			finished.steps.map(({ id, state, startMs, endMs }) => [id, state, startMs, endMs])
		).toEqual([
			['s1', 'waiting', 0, 10],
			['s2', 'holds', 20, 30],
			['s3', 'breaks', 20, null]
		]);
	});

	it('does not change the view it gets', () => {
		const before = emptyRun();
		applyEvent(before, events[0]);
		expect(before).toEqual(emptyRun());
	});

	it('records how a run closes without verdicts', () => {
		const fallback = applyEvent(emptyRun(), { type: 'fallback', at: 1, reason: 'budget' });
		expect(fallback).toMatchObject({ status: 'fallback', fallbackReason: 'budget' });
		const rejected = applyEvent(emptyRun(), { type: 'rejected', at: 1, reason: 'not-a-jd' });
		expect(rejected.status).toBe('rejected');
	});
});

describe('closeCutRun', () => {
	// The events up to the first verdict.
	const cut = events.slice(0, 7).reduce(applyEvent, emptyRun());

	it('keeps the verdicts and marks the other rows as not checked', () => {
		const closed = closeCutRun(cut);
		expect(closed).toMatchObject({ status: 'done', elapsedMs: 40 });
		expect(closed?.rows.map((row) => row.state)).toEqual([
			'holds',
			'unchecked',
			'unchecked',
			'unchecked',
			'unchecked'
		]);
	});

	it('gives nothing for a run without a verdict', () => {
		const noVerdict = events.slice(0, 6).reduce(applyEvent, emptyRun());
		expect(closeCutRun(noVerdict)).toBeNull();
		expect(
			closeCutRun(applyEvent(noVerdict, { type: 'unchecked', at: 45, requirementId: 'r5' }))
		).toBeNull();
		expect(closeCutRun(emptyRun())).toBeNull();
	});
});

describe('headline', () => {
	const text = (view: typeof finished) =>
		headline(view)
			.map((part) => part.text)
			.join(' ');

	it('counts verdicts, without unchecked rows or a score', () => {
		expect(text(finished)).toBe('2 hold. 1 is thin. 1 breaks.');
		expect(text(finished)).not.toContain('%');
	});

	it('leaves out a zero count and follows the number', () => {
		const rows = (state: 'holds' | 'thin' | 'breaks', count: number) => ({
			...finished,
			rows: Array.from({ length: count }, () => ({ ...finished.rows[0], state }))
		});
		expect(text(rows('holds', 1))).toBe('1 holds.');
		expect(text(rows('thin', 2))).toBe('2 are thin.');
		expect(text(rows('breaks', 2))).toBe('2 break.');
		expect(text(emptyRun())).toBe('');
	});
});

describe('buildDraft', () => {
	const contact = { name: 'Ada', company: 'Acme' };

	it('names gaps and thin items', () => {
		const draft = buildDraft(finished, contact);
		expect(draft).toContain('I am Ada from Acme.');
		expect(draft).toContain('Thin evidence:\n- Python – “production”');
		expect(draft).toContain('No evidence found:\n- Kubernetes');
		expect(draft).not.toContain('Terraform');
	});

	it('passes the email body rules with long labels and no contact', () => {
		const long = {
			...finished,
			rows: finished.rows.map((row) => ({ ...row, label: 'x'.repeat(2000) }))
		};
		for (const view of [long, emptyRun()]) {
			const body = buildDraft(view, { name: '', company: '' });
			expect(body.length).toBeLessThan(4000);
			expect(
				emailSendSchema.safeParse({ ...contact, email: 'ada@acme.com', intent: 'Role', body })
					.success
			).toBe(true);
		}
	});
});

describe('event lines', () => {
	const at = 1;
	const start = { type: 'step-start', at, id: 's1', kind: 'read', label: 'R', requirementId: null };
	const judged = verdict('r1', 'holds', 'RAG assistant');
	const items = [{ id: 'r1', label: 'Retrieval' }];

	it.each([
		['step-start without a requirement', start],
		['step-start of a requirement', { ...start, kind: 'judge', requirementId: 'r1' }],
		['step-end', { type: 'step-end', at, id: 's1' }],
		['requirements', { type: 'requirements', at, items }],
		['verdict', judged],
		['verdict without a quote', verdict('r1', 'breaks', null)],
		['unchecked', { type: 'unchecked', at, requirementId: 'r1' }],
		['rejected', { type: 'rejected', at, reason: 'not-a-jd' }],
		['fallback', { type: 'fallback', at, reason: 'database' }],
		['end', { type: 'end', at }]
	])('accepts %s, as the schema does', (_name, event) => {
		const line = JSON.stringify(event);
		expect(parseRecording(line)).toEqual([event]);
		expect(matchEventSchema.safeParse(JSON.parse(line)).success).toBe(true);
	});

	it.each([
		['a missing `at`', { type: 'end' }],
		['`at` as text', { type: 'end', at: '1' }],
		['an unknown type', { type: 'score', at }],
		['an unknown verdict', { ...judged, verdict: 'maybe' }],
		['a missing quote', { ...judged, quote: undefined }],
		['an item without a label', { type: 'requirements', at, items: [{ id: 'r1' }] }],
		['a number in the searches', { ...judged, searches: ['query', 2] }],
		['another reason', { type: 'fallback', at, reason: 'other' }],
		['null', null],
		['a bare number', 5]
	])('refuses %s, as the schema does', (_name, event) => {
		const line = JSON.stringify(event);
		expect(() => parseRecording(line)).toThrow('not a match event');
		expect(matchEventSchema.safeParse(JSON.parse(line)).success).toBe(false);
	});
});

describe('readRun', () => {
	it('joins events split across chunks', async () => {
		await expect(collect(readRun(chunked(ndjson, 7)))).resolves.toEqual(events);
	});

	it('accepts a closing event without a final newline', async () => {
		await expect(collect(readRun(chunked(ndjson.trimEnd(), 100)))).resolves.toEqual(events);
	});

	it.each([
		['no closing event', ndjson.split('\n').slice(0, -2).join('\n')],
		['a cut line', ndjson.slice(0, -5)],
		['an unknown event', '{"type":"nope","at":0}\n']
	])('throws on %s', async (_name, text) => {
		await expect(collect(readRun(chunked(text, 50)))).rejects.toThrow();
	});
});

describe('replayDemo', () => {
	it('yields all events without a timer when instant', async () => {
		const timer = vi.spyOn(globalThis, 'setTimeout');
		await expect(collect(replayDemo(ndjson, true))).resolves.toEqual(events);
		expect(timer).not.toHaveBeenCalled();
		expect(parseRecording(ndjson)).toEqual(events);
	});

	it('keeps the recorded pace otherwise', async () => {
		vi.useFakeTimers();
		const received: MatchEvent[] = [];
		const run = (async () => {
			for await (const event of replayDemo(ndjson, false)) received.push(event);
		})();

		await vi.advanceTimersByTimeAsync(19);
		expect(received).toHaveLength(3);
		await vi.advanceTimersByTimeAsync(31);
		await run;
		expect(received).toEqual(events);
	});

	it('shortens long waits and keeps the recorded times', async () => {
		vi.useFakeTimers();
		const slow: MatchEvent[] = [
			{ type: 'step-start', at: 0, id: 's1', kind: 'read', label: 'Read', requirementId: null },
			{ type: 'step-end', at: 10_000, id: 's1' },
			{ type: 'end', at: 15_000 }
		];
		const source = slow.map((event) => JSON.stringify(event)).join('\n');
		const received: MatchEvent[] = [];
		const run = (async () => {
			for await (const event of replayDemo(source, false)) received.push(event);
		})();

		await vi.advanceTimersByTimeAsync(1399);
		expect(received).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(received).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(449);
		expect(received).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(1);
		await run;
		expect(received).toEqual(slow);
	});
});

describe('timeline', () => {
	it('gives one line per requirement, with retries inside it and no check step', () => {
		const run: MatchEvent[] = [
			{ type: 'step-start', at: 0, id: 's1', kind: 'read', label: 'Read', requirementId: null },
			{ type: 'step-end', at: 10, id: 's1' },
			{ type: 'requirements', at: 10, items: [{ id: 'r1', label: 'Retrieval' }] },
			{
				type: 'step-start',
				at: 10,
				id: 's2',
				kind: 'search',
				label: 'Search',
				requirementId: null
			},
			{ type: 'step-end', at: 12, id: 's2' },
			{
				type: 'step-start',
				at: 12,
				id: 's3',
				kind: 'judge',
				label: 'Judge: Retrieval',
				requirementId: 'r1'
			},
			{
				type: 'step-start',
				at: 20,
				id: 's4',
				kind: 'retry',
				label: 'Retry: x',
				requirementId: 'r1'
			},
			{ type: 'step-end', at: 22, id: 's4' },
			{ type: 'step-start', at: 30, id: 's5', kind: 'check', label: 'Check', requirementId: 'r1' },
			{ type: 'step-end', at: 30, id: 's5' },
			verdict('r1', 'holds', 'RAG assistant'),
			{ type: 'step-end', at: 40, id: 's3' }
		];

		expect(timeline(run.reduce(applyEvent, emptyRun()))).toEqual([
			{ id: 's1', label: 'Read', state: 'waiting', startMs: 0, endMs: 10, retries: [] },
			{ id: 's2', label: 'Search', state: 'waiting', startMs: 10, endMs: 12, retries: [] },
			{
				id: 's3',
				label: 'Retrieval',
				state: 'holds',
				startMs: 12,
				endMs: 40,
				retries: [{ startMs: 20, endMs: 22 }]
			}
		]);
	});
});
