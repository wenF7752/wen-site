import adapter from '@sveltejs/adapter-vercel';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		adapter: adapter({
			runtime: 'nodejs22.x'
		}),
		// Every stylesheet of the site is under this size, so the first paint waits for no second request.
		inlineStyleThreshold: 100_000
	}
};

export default config;
