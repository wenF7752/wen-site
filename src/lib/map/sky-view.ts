// Pure view model of the star map: what the sky, the ranks and the reader show for one scene.

import type { EvidenceTier } from '../data/portfolio-content';
import {
	TALL_FRAME,
	WIDE_FRAME,
	type Point,
	type Search,
	type Sky,
	type SkyId,
	type Star
} from '../types/star-map';

export type Mode = 'keyword' | 'vector' | 'merged';
export type Phase = 'asked' | 'keyword' | 'vector' | 'settled';

export interface Scene {
	sky: Sky;
	search: Search | null; // null: a document that shows its reading order
	beside: Sky | null; // Wen's sky, when the document is placed next to it
	mode: Mode;
	selectedId: string | null;
}

interface Card {
	title: string;
	tier: EvidenceTier | null;
	text: string;
}

export interface SearchView {
	ranks: Record<Mode, number | null> | null; // a null keyword rank means that no word matched
	list: {
		id: string;
		title: string;
		badge: number | null;
		keyword: number | null;
		vector: number | null;
	}[];
	listName: string; // the accessible name of the list
	sentence: string;
	passage: Card | null;
	closest: Card | null; // only for a document star next to Wen's sky
}

export interface StarView {
	id: string;
	title: string;
	label: string;
	at: Point;
	from: Point; // where the join animation starts
	mine: boolean; // a document star next to Wen's sky
	pull: number; // 0 to 1
	keywordGlow: number; // 0 to 1, in every phase
	vectorGlow: number;
	badge: number | null;
	selected: boolean;
}

export interface Ray {
	id: string; // of the star that the ray ends at
	search: 'keyword' | 'vector';
	rank: number;
	kept: boolean;
	d: string;
}

export interface Thread {
	id: string; // of the document star
	pull: number;
	active: boolean;
	d: string;
}

export interface SkyView {
	stars: StarView[];
	rays: Ray[];
	threads: Thread[];
	near: string[];
	path: string | null; // reading order, only for a document without a search
	target: Point | null; // where the comet lands
}

const TOP = 4;
const RAY_RANKS = 12;
const NARROW_WIDTH = 760;
// Similarity at PULL_FROM or below stays at the rim. From PULL_TO on a star travels the whole way.
const PULL_FROM = 0.27;
const PULL_TO = 0.58;
// A link below this pull is too weak to draw or to call close.
const THREAD_PULL = 0.08;

export const starId = (sky: SkyId, index: number): string => `${sky}-${index}`;

export const passageCount = (count: number): string =>
	`${count} ${count === 1 ? 'passage' : 'passages'}`;

const inTop = (rank: number | null) => rank !== null && rank <= TOP;

const pullOf = (similarity: number) =>
	Math.min(1, Math.max(0, (similarity - PULL_FROM) / (PULL_TO - PULL_FROM)));

const starPull = ({ closest }: Star) => (closest[0] ? pullOf(closest[0].similarity) : 0);

// Brightness falls with the rank, because a common word can give 30 or more keyword hits.
const glow = (rank: number | null) => (rank ? Math.max(0, 1 - (rank - 1) / 13) : 0);

