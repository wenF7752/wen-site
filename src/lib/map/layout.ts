// Turns passage vectors into star positions. The recorder and the browser both run this code, so it
// uses nothing that only one of them has.

import { TALL_FRAME, WIDE_FRAME, type Point } from '../types/star-map';

export interface SkyLayout {
	wide: Point[];
	tall: Point[];
	near: [number, number][]; // each star with its 2 closest, as index pairs
}

// The longest stretch of work before the page gets the main thread back.
const SLICE_MS = 12;
// From this count t-SNE shows the groups. Fewer stars have no neighbourhoods to speak of, and
// metric MDS keeps their distances.
const TSNE_MIN_STARS = 13;

// The loops below yield between rounds, which is where `layoutSky` can take a break.
type Work<T> = Generator<void, T>;

export async function layoutSky(vectors: Float32Array[]): Promise<SkyLayout> {
	const work = layoutSteps(vectors);
	let sliceStart = performance.now();
	let step = work.next();
	while (!step.done) {
		if (performance.now() - sliceStart >= SLICE_MS) {
			await new Promise((resolve) => setTimeout(resolve));
			sliceStart = performance.now();
		}
		step = work.next();
	}
	return step.value;
}

function* layoutSteps(vectors: Float32Array[]): Work<SkyLayout> {
	const distances = yield* cosineDistances(vectors);
	const start = yield* classical(distances);
	const count = vectors.length;
	const grouped = count >= TSNE_MIN_STARS;
	const flat = grouped
		? yield* tsne(distances, start, Math.min(8, (count - 1) / 3))
		: yield* smacof(distances, start);
	const wide = yield* place(flat, WIDE_FRAME.width, WIDE_FRAME.height, grouped ? 46 : 90);
	// The long axis of the picture runs down the tall frame, so it is placed sideways and turned.
	const turned = yield* place(flat, TALL_FRAME.height, TALL_FRAME.width, grouped ? 38 : 70);
	return { wide, tall: turned.map(([x, y]) => [y, x]), near: nearPairs(distances) };
}

function sum(values: number[]): number {
	return values.reduce((total, value) => total + value, 0);
}

function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
	let total = 0;
	for (let i = 0; i < a.length; i++) total += a[i] * b[i];
	return total;
}

// Embeddings have length 1, so the dot product is the cosine.
function* cosineDistances(vectors: Float32Array[]): Work<number[][]> {
	const distances: number[][] = [];
	for (const a of vectors) {
		distances.push(vectors.map((b) => Math.max(0, 1 - dot(a, b))));
		yield;
	}
	return distances;
}

// Classical scaling by power iteration: a start for the two iterative layouts that involves no
// random numbers.
function* classical(distances: number[][]): Work<Point[]> {
	const count = distances.length;
	const squares = distances.map((row) => row.map((d) => d * d));
	const rowMeans = squares.map((row) => sum(row) / count);
	const mean = sum(rowMeans) / count;
	const gram = squares.map((row, i) =>
		row.map((square, j) => -0.5 * (square - rowMeans[i] - rowMeans[j] + mean))
	);
	const points: Point[] = distances.map(() => [0, 0]);
	for (const axis of [0, 1]) {
		let vector = gram.map((_, i) => Math.sin(i + 1 + axis));
		let length = 0;
		for (let round = 0; round < 500; round++) {
			const next = gram.map((row) => dot(row, vector));
			length = Math.hypot(...next);
			// The length is 0 when all distances are 0.
			vector = next.map((value) => value / (length || 1));
			yield;
		}
		for (let i = 0; i < count; i++) {
			points[i][axis] = vector[i] * Math.sqrt(length);
			for (let j = 0; j < count; j++) gram[i][j] -= length * vector[i] * vector[j];
		}
	}
	return points;
}

// Metric MDS (SMACOF): moves the points until their distances match the vector distances.
function* smacof(distances: number[][], start: Point[]): Work<Point[]> {
	const others = start.length - 1 || 1;
	let points = start;
	for (let round = 0; round < 600; round++) {
		points = points.map(([x, y], i) => {
			let nextX = 0;
			let nextY = 0;
			points.forEach(([otherX, otherY], j) => {
				if (i === j) return;
				const length = Math.hypot(x - otherX, y - otherY) || 1e-9;
				nextX += otherX + (distances[i][j] * (x - otherX)) / length;
				nextY += otherY + (distances[i][j] * (y - otherY)) / length;
			});
			return [nextX / others, nextY / others];
		});
		yield;
	}
	return points;
}

