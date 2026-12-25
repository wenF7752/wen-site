// Shapes of the recorded star map files and of the two map endpoints. Shared by the server,
// the recorder and the map page, so it imports nothing server-only.

import { z } from 'zod/v4';
import type { EvidenceTier } from '$lib/data/portfolio-content';

export const QUESTION_MAX_CHARS = 200;
export const DOCUMENT_MAX_PASSAGES = 120;
export const PASSAGE_MAX_CHARS = 1200;
export const VECTOR_SIZE = 1536;

export type Point = [x: number, y: number];

// The two frames that recorded and computed positions are given in.
export const WIDE_FRAME = { width: 1000, height: 480 } as const;
export const TALL_FRAME = { width: 310, height: 520 } as const;

export interface Closest {
	star: number; // index into Wen's stars
	similarity: number;
}

export interface Star {
	key: string; // passage key for Wen's stars, '' for a document
	title: string;
	tier: EvidenceTier | null; // null: a document has no tiers
	text: string;
	wide: Point;
	tall: Point;
	closest: Closest[]; // best 3, best first. Empty for Wen's stars and before the join of an upload
}

// Ranks count from 1. A null keyword rank means that no word matched.
export interface Hit {
	star: number;
	keyword: number | null;
	vector: number;
}

export interface Search {
	question: string;
	cited: number | null; // null also for a question that /match did not ask
	hits: Hit[]; // every star once, in merged order
}

export type SkyId = 'wen' | 'alice' | 'job' | 'own';

export interface Sky {
	id: SkyId;
	name: string;
	stars: Star[];
	near: [number, number][];
	searches: Search[];
}

export interface StarMapFile {
	recordedOn: string; // YYYY-MM-DD
	wen: Sky;
}

export interface StarMapSamplesFile {
	recordedOn: string; // YYYY-MM-DD
	alice: Sky;
	job: Sky;
}

export interface RankedPassage {
	key: string;
	keyword: number | null;
	vector: number;
}

export interface MapSearchResponse {
	passages: RankedPassage[]; // merged order
}

export interface MapEmbedResponse {
	vectors: string; // base64 of little-endian Float32, VECTOR_SIZE per text
}

export type MapErrorCode = 'invalid' | 'rate-limit' | 'daily-limit' | 'unavailable';

export interface MapErrorBody {
	code: MapErrorCode;
	error: string;
}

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
export const mapEmbedRequestSchema: z.ZodType<
	{ kind: 'question'; text: string } | { kind: 'document'; texts: string[] }
> = z.discriminatedUnion('kind', [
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
