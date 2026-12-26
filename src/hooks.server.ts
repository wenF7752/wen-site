import type { Handle } from '@sveltejs/kit';

// SvelteKit preloads scripts and styles by default and leaves fonts out.
export const handle: Handle = ({ event, resolve }) =>
	resolve(event, { preload: ({ type }) => type === 'js' || type === 'css' || type === 'font' });
