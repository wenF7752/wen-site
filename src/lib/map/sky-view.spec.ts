import { describe, expect, it } from 'vitest';
import type { Hit, Point, Sky, SkyId, Star } from '../types/star-map.js';
import {
	footerText,
	labelSpot,
	nextStar,
	searchView,
	skyView,
	type Mode,
	type Scene
} from './sky-view.js';

function star(i: number, over: Partial<Star> = {}): Star {
	return {
		key: `k${i}`,
		title: `Star ${i}`,
		tier: 'work',
		text: `Text ${i}`,
		wide: [100 + i * 100, 100],
		tall: [30 + i * 30, 100],
		closest: [],
		...over
	};
}

const stars = (count: number) => Array.from({ length: count }, (_, i) => star(i));

function sky(id: SkyId, list: Star[], over: Partial<Sky> = {}): Sky {
	return { id, name: id, stars: list, near: [], searches: [], ...over };
}

function scene(over: Partial<Scene> & Pick<Scene, 'sky'>): Scene {
	return { search: null, beside: null, mode: 'merged', selectedId: null, ...over };
}

const search = (hits: Hit[], cited: number | null = null) => ({ question: 'q', cited, hits });

// Merged order: 2, 0, 1, 3, 4, 5. Star 2 has no keyword rank.
const HITS: Hit[] = [
	{ star: 2, keyword: null, vector: 1 },
	{ star: 0, keyword: 1, vector: 6 },
	{ star: 1, keyword: 2, vector: 2 },
	{ star: 3, keyword: 3, vector: 3 },
	{ star: 4, keyword: 4, vector: 4 },
	{ star: 5, keyword: 5, vector: 5 }
];
const searched = (mode: Mode, selectedId: string | null = 'wen-2') =>
	scene({ sky: sky('wen', stars(6)), search: search(HITS), mode, selectedId });

describe('ranks and badges', () => {
	it.each([
		['merged', ['wen-2', 'wen-0', 'wen-1', 'wen-3']],
		['keyword', ['wen-0', 'wen-1', 'wen-3', 'wen-4']],
		['vector', ['wen-2', 'wen-1', 'wen-3', 'wen-4']]
	] as const)('numbers the top 4 of the %s search', (mode, top) => {
		const { list } = searchView(searched(mode));
		expect(list.map(({ id, badge }) => [id, badge])).toEqual(top.map((id, i) => [id, i + 1]));
		const badged = skyView(searched(mode), 1000, 480).stars.filter(({ badge }) => badge);
		expect(badged.sort((a, b) => a.badge! - b.badge!).map(({ id }) => id)).toEqual(top);
	});

	it('gives the selected star its three ranks and its name', () => {
		const view = searchView(searched('keyword'));
		expect(view.ranks).toEqual({ keyword: null, vector: 1, merged: 1 });
		expect(view.listName).toBe('Top 4');
		expect(view.passage).toEqual({ title: 'Star 2', tier: 'work', text: 'Text 2' });
		expect(view.closest).toBeNull();
		expect(searchView(searched('merged', null)).ranks).toBeNull();
		expect(skyView(searched('merged'), 1000, 480).stars[2]).toMatchObject({
			label: 'Star 2. Keyword no match, vector 1st, merged 1st',
			selected: true
		});
	});

	it('draws the rays and the glow of the shown searches only', () => {
		const merged = skyView(searched('merged'), 1000, 480);
		expect(merged.rays.filter(({ search }) => search === 'keyword')).toHaveLength(5);
		expect(merged.rays.filter(({ kept }) => kept).map(({ id }) => id)).not.toContain('wen-4');
		expect(merged.target).not.toBeNull();
		const vector = skyView(searched('vector'), 1000, 480);
		expect(vector.rays.every(({ search }) => search === 'vector')).toBe(true);
		expect(vector.stars[0]).toMatchObject({ keywordGlow: 0, vectorGlow: 1 - 5 / 13 });
		expect(vector.path).toBeNull();
	});
});

