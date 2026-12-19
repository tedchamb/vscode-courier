// The extension and worker share one on-demand grammar bundle.
import * as esbuild from 'esbuild';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const context = await esbuild.context({
	entryPoints: ['src/extension.ts', 'src/renderWorker.ts', 'src/grammars.ts'],
	bundle: true,
	format: 'cjs',
	platform: 'node',
	target: 'node20',
	outdir: 'dist',
	external: ['vscode', './grammars'],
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
