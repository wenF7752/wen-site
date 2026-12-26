import js from '@eslint/js';
import ts from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';
import svelteConfig from './svelte.config.js';
import globals from 'globals';

export default ts.config(
	js.configs.recommended,
	...ts.configs.recommended,
	...svelte.configs.recommended,
	{
		languageOptions: {
			globals: {
				...globals.browser,
				...globals.node
			}
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: {
				projectService: true,
				extraFileExtensions: ['.svelte'],
				parser: ts.parser,
				svelteConfig
			}
		}
	},
	{
		rules: {
			// The site has no base path, so a plain href is correct without resolve()
			'svelte/no-navigation-without-resolve': 'off'
		}
	},
	{
		// Browser code takes types from a schema file, never a value: a value brings zod into the
		// client chunks.
		files: ['src/**/*.{ts,svelte}'],
		ignores: [
			'src/lib/server/**',
			'src/**/*.server.ts',
			'src/**/+server.ts',
			'src/**/*.spec.ts',
			// The schema files themselves
			'src/lib/types/*-schemas.ts',
			'src/lib/types/eval-gate.ts'
		],
		rules: {
			'@typescript-eslint/no-restricted-imports': [
				'error',
				{
					patterns: [
						{
							group: ['zod', 'zod/**', '**/*-schemas', '**/types/eval-gate'],
							allowTypeImports: true,
							message: 'This brings zod into the browser. Import a type only.'
						}
					]
				}
			]
		}
	},
	{
		ignores: ['build/', '.svelte-kit/', '.vercel/', 'node_modules/', 'research/', 'plans/']
	}
);