describe('sentence', () => {
	// Star 0 gets the ranks under test, and four others fill the merged order.
	function sentence(keyword: number | null, vector: number, merged: number, cited: boolean) {
		const hits: Hit[] = [1, 2, 3, 4].map((i) => ({ star: i, keyword: null, vector: 10 + i }));
		hits.splice(merged - 1, 0, { star: 0, keyword, vector });
		return searchView(
			scene({
				sky: sky('wen', stars(5)),
				search: search(hits, cited ? 0 : null),
				selectedId: 'wen-0'
			})
		).sentence;
	}

	it.each([
		['both', 1, 1, 1, 'Both searches put it in the top 4.'],
		['keyword misses', 9, 2, 2, 'Keyword search alone leaves it out of the top 4.'],
		['keyword has no match', null, 2, 2, 'Keyword search alone leaves it out of the top 4.'],
		['vector misses', 2, 9, 2, 'Vector search alone leaves it out of the top 4.'],
		[
			'either misses',
			7,
			6,
			2,
			'Either search alone leaves it out of the top 4. Merged, it gets in.'
		],
		['merging drops it', 15, 4, 5, 'Vector search alone puts it in the top 4. Merging drops it.'],
		['merging drops it', 3, 9, 5, 'Keyword search alone puts it in the top 4. Merging drops it.'],
		['no search', 9, 9, 5, 'No search puts it in the top 4.']
	])('says it when %s', (_, keyword, vector, merged, text) => {
		expect(sentence(keyword, vector, merged, false)).toBe(text);
		expect(sentence(keyword, vector, merged, true)).toBe(`/match quoted this passage. ${text}`);
	});

	it('reads a document without a search in its order', () => {
		const reading = scene({ sky: sky('alice', stars(3), { near: [[0, 1]] }) });
		const view = searchView(reading);
		expect(view.sentence).toBe('3 passages. The light follows the reading order.');
		expect(view.ranks).toBeNull();
		expect(view.listName).toBe('Reading order');
		expect(view.passage?.title).toBe('Star 0');
		expect(view.list.map(({ badge }) => badge)).toEqual([1, 2, 3]);
		const picture = skyView(reading, 1000, 480);
		expect(picture.path).toMatch(/^M100,100C.* 300,100$/);
		expect(picture.near).toEqual(['M100,100L200,100']);
		expect(picture.target).toBeNull();
		expect(skyView(reading, 310, 520).stars[1].at).toEqual([60, 100]);
	});

	it('counts one passage in the singular', () => {
		expect(searchView(scene({ sky: sky('own', stars(1)) })).sentence).toBe(
			'1 passage. The light follows the reading order.'
		);
	});
});

describe('next to the work of Wen', () => {
	const wen = sky('wen', [star(0, { wide: [500, 200] }), star(1, { wide: [200, 300] })]);
	const together = (similarities: number[], selectedId: string | null = null) =>
		scene({
			sky: sky(
				'own',
				similarities.map((similarity, i) =>
					star(i, { tier: null, closest: [{ star: 0, similarity }] })
				)
			),
			beside: wen,
			selectedId
		});
	const documentStars = (similarities: number[]) =>
		skyView(together(similarities), 1180, 480).stars.filter(({ mine }) => mine);
	const apart = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

	it('pulls a document star from the rim by its similarity', () => {
		const [far] = documentStars([0.27]);
		const [near] = documentStars([0.58]);
		expect([far.pull, near.pull]).toEqual([0, 1]);
		expect(Math.hypot((far.at[0] - 590) / (1180 * 0.54), (far.at[1] - 240) / 264)).toBeCloseTo(1);
		const home = skyView(together([0.58]), 1180, 480).stars[0].at;
		expect(apart(near.at, home)).toBeLessThan(apart(near.at, far.at));
		expect(near.from[0]).toBeGreaterThan(1180);
	});

	it.each([
		[1180, 480],
		[318, 500]
	])('keeps every star inside the rim at %dx%d', (width, height) => {
		const many = sky(
			'wen',
			Array.from({ length: 43 }, (_, i) =>
				star(i, {
					wide: [(i * 137) % 1000, (i * 89) % 480],
					tall: [(i * 67) % 310, (i * 131) % 520]
				})
			)
		);
		const document = sky(
			'own',
			Array.from({ length: 120 }, (_, i) =>
				star(i, { closest: [{ star: i % 43, similarity: 0.25 + (i % 40) / 100 }] })
			)
		);
		const view = skyView(scene({ sky: document, beside: many }), width, height);
		expect(view.stars).toHaveLength(163);
		for (const { at } of view.stars) {
			expect(Math.abs(at[0] - width / 2)).toBeLessThanOrEqual(width * 0.54 + 0.001);
			expect(Math.abs(at[1] - height / 2)).toBeLessThanOrEqual(height * 0.55 + 0.001);
		}
	});

	it('lists the closest first and says whether any is close', () => {
		const view = searchView(together([0.2, 0.5], 'own-1'));
		expect(view.list.map(({ id }) => id)).toEqual(['own-1', 'own-0']);
		expect(view.listName).toBe('Closest passages');
		expect(view.closest).toEqual({ title: 'Star 0', tier: 'work', text: 'Text 0' });
		expect(view.sentence).toBe(
			'The closer in meaning, the further in a star travels. Close is not proof. /match checks for proof.'
		);
		expect(searchView(together([0.2])).sentence).toBe(
			"Nothing here is close to Wen's work, so every star stays outside."
		);
		expect(skyView(together([0.2, 0.5]), 1180, 480).stars[3].label).toBe('Star 1. Closest: Star 0');
	});

	it('draws threads for close stars and lights the selected ones', () => {
		const active = (selectedId: string | null) =>
			skyView(together([0.2, 0.5, 0.4], selectedId), 1180, 480).threads.map((thread) => [
				thread.id,
				thread.active
			]);
		expect(active('own-1')).toEqual([
			['own-1', true],
			['own-2', false]
		]);
		expect(active('wen-1')).toEqual([
			['own-1', true],
			['own-2', true]
		]);
		expect(active(null)).toEqual([
			['own-1', false],
			['own-2', false]
		]);
	});
});

