// Runs one command of this folder: `node evals/gate/run.mjs <command> [args]`. The star map
// recorder runs through it too, as `../star-map/record`. Vite compiles the TypeScript and
// resolves the SvelteKit imports, which plain Node cannot.

import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const root = path('../../');
const [command, ...args] = process.argv.slice(2);

process.loadEnvFile(`${root}.env`);

const { module } = await runnerImport(path(`./${command}.ts`), {
	root,
	configFile: false,
	logLevel: 'warn',
	resolve: {
		alias: {
			$lib: path('../../src/lib'),
			'$env/dynamic/private': path('./env.ts'),
			'$env/dynamic/public': path('./env.ts')
		}
	}
});
await module.main(args);
// An open client would keep the process alive.
process.exit(0);