function* tsne(distances: number[][], start: Point[], perplexity: number): Work<Point[]> {
	const count = distances.length;
	const target = Math.log2(perplexity);
	const conditional: number[][] = [];
	for (let i = 0; i < count; i++) {
		const squares = distances[i].map((d) => d * d);
		// Measured from the nearest neighbour, a row cannot underflow to all zeros. Several equal
		// passages drive the precision high enough for that.
		const nearest = Math.min(...squares.filter((_, j) => j !== i));
		let low = 1e-3;
		let high = 1e4;
		let precision = 1;
		let row: number[] = [];
		// Searches the precision that gives this star the wanted number of neighbours.
		for (let round = 0; round < 60; round++) {
			row = squares.map((square, j) => (j === i ? 0 : Math.exp((nearest - square) * precision)));
			const total = sum(row);
			row = row.map((value) => value / total);
			const entropy = -sum(row.map((value) => (value > 0 ? value * Math.log2(value) : 0)));
			if (Math.abs(entropy - target) < 1e-4) break;
			if (entropy > target) low = precision;
			else high = precision;
			precision = high > 9e3 ? precision * 2 : (low + high) / 2;
		}
		conditional.push(row);
		yield;
	}
	const joint = conditional.map((row, i) =>
		row.map((value, j) => (value + conditional[j][i]) / (2 * count))
	);
	let points: Point[] = start.map(([x, y]) => [x * 1e-2, y * 1e-2]);
	let velocity: Point[] = start.map(() => [0, 0]);
	for (let round = 0; round < 3000; round++) {
		const exaggeration = round < 200 ? 6 : 1;
		const momentum = round < 250 ? 0.5 : 0.8;
		const kernel = points.map((a) =>
			points.map((b) => 1 / (1 + (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2))
		);
		let kernelSum = 0;
		kernel.forEach((row, i) =>
			row.forEach((value, j) => {
				if (i !== j) kernelSum += value;
			})
		);
		const gradient = points.map((a, i) => {
			let x = 0;
			let y = 0;
			points.forEach((b, j) => {
				if (i === j) return;
				const force = 4 * (exaggeration * joint[i][j] - kernel[i][j] / kernelSum) * kernel[i][j];
				x += force * (a[0] - b[0]);
				y += force * (a[1] - b[1]);
			});
			return [x, y];
		});
		velocity = velocity.map(([x, y], i) => [
			momentum * x - 12 * gradient[i][0],
			momentum * y - 12 * gradient[i][1]
		]);
		points = points.map(([x, y], i) => [x + velocity[i][0], y + velocity[i][1]]);
		yield;
	}
	return points;
}

// Turns the points so that their widest direction runs along x, then stretches them over the frame.
function fit(points: Point[], width: number, height: number): Point[] {
	const meanX = sum(points.map(([x]) => x)) / points.length;
	const meanY = sum(points.map(([, y]) => y)) / points.length;
	const centred = points.map(([x, y]) => [x - meanX, y - meanY]);
	const xx = sum(centred.map(([x]) => x * x));
	const xy = sum(centred.map(([x, y]) => x * y));
	const yy = sum(centred.map(([, y]) => y * y));
	const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	const rotated = centred.map(([x, y]) => [x * cos + y * sin, -x * sin + y * cos]);
	const [xs, ys] = [0, 1].map((axis) => {
		const values = rotated.map((point) => point[axis]);
		const low = Math.min(...values);
		const range = Math.max(...values) - low;
		const size = axis === 0 ? width : height;
		// A flat axis holds only rounding noise, which must not be stretched over the frame.
		return values.map((value) => (range > 1e-6 ? ((value - low) / range) * size : size / 2));
	});
	return xs.map((x, i) => [x, ys[i]]);
}

// Fits the points into the frame and pushes apart those that are closer than `gap`.
function* place(flat: Point[], width: number, height: number, gap: number): Work<Point[]> {
	let points = fit(flat, width, height);
	for (let round = 0; round < 800; round++) {
		for (let i = 0; i < points.length; i++) {
			for (let j = i + 1; j < points.length; j++) {
				let dx = points[i][0] - points[j][0];
				let dy = points[i][1] - points[j][1];
				// Two stars on the same spot have no direction to part in, so they get one.
				if (!dx && !dy) [dx, dy] = [Math.cos(j), Math.sin(j)];
				const length = Math.hypot(dx, dy);
				if (length >= gap) continue;
				const push = ((gap - length) / 2 / length) * 0.6;
				points[i][0] += dx * push;
				points[i][1] += dy * push;
				points[j][0] -= dx * push;
				points[j][1] -= dy * push;
			}
		}
		points = points.map(([x, y]) => [
			Math.min(width, Math.max(0, x)),
			Math.min(height, Math.max(0, y))
		]);
		yield;
	}
	return points.map(([x, y]) => [Math.round(x), Math.round(y)]);
}

function nearPairs(distances: number[][]): [number, number][] {
	const pairs = new Map<string, [number, number]>();
	distances.forEach((row, i) => {
		row
			.map((_, j) => j)
			.filter((j) => j !== i)
			.sort((a, b) => row[a] - row[b])
			.slice(0, 2)
			.forEach((j) => {
				const pair: [number, number] = [Math.min(i, j), Math.max(i, j)];
				pairs.set(pair.join('-'), pair);
			});
	});
	return [...pairs.values()];
}