describe('keyboard and label', () => {
	const at = (...points: Point[]) =>
		skyView(
			scene({
				sky: sky(
					'wen',
					points.map((wide, i) => star(i, { wide }))
				)
			}),
			1000,
			480
		).stars;

	it('moves to the star that way', () => {
		const row = at([100, 240], [500, 250], [900, 240], [500, 40]);
		expect(nextStar(row, 'wen-0', 'ArrowRight')).toBe('wen-1');
		expect(nextStar(row, 'wen-1', 'ArrowLeft')).toBe('wen-0');
		expect(nextStar(row, 'wen-1', 'ArrowUp')).toBe('wen-3');
		expect(nextStar(row, 'wen-2', 'ArrowRight')).toBeNull();
		expect(nextStar(row, 'wen-1', 'ArrowDown')).toBeNull();
		expect(nextStar(row, 'wen-0', 'Enter')).toBeNull();
	});

	it('steps through every star in its order', () => {
		// The last star lies between the others, where no arrow leads to it.
		const list = at([100, 240], [900, 240], [500, 240]);
		expect(nextStar(list, 'wen-0', 'PageDown')).toBe('wen-1');
		expect(nextStar(list, 'wen-1', 'PageDown')).toBe('wen-2');
		expect(nextStar(list, 'wen-2', 'PageUp')).toBe('wen-1');
		expect(nextStar(list, 'wen-2', 'PageDown')).toBeNull();
		expect(nextStar(list, 'wen-0', 'PageUp')).toBeNull();
		expect(nextStar(list, 'own-0', 'PageDown')).toBeNull();
	});

	it('puts the name where it covers the least', () => {
		expect(labelSpot(at([500, 240]), 'wen-0', 100, 1000)).toEqual([528, 229]);
		expect(labelSpot(at([990, 240]), 'wen-0', 100, 1000)).toEqual([862, 229]);
		expect(labelSpot(at([500, 240], [560, 240]), 'wen-0', 100, 1000)).toEqual([372, 229]);
	});
});

describe('footer', () => {
	const wen = (hit: Hit, cited: number | null) =>
		sky('wen', stars(1), { searches: [search([hit], cited)] });
	const NO_MISS = ' None of these examples shows a passage that one search alone would miss.';
	const WEN =
		'1 passage, recorded on December 25, 2026. Each passage is 1,536 numbers flattened to two, so distance on the map is only approximate. The merged search runs behind /match, which reads the top 4. The chat on this site uses vector search only. A typed question goes to OpenAI to be turned into numbers. This site does not store it.';

	it('says when no example shows a miss of one search', () => {
		const miss = { star: 0, keyword: 9, vector: 1 };
		expect(footerText(wen(miss, 0), '2026-12-25')).toBe(WEN);
		expect(footerText(wen(miss, null), '2026-12-25')).toBe(WEN + NO_MISS);
		expect(footerText(wen({ star: 0, keyword: 1, vector: 1 }, 0), '2026-12-25')).toBe(
			WEN + NO_MISS
		);
	});

	it('describes a document, recorded or uploaded', () => {
		const rest =
			' Each passage is 1,536 numbers flattened to two, so distance on the map is only approximate. Keyword ranks here use BM25, a different formula from the one behind /match.';
		expect(footerText(sky('alice', stars(3)), '2026-12-25')).toBe(
			`3 passages, recorded on December 25, 2026.${rest}`
		);
		expect(footerText(sky('own', stars(3)), null)).toBe(
			`3 passages. The file is read in your browser. Its text goes to OpenAI to be turned into numbers, and this site does not store it.${rest}`
		);
	});
});
