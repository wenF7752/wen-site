import { describe, expect, it } from 'vitest';
import { PAGES, pageHead, SITE, type PagePath } from './pages';

const PATHS: PagePath[] = ['/', '/match', '/eval', '/map'];

describe('pages', () => {
	it('lists the four pages with their sitemap priorities', () => {
		expect(SITE).toBe('https://wenfang.dev');
		expect(Object.entries(PAGES).map(([path, page]) => [path, page.priority])).toEqual([
			['/', '1.0'],
			['/match', '0.8'],
			['/eval', '0.8'],
			['/map', '0.8']
		]);
	});

	it.each(PATHS)('gives %s a title, a short description and its own address', (path) => {
		const head = pageHead(path);
		expect(head?.path).toBe(path);
		expect(head?.title).toContain('Wen Fang');
		expect(head?.description).toBeTruthy();
		expect(head?.description.length).toBeLessThanOrEqual(160);
	});

	it('gives no two pages the same title or description', () => {
		const pages = Object.values(PAGES);
		expect(new Set(pages.map((page) => page.title)).size).toBe(PATHS.length);
		expect(new Set(pages.map((page) => page.description)).size).toBe(PATHS.length);
	});

	it('gives link preview data to the homepage only', () => {
		expect(PATHS.filter((path) => PAGES[path].social)).toEqual(['/']);
	});

	it.each(['/nothing', '/match/email', '/api/chat', '', 'constructor'])(
		'gives null for the unknown address "%s"',
		(pathname) => {
			expect(pageHead(pathname)).toBeNull();
		}
	);
});
