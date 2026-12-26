import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followUps, RECORDED_QUESTIONS, WELCOME_QUESTIONS } from '$lib/chat/questions';
import { portfolioContent } from '$lib/data/portfolio-content';
import recording from '$lib/data/question-vectors.json';
import { closestStars, splitVectors } from '$lib/map/ranks';
import { LogSafeError } from '$lib/server/log-safe';
import { VECTOR_SIZE } from '$lib/types/star-map';
import { retrieve } from './retrieval';

vi.mock('$env/dynamic/private', () => ({ env: { OPENAI_API_KEY: 'test-key' } }));
vi.mock('$lib/map/ranks', { spy: true });

const fetchStub = vi.fn<typeof fetch>();
const signal = new AbortController().signal;

const vectorsOf = (file: string) =>
	splitVectors(new Uint8Array(readFileSync(new URL(`../../data/${file}`, import.meta.url))).buffer);
const passageVectors = vectorsOf('star-map-wen.bin');
const questionVectors = vectorsOf('question-vectors.bin');

const embedsAs = (vector: ArrayLike<number>) =>
	fetchStub.mockResolvedValue(
		new Response(JSON.stringify({ data: [{ embedding: Array.from(vector) }] }), {
			headers: { 'content-type': 'application/json' }
		})
	);

beforeEach(() => vi.stubGlobal('fetch', fetchStub));

afterEach(() => {
	fetchStub.mockReset();
	vi.unstubAllGlobals();
});

describe('retrieve', () => {
	it('makes no request for a recorded question', async () => {
		for (const question of RECORDED_QUESTIONS) await retrieve(question, signal);

		expect(fetchStub).not.toHaveBeenCalled();
	});

	it('makes one embedding request and no other for a typed question', async () => {
		embedsAs(passageVectors[7]);

		const { context, confidence } = await retrieve('Does Wen write tests?', signal);

		expect(fetchStub).toHaveBeenCalledOnce();
		expect(fetchStub.mock.calls[0][0]).toBe('https://api.openai.com/v1/embeddings');
		expect(JSON.parse(fetchStub.mock.calls[0][1]?.body as string).input).toEqual([
			'Does Wen write tests?'
		]);
		expect(context.startsWith(portfolioContent[7].text)).toBe(true);
		expect(confidence).toBe('high');
	});

	it.each([0, 5, 9])(
		'gives the five passages of a plain sort, for recorded question %i',
		async (i) => {
			const scores = passageVectors.map((passage) =>
				passage.reduce((sum, value, k) => sum + value * questionVectors[i][k], 0)
			);
			const best = scores
				.map((_, star) => star)
				.sort((a, b) => scores[b] - scores[a])
				.slice(0, 5);

			const { context } = await retrieve(RECORDED_QUESTIONS[i], signal);

			expect(context).toBe(best.map((star) => portfolioContent[star].text).join('\n\n---\n\n'));
		}
	);

	it.each([
		[0.2499, 'low'],
		[0.25, 'medium'],
		[0.4499, 'medium'],
		[0.45, 'high']
	])('rates a best score of %f as %s', async (similarity, confidence) => {
		vi.mocked(closestStars).mockReturnValueOnce([{ star: 0, similarity }]);

		expect((await retrieve(RECORDED_QUESTIONS[0], signal)).confidence).toBe(confidence);
	});

	it('names each category once, in the order of the passages', async () => {
		const of = (category: string) =>
			portfolioContent.flatMap(({ metadata }, star) =>
				metadata.category === category ? [star] : []
			);
		const stars = [of('projects')[0], of('skills')[0], of('projects')[1], of('background')[0]];
		vi.mocked(closestStars).mockReturnValueOnce(stars.map((star) => ({ star, similarity: 0.5 })));

		const { categories } = await retrieve(RECORDED_QUESTIONS[0], signal);

		expect(categories).toEqual(['projects', 'skills', 'background']);
	});

	it('finds no category when nothing is close', async () => {
		embedsAs(new Float32Array(VECTOR_SIZE));

		expect(await retrieve('What is the weather?', signal)).toEqual({
			confidence: 'low',
			categories: [],
			context: 'No relevant context found in the portfolio.'
		});
	});

	it('throws a LogSafeError when the question cannot be embedded', async () => {
		fetchStub.mockResolvedValue(new Response('SECRET', { status: 500 }));

		await expect(retrieve('A typed question', signal)).rejects.toThrow(LogSafeError);
	});
});

describe('the recorded questions', () => {
	// This fails after an edit of a question until the vectors are recorded again.
	it('has one vector for each question of the site', () => {
		expect(recording.questions).toEqual(RECORDED_QUESTIONS);
		expect(questionVectors).toHaveLength(RECORDED_QUESTIONS.length);
		expect(RECORDED_QUESTIONS).toEqual(expect.arrayContaining([...WELCOME_QUESTIONS]));
		expect(RECORDED_QUESTIONS).toEqual(expect.arrayContaining(followUps([], Infinity)));
	});

	it('never follows up with a category that is left out', () => {
		const offered = followUps(
			['background', 'skills', 'projects', 'philosophy', 'experience'],
			Infinity
		);

		expect(offered.sort()).toEqual([
			'How does Wen use AI in his development workflow?',
			'What does the Architect-Build-Validate-Ship pipeline look like?'
		]);
		expect(followUps([], 3)).toHaveLength(3);
	});
});
