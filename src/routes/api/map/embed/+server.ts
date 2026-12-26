// Turns a question or the passages of a document into vectors. The order is schema, IP limit,
// daily charge, embedding, so a refused request costs nothing. Neither the text nor a provider
// message reaches the log.

import { json } from '@sveltejs/kit';
import { embedTexts } from '$lib/server/embedding';
import { safeReason } from '$lib/server/log-safe';
import { chargeDocument, mapDatabase } from '$lib/server/map/search';
import { checkRate } from '$lib/server/rate-limit';
import type { MapEmbedResponse, MapErrorBody } from '$lib/types/star-map';
import { mapEmbedRequestSchema } from '$lib/types/star-map-schemas';
import type { RequestHandler } from './$types';

// Questions count in the same bucket as those of /api/map/search.
const RATE_LIMITS = {
	question: {
		bucket: 'map-question',
		limit: 10,
		windowSeconds: 60,
		error: 'Too many requests. Please try again in a minute.'
	},
	document: {
		bucket: 'map-document',
		limit: 6,
		windowSeconds: 600,
		error: 'Too many requests. Please try again in 10 minutes.'
	}
};
// Below the limit of the route, so a stalled provider still gets an answer.
const EMBED_TIMEOUT_MS = 20_000;

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	const parsed = mapEmbedRequestSchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) {
		const body: MapErrorBody = { code: 'invalid', error: 'Invalid request body.' };
		return json(body, { status: 400 });
	}
	const input = parsed.data;

	const { bucket, limit, windowSeconds, error } = RATE_LIMITS[input.kind];
	if (!checkRate(bucket, getClientAddress(), limit, windowSeconds * 1000)) {
		const body: MapErrorBody = { code: 'rate-limit', error };
		return json(body, { status: 429, headers: { 'Retry-After': String(windowSeconds) } });
	}

	try {
		// A question is bounded by its length, so only a document counts in the daily amount.
		if (input.kind === 'document' && !(await chargeDocument(mapDatabase(), input.texts))) {
			const body: MapErrorBody = { code: 'daily-limit', error: 'Uploads are used up for today.' };
			return json(body, { status: 429 });
		}

		const texts = input.kind === 'document' ? input.texts : [input.text];
		const vectors = await embedTexts(texts, AbortSignal.timeout(EMBED_TIMEOUT_MS));
		const bytes = vectors.map((v) => Buffer.from(v.buffer, v.byteOffset, v.byteLength));
		return json({ vectors: Buffer.concat(bytes).toString('base64') } satisfies MapEmbedResponse);
	} catch (err) {
		console.error('[map] embed failed:', safeReason(err));
		const body: MapErrorBody = { code: 'unavailable', error: 'Embedding is not available.' };
		return json(body, { status: 503 });
	}
};

export const config = {
	runtime: 'nodejs22.x',
	maxDuration: 30
};
