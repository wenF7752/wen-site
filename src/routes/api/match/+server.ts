// Checks the job description and the IP limit, then streams one match run as NDJSON.
// Errors before the stream are JSON with a status. Later failures are events of the run.

import { json } from '@sveltejs/kit';
import { runMatch } from '$lib/server/match/agent';
import { checkRate } from '$lib/server/rate-limit';
import { JD_MAX_CHARS, JD_MIN_CHARS, type MatchErrorBody } from '$lib/types/match';
import { matchRequestSchema } from '$lib/types/match-schemas';
import type { RequestHandler } from './$types';

const RATE_LIMIT = 5;
const RATE_WINDOW_SECONDS = 600;

const INPUT_ERRORS = {
	'too-short': `The job description needs at least ${JD_MIN_CHARS} characters.`,
	'too-long': `The job description can have at most ${JD_MAX_CHARS} characters.`,
	invalid: 'Invalid request body.'
};

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	const parsed = matchRequestSchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) {
		const issue = parsed.error.issues[0].code;
		const code = issue === 'too_small' ? 'too-short' : issue === 'too_big' ? 'too-long' : 'invalid';
		return json({ code, error: INPUT_ERRORS[code] } satisfies MatchErrorBody, { status: 400 });
	}

	if (!checkRate('match', getClientAddress(), RATE_LIMIT, RATE_WINDOW_SECONDS * 1000)) {
		const body: MatchErrorBody = {
			code: 'rate-limit',
			error: 'Too many requests. Please try again in 10 minutes.'
		};
		return json(body, { status: 429, headers: { 'Retry-After': String(RATE_WINDOW_SECONDS) } });
	}

	const visitor = new AbortController();
	const encoder = new TextEncoder();
	// A cancelled stream takes no more lines, while the run still settles.
	let open = true;
	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			await runMatch({
				jd: parsed.data.jd,
				signal: visitor.signal,
				emit: (event) => {
					if (open) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
				}
			});
			if (open) controller.close();
		},
		cancel() {
			open = false;
			visitor.abort();
		}
	});

	return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } });
};

export const config = {
	runtime: 'nodejs22.x',
	maxDuration: 60
};
