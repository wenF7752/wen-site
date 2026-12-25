import { describe, expect, it } from 'vitest';
import { TALL_FRAME, WIDE_FRAME, type Point } from '../types/star-map.js';
import { layoutSky, type SkyLayout } from './layout.js';

const SIZE = 16;

function unit(values: number[]): Float32Array {
	const length = Math.hypot(...values);
	return Float32Array.from(values, (value) => value / length);
}

// Fixed noise, so that a failure repeats.
function noise(star: number, axis: number): number {
	return (Math.sin(star * 127.1 + axis * 311.7) * 43758.5453) % 1;
}

function scattered(count: number): Float32Array[] {
	return Array.from({ length: count }, (_, i) =>
		unit(Array.from({ length: SIZE }, (_, k) => noise(i + 1, k)))
	);
}

// Star i belongs to group i % 3.
function threeGroups(perGroup: number): Float32Array[] {
	return Array.from({ length: perGroup * 3 }, (_, i) =>
		unit(Array.from({ length: SIZE }, (_, k) => (k === i % 3 ? 1 : 0) + 0.15 * noise(i + 1, k)))
	);
}

function expectInside(layout: SkyLayout, count: number) {
	const frames: [Point[], { width: number; height: number }][] = [
		[layout.wide, WIDE_FRAME],
		[layout.tall, TALL_FRAME]
	];
	for (const [points, frame] of frames) {
		expect(points).toHaveLength(count);
		for (const [x, y] of points) {
			expect(x).toBeGreaterThanOrEqual(0);
			expect(x).toBeLessThanOrEqual(frame.width);
			expect(y).toBeGreaterThanOrEqual(0);
			expect(y).toBeLessThanOrEqual(frame.height);
		}
	}
}

function mean(values: number[]): number {
	return values.reduce((a, b) => a + b, 0) / values.length;
}

describe('layoutSky', () => {
	it.each([1, 2, 13, 120])('places %i stars inside both frames', async (count) => {
		expectInside(await layoutSky(scattered(count)), count);
	});

	it.each([
		['2 equal', Array(2).fill(scattered(1)[0])],
		['5 equal', Array(5).fill(scattered(1)[0])],
		['15 equal', Array(15).fill(scattered(1)[0])],
		['14 equal and 1 other', [...Array(14).fill(scattered(1)[0]), scattered(2)[1]]]
	])('keeps equal vectors apart and inside both frames: %s', async (_, vectors) => {
		const layout = await layoutSky(vectors);
		expectInside(layout, vectors.length);
		expect(new Set(layout.wide.map(String)).size).toBe(vectors.length);
		expect(new Set(layout.tall.map(String)).size).toBe(vectors.length);
	});

	it.each([3, 10])('keeps three groups of %i together', async (perGroup) => {
		const layout = await layoutSky(threeGroups(perGroup));
		for (const points of [layout.wide, layout.tall]) {
			const inside: number[] = [];
			const between: number[] = [];
			points.forEach(([x, y], i) =>
				points.slice(i + 1).forEach(([u, v], offset) => {
					const same = i % 3 === (i + 1 + offset) % 3;
					(same ? inside : between).push(Math.hypot(x - u, y - v));
				})
			);
			expect(mean(inside)).toBeLessThan(mean(between) / 2);
		}
		for (const [a, b] of layout.near) {
			expect(a).toBeLessThan(b);
			expect(a % 3).toBe(b % 3);
		}
		expect(new Set(layout.near.map(String)).size).toBe(layout.near.length);
	});

	it('gives the same result twice', async () => {
		const vectors = scattered(20);
		expect(await layoutSky(vectors)).toEqual(await layoutSky(vectors));
	});

	it('gives the main thread back while it works', async () => {
		let timerFired = false;
		setTimeout(() => (timerFired = true));
		await layoutSky(scattered(120));
		expect(timerFired).toBe(true);
	});
});
