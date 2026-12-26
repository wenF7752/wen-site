// Shapes of the recorded star map files and of the two map endpoints. Shared by the server,
// the recorder and the map page, so it imports nothing server-only.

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

export type MapEmbedRequest =
	| { kind: 'question'; text: string }
	| { kind: 'document'; texts: string[] };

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