const ordinal = (n: number) =>
	n + (n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'));

const card = ({ title, tier, text }: Star): Card => ({ title, tier, text });

// Wen's stars come first, so that an index into his sky is also an index here.
function entries({ sky, beside }: Scene) {
	const of = ({ id, stars }: Sky, mine: boolean) =>
		stars.map((star, i) => ({ id: starId(id, i), star, mine }));
	return beside ? [...of(beside, false), ...of(sky, true)] : of(sky, false);
}

// The two skies next to each other show no search.
function ranksById({ sky, search, beside }: Scene) {
	const hits = beside ? [] : (search?.hits ?? []);
	return new Map(
		hits.map(({ star, keyword, vector }, i) => [
			starId(sky.id, star),
			{ keyword, vector, merged: i + 1 }
		])
	);
}

function badgeOf(ranks: Record<Mode, number | null> | undefined, mode: Mode) {
	const rank = ranks?.[mode] ?? null;
	return inTop(rank) ? rank : null;
}

function say({ keyword, vector, merged }: Record<Mode, number | null>, cited: boolean) {
	const k = inTop(keyword);
	const v = inTop(vector);
	const who = cited ? '/match quoted this passage. ' : '';
	if (!inTop(merged)) {
		if (!k && !v) return `${who}No search puts it in the top 4.`;
		return `${who}${v ? 'Vector' : 'Keyword'} search alone puts it in the top 4. Merging drops it.`;
	}
	if (!k && !v) return `${who}Either search alone leaves it out of the top 4. Merged, it gets in.`;
	if (!k) return `${who}Keyword search alone leaves it out of the top 4.`;
	if (!v) return `${who}Vector search alone leaves it out of the top 4.`;
	return `${who}Both searches put it in the top 4.`;
}

export function searchView(scene: Scene): SearchView {
	const { sky, search, beside, mode, selectedId } = scene;
	const all = entries(scene);
	const ranks = ranksById(scene);
	const selected = all.find(({ id }) => id === selectedId);
	const shown = selected ?? all[0];
	const selectedRanks = (selected && ranks.get(selected.id)) || null;

	const row = ({ id, star }: (typeof all)[number], badge: number | null) => ({
		id,
		title: star.title,
		badge,
		keyword: ranks.get(id)?.keyword ?? null,
		vector: ranks.get(id)?.vector ?? null
	});

	let list: SearchView['list'];
	let listName = 'Top 4';
	let sentence = '';
	if (beside) {
		const mine = all.filter((entry) => entry.mine);
		const similarity = ({ star }: (typeof all)[number]) => star.closest[0]?.similarity ?? 0;
		list = mine
			.sort((a, b) => similarity(b) - similarity(a))
			.slice(0, 6)
			.map((entry) => row(entry, null));
		listName = 'Closest passages';
		sentence = mine.some(({ star }) => starPull(star) > THREAD_PULL)
			? 'The closer in meaning, the further in a star travels. Close is not proof. /match checks for proof.'
			: "Nothing here is close to Wen's work, so every star stays outside.";
	} else if (search) {
		list = all
			.flatMap((entry) => {
				const badge = badgeOf(ranks.get(entry.id), mode);
				return badge ? [row(entry, badge)] : [];
			})
			.sort((a, b) => a.badge! - b.badge!);
		if (selected && selectedRanks) {
			const cited = search.cited !== null && selected.id === starId(sky.id, search.cited);
			sentence = say(selectedRanks, cited);
		}
	} else {
		list = all.slice(0, TOP).map((entry, i) => row(entry, i + 1));
		listName = 'Reading order';
		sentence = `${passageCount(all.length)}. The light follows the reading order.`;
	}

	const link = shown?.mine ? shown.star.closest[0] : undefined;
	return {
		ranks: selectedRanks,
		list,
		listName,
		sentence,
		passage: shown ? card(shown.star) : null,
		closest: link ? card(beside!.stars[link.star]) : null
	};
}

// The weighted middle of some points, or null when nothing has weight.
function centroid(weighted: [Point, number][]): Point | null {
	let x = 0;
	let y = 0;
	let total = 0;
	for (const [point, weight] of weighted) {
		x += point[0] * weight;
		y += point[1] * weight;
		total += weight;
	}
	return total ? [x / total, y / total] : null;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

// A document star is pulled from the rim to its closest passages, further in the closer they are.
function meet(stars: Star[], wen: Point[], width: number, height: number): Point[] {
	// The rim lies a little outside the box.
	const rx = width * (width < NARROW_WIDTH ? 0.53 : 0.54);
	const ry = height * 0.55;
	const angle = ([x, y]: Point) => Math.atan2((y - height / 2) / height, (x - width / 2) / width);
	const at = new Array<Point>(stars.length);
	// Places on the rim go by the direction of the closest passages, so that threads rarely cross.
	stars
		.map(({ closest }, i) => {
			const middle: Point = [width / 2, height / 2];
			const weighted = closest.map(({ star, similarity }): [Point, number] => [
				wen[star],
				similarity ** 4
			]);
			return { i, to: centroid(weighted) ?? middle };
		})
		.sort((a, b) => angle(a.to) - angle(b.to))
		.forEach(({ i, to }, n) => {
			const turn = -Math.PI + ((n + 0.5) / stars.length) * 2 * Math.PI;
			const x = width / 2 + Math.cos(turn) * rx;
			const y = height / 2 + Math.sin(turn) * ry;
			const pull = starPull(stars[i]);
			at[i] = [x + (to[0] - x) * pull, y + (to[1] - y) * pull];
		});

	// Document stars move off every other star, and never past the rim.
	const all = [...wen, ...at];
	for (let pass = 0; pass < 80; pass++) {
		for (const a of at) {
			for (const b of all) {
				if (a === b) continue;
				const dx = a[0] - b[0] || 0.1;
				const dy = a[1] - b[1] || 0.1;
				const gap = Math.hypot(dx, dy);
				if (gap >= 34) continue;
				const push = ((34 - gap) * 0.5) / gap;
				a[0] = clamp(a[0] + dx * push, width / 2 - rx, width / 2 + rx);
				a[1] = clamp(a[1] + dy * push, height / 2 - ry, height / 2 + ry);
			}
		}
	}
	return at;
}

// A curve through the points in their order.
function smooth(points: Point[]) {
	return points.reduce((d, [x, y], i) => {
		if (!i) return `M${x},${y}`;
		const a = points[i - 2] ?? points[i - 1];
		const b = points[i - 1];
		const c = points[i + 1] ?? points[i];
		const k = 0.16;
		return `${d}C${b[0] + (x - a[0]) * k},${b[1] + (y - a[1]) * k} ${x - (c[0] - b[0]) * k},${y - (c[1] - b[1]) * k} ${x},${y}`;
	}, '');
}

// A line that bows sideways by `bend` times its length.
const curve = ([x, y]: Point, [toX, toY]: Point, bend: number) =>
	`M${x},${y}Q${(x + toX) / 2 - (toY - y) * bend},${(y + toY) / 2 + (toX - x) * bend} ${toX},${toY}`;

export function skyView(scene: Scene, width: number, height: number): SkyView {
	const { sky, search, beside, mode, selectedId } = scene;
	const all = entries(scene);
	const ranks = ranksById(scene);
	const narrow = width < NARROW_WIDTH;
	const frame = narrow ? TALL_FRAME : WIDE_FRAME;
	const inBox = ({ wide, tall }: Star): Point => {
		const [x, y] = narrow ? tall : wide;
		return [(x / frame.width) * width, (y / frame.height) * height];
	};

	const at = beside ? beside.stars.map(inBox) : sky.stars.map(inBox);
	if (beside) at.push(...meet(sky.stars, at, width, height));

	const selected = all.find(({ id }) => id === selectedId);
	const stars = all.map(({ id, star, mine }, i): StarView => {
		const rank = ranks.get(id);
		const link = mine ? star.closest[0] : undefined;
		let label = star.title;
		if (rank) {
			const keyword = rank.keyword ? ordinal(rank.keyword) : 'no match';
			label += `. Keyword ${keyword}, vector ${ordinal(rank.vector)}, merged ${ordinal(rank.merged)}`;
		} else if (link) {
			label += `. Closest: ${beside!.stars[link.star].title}`;
		}

		// On a join, the document flies in from the right and Wen's sky moves over from the left.
		let from = at[i];
		if (mine) {
			const [x, y] = inBox(star);
			from = [x + width * 1.05, y];
		} else if (beside) {
			from = [at[i][0] - width * 0.12, at[i][1]];
		}

		return {
			id,
			title: star.title,
			label,
			at: at[i],
			from,
			mine,
			pull: mine ? starPull(star) : 0,
			keywordGlow: mode === 'vector' ? 0 : glow(rank?.keyword ?? null),
			vectorGlow: mode === 'keyword' ? 0 : glow(rank?.vector ?? null),
			badge: badgeOf(rank, mode),
			selected: id === selectedId
		};
	});

	const target = centroid(
		all.flatMap(({ id }, i): [Point, number][] => {
			const vector = ranks.get(id)?.vector;
			return vector && vector <= 5 ? [[at[i], 1 / vector]] : [];
		})
	);

	const searches = (['keyword', 'vector'] as const).filter(
		(one) => mode === 'merged' || mode === one
	);
	const rays = searches.flatMap((one) =>
		all.flatMap(({ id }, i): Ray[] => {
			const rank = ranks.get(id);
			const own = rank?.[one];
			if (!target || !own || own > RAY_RANKS) return [];
			const kept = inTop(mode === 'merged' ? rank.merged : own);
			const d = curve(target, at[i], one === 'vector' ? 0.22 : 0);
			return [{ id, search: one, rank: own, kept, d }];
		})
	);

	// A selected passage of Wen's lights every thread, a selected document star only its own.
	const threads = all.flatMap(({ id, star, mine }, i): Thread[] => {
		if (!mine) return [];
		const active = selected !== undefined && (!selected.mine || selected.id === id);
		return star.closest.flatMap((link) => {
			const pull = pullOf(link.similarity);
			if (pull <= THREAD_PULL) return [];
			return [{ id, pull, active, d: curve(at[i], at[link.star], 0.2) }];
		});
	});

	return {
		stars,
		rays,
		threads,
		near: (beside ?? sky).near.map(([a, b]) => `M${at[a]}L${at[b]}`),
		path: !search && !beside && sky.id !== 'wen' ? smooth(at) : null,
		target
	};
}

const ARROWS: Record<string, Point> = {
	ArrowRight: [1, 0],
	ArrowLeft: [-1, 0],
	ArrowDown: [0, 1],
	ArrowUp: [0, -1]
};

// For an arrow key the nearest star that way, where a sideways step counts twice. Arrows skip a star
// that is never the nearest, so PageDown and PageUp step through all stars in their order.
export function nextStar(stars: StarView[], fromId: string, key: string): string | null {
	if (key === 'PageDown' || key === 'PageUp') {
		const index = stars.findIndex(({ id }) => id === fromId);
		if (index < 0) return null;
		return stars[index + (key === 'PageDown' ? 1 : -1)]?.id ?? null;
	}
	const direction = ARROWS[key];
	const from = stars.find(({ id }) => id === fromId);
	if (!direction || !from) return null;
	let best: string | null = null;
	let least = Infinity;
	for (const { id, at } of stars) {
		const dx = at[0] - from.at[0];
		const dy = at[1] - from.at[1];
		const along = dx * direction[0] + dy * direction[1];
		const across = Math.abs(dx * direction[1]) + Math.abs(dy * direction[0]);
		if (along > 2 && along + across * 2 < least) {
			least = along + across * 2;
			best = id;
		}
	}
	return best;
}

// The top left corner of a star's name: right, left, above or below, whichever covers the least.
export function labelSpot(stars: StarView[], id: string, labelWidth: number, width: number): Point {
	const [x, y] = stars.find((star) => star.id === id)!.at;
	const spots: Point[] = [
		[x + 28, y - 11],
		[x - 28 - labelWidth, y - 11],
		[x - labelWidth / 2, y - 46],
		[x - labelWidth / 2, y + 26]
	];
	const cost = ([left, top]: Point) =>
		stars.reduce(
			(sum, star) => {
				const [a, b] = star.at;
				const size = star.badge ? 17 : 6;
				const covered =
					star.id !== id &&
					a + size > left &&
					a - size < left + labelWidth &&
					b + size > top &&
					b - size < top + 22;
				return covered ? sum + size : sum;
			},
			left < -24 || left + labelWidth > width + 24 ? 50 : 0
		);
	return spots.sort((a, b) => cost(a) - cost(b))[0];
}

export function footerText(sky: Sky, recordedOn: string | null): string {
	const date =
		recordedOn &&
		new Date(recordedOn).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
	const passages = passageCount(sky.stars.length);
	const count = date ? `${passages}, recorded on ${date}.` : `${passages}.`;
	const approximate =
		'Each passage is 1,536 numbers flattened to two, so distance on the map is only approximate.';

	if (sky.id === 'wen') {
		// Whether a search has a cited passage that the merge keeps and one search alone loses.
		const showsMiss = sky.searches.some(({ cited, hits }) =>
			hits
				.slice(0, TOP)
				.some((hit) => hit.star === cited && !(inTop(hit.keyword) && inTop(hit.vector)))
		);
		const noMiss = showsMiss
			? ''
			: ' None of these examples shows a passage that one search alone would miss.';
		return `${count} ${approximate} The merged search runs behind /match, which reads the top 4. The chat on this site uses vector search only. A typed question goes to OpenAI to be turned into numbers. This site does not store it.${noMiss}`;
	}

	const file = date
		? ''
		: ' The file is read in your browser. Its text goes to OpenAI to be turned into numbers, and this site does not store it.';
	return `${count}${file} ${approximate} Keyword ranks here use BM25, a different formula from the one behind /match.`;
}
