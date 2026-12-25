import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	// The match pages import the sample posting from evals/, which the dev server refuses by default.
	server: { fs: { allow: ['evals'] } }
});
