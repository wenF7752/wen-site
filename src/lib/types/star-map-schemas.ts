// The zod schemas of the shapes in star-map.ts. The browser imports none of them, so zod stays out
// of its bundle.

import { z } from 'zod/v4';
import {
	DOCUMENT_MAX_PASSAGES,
	PASSAGE_MAX_CHARS,
	QUESTION_MAX_CHARS,
	type MapEmbedRequest,
	type MapEmbedResponse,
	type MapSearchResponse,
	type StarMapFile,
	type StarMapSamplesFile
} from './star-map';

const index = z.number().int().nonnegative();
const rank = z.number().int().positive();
const point = z.tuple([z.number(), z.number()]);
const ranks = { keyword: rank.nullable(), vector: rank };

const sky = z.object({
	id: z.enum(['wen', 'alice', 'job', 'own']),
	name: z.string(),
	stars: z.array(
		z.object({
			key: z.string(),
			title: z.string(),
			tier: z.enum(['work', 'small', 'listed']).nullable(),
			text: z.string(),
			wide: point,
			tall: point,
			closest: z.array(z.object({ star: index, similarity: z.number() }))
		})
	),
	near: z.array(z.tuple([index, index])),
	searches: z.array(
		z.object({
			question: z.string(),
			cited: index.nullable(),
			hits: z.array(z.object({ star: index, ...ranks }))
		})
	)
});

export const starMapFileSchema: z.ZodType<StarMapFile> = z.object({
	recordedOn: z.iso.date(),
	wen: sky
});

export const starMapSamplesFileSchema: z.ZodType<StarMapSamplesFile> = z.object({
	recordedOn: z.iso.date(),
	alice: sky,
	job: sky
});

const question = z.string().trim().min(1).max(QUESTION_MAX_CHARS);
const passage = z.string().trim().min(1).max(PASSAGE_MAX_CHARS);

export const mapSearchRequestSchema: z.ZodType<{ question: string }> = z.object({ question });

// The kind tells the two apart, because only a document is charged to the daily amount.
export const mapEmbedRequestSchema: z.ZodType<MapEmbedRequest> = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('question'), text: question }),
	z.object({
		kind: z.literal('document'),
		texts: z.array(passage).min(1).max(DOCUMENT_MAX_PASSAGES)
	})
]);

export const mapSearchResponseSchema: z.ZodType<MapSearchResponse> = z.object({
	passages: z.array(z.object({ key: z.string(), ...ranks }))
});

export const mapEmbedResponseSchema: z.ZodType<MapEmbedResponse> = z.object({
	vectors: z.base64()
});
