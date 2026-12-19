// Bundle both entry points so the packaged extension does not need node_modules.
import * as esbuild from 'esbuild';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const context = await esbuild.context({
	entryPoints: ['src/extension.ts', 'src/renderWorker.ts'],
	bundle: true,
	format: 'cjs',
	platform: 'node',
	target: 'node20',
	outdir: 'dist',
	external: ['vscode'],
	sourcemap: !production,
	minify: production,
	logLevel: 'info',
});

if (watch) {
	await context.watch();
} else {
	await context.rebuild();
	await context.dispose();
}
