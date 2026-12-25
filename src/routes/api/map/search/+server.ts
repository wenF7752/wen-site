// Checks a question and the IP limit, then ranks the whole knowledge base for it.
// Neither the question nor a provider message reaches the log.

import { json } from '@sveltejs/kit';
import mapFile from '$lib/data/star-map.json';
import { embedTexts, mapDatabase, rankDocuments } from '$lib/server/map/search';
import { LogSafeError } from '$lib/server/match/budget';
import { checkRate } from '$lib/server/rate-limit';
import {
	mapSearchRequestSchema,
	type MapErrorBody,
	type MapSearchResponse
} from '$lib/types/star-map';
import type { RequestHandler } from './$types';

// The question kind of /api/map/embed counts in the same bucket.
const RATE_LIMIT = 10;
const RATE_WINDOW_SECONDS = 60;
// Below the limit of the route, so a stalled provider still gets an answer.
const EMBED_TIMEOUT_MS = 20_000;
const RECORDED_KEYS = mapFile.wen.stars.map(({ key }) => key);

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	const parsed = mapSearchRequestSchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) {
		const body: MapErrorBody = { code: 'invalid', error: 'Invalid request body.' };
		return json(body, { status: 400 });
	}

	if (!checkRate('map-question', getClientAddress(), RATE_LIMIT, RATE_WINDOW_SECONDS * 1000)) {
		const body: MapErrorBody = {
			code: 'rate-limit',
			error: 'Too many requests. Please try again in a minute.'
		};
		return json(body, { status: 429, headers: { 'Retry-After': String(RATE_WINDOW_SECONDS) } });
	}

	try {
		const { question } = parsed.data;
		const [vector] = await embedTexts([question], AbortSignal.timeout(EMBED_TIMEOUT_MS));
		const passages = await rankDocuments(mapDatabase(), question, vector);
		// The page plays a recording when the knowledge base differs from the map, so the log says why.
		const live = new Set(passages.map(({ key }) => key));
		if (passages.length !== RECORDED_KEYS.length || !RECORDED_KEYS.every((key) => live.has(key))) {
			console.error('[map] the recorded map is stale');
		}
		return json({ passages } satisfies MapSearchResponse);
	} catch (err) {
		// Only a LogSafeError message is known to hold no visitor text.
		const reason =
			err instanceof LogSafeError ? err.message : err instanceof Error ? err.name : 'unknown';
		console.error('[map] search failed:', reason);
		const body: MapErrorBody = { code: 'unavailable', error: 'Search is not available.' };
		return json(body, { status: 503 });
	}
};

export const config = {
	runtime: 'nodejs22.x',
	maxDuration: 30
};
