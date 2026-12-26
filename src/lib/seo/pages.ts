// What a search engine or a link preview reads about each page. The layout draws the head from it,
// and the sitemap and the JSON-LD take the address from it.
export const SITE = 'https://wenfang.dev';

export type PagePath = '/' | '/match' | '/eval' | '/map';

export interface PageHead {
	title: string;
	description: string;
	priority: string; // for the sitemap
	social: { title: string; description: string; imageAlt: string } | null; // the homepage only
}

const HOME_TITLE = 'Wen Fang | AI-Native Fullstack Developer (Phoenix)';

// Shorter than the description that Open Graph shows.
export const TWITTER_DESCRIPTION =
	'AI-native fullstack developer in Phoenix, AZ. Builds production web systems with agentic AI workflows.';

export const PAGES: Record<PagePath, PageHead> = {
	'/': {
		title: HOME_TITLE,
		description:
			'Wen Fang is an AI-native fullstack developer in Phoenix, AZ. He builds production web systems with agentic AI workflows. See projects and contact.',
		priority: '1.0',
		social: {
			title: HOME_TITLE,
			description:
				'Wen Fang is an AI-native fullstack developer in Phoenix, AZ. He builds production web systems with agentic AI workflows.',
			imageAlt: 'Wen Fang — AI-Native Fullstack Developer'
		}
	},
	'/match': {
		title: 'JD match | Wen Fang',
		description:
			"Paste a job description and see which requirements Wen Fang's work supports, with quoted sources, and where there is no evidence.",
		priority: '0.8',
		social: null
	},
	'/eval': {
		title: 'Eval gate | Wen Fang',
		description:
			"A recorded evaluation that decides whether a cheaper model may replace the one behind Wen Fang's job description matcher, with every answer.",
		priority: '0.8',
		social: null
	},
	'/map': {
		title: 'Star map | Wen Fang',
		description:
			"Watch keyword search and vector search look for the same answer on a star map of Wen Fang's work, or drop your own file and see its passages become stars.",
		priority: '0.8',
		social: null
	}
};

export function pageHead(pathname: string): (PageHead & { path: PagePath }) | null {
	if (!Object.hasOwn(PAGES, pathname)) return null;
	const path = pathname as PagePath;
	return { ...PAGES[path], path };
}
