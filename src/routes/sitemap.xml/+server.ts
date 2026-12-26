import { PAGES, SITE } from '$lib/seo/pages';
import type { RequestHandler } from './$types.js';

export const prerender = true;

export const GET: RequestHandler = () => {
	const lastmod = new Date().toISOString().split('T')[0];
	const urls = Object.entries(PAGES).map(([path, { priority }]) => ({
		loc: `${SITE}${path}`,
		priority
	}));

	const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap-0.9">
${urls
	.map(
		(u) => `	<url>
		<loc>${u.loc}</loc>
		<lastmod>${lastmod}</lastmod>
		<changefreq>monthly</changefreq>
		<priority>${u.priority}</priority>
	</url>`
	)
	.join('\n')}
</urlset>
`;

	return new Response(body, {
		headers: {
			'Content-Type': 'application/xml; charset=utf-8',
			'Cache-Control': 'max-age=0, s-maxage=3600'
		}
	});
};
