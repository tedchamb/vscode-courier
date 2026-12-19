import * as path from 'path';
import { Worker } from 'worker_threads';
import { highlightCodeBlocks, highlightLanguage, highlightLines, MAX_HIGHLIGHT_LENGTH } from './highlight';
import { renderCodePage, type CodePageOptions } from './html';
import { expandTabs, normalizeNewlines } from './text';

export type RenderJob =
	| { kind: 'code'; text: string; languageId?: string; tabSize: number; page: Omit<CodePageOptions, 'lines'> }
	| { kind: 'markdown'; text: string };

/** VS Code highlights fences synchronously, before Courier gets the rendered HTML. */
export function shouldOfferSource(text: string): boolean {
	return text.length > MAX_HIGHLIGHT_LENGTH || (text.length >= 64_000 && (text.includes('```') || text.includes('~~~')));
}

export function render(job: RenderJob): string {
	if (job.kind === 'markdown') {
		return highlightCodeBlocks(job.text);
	}
	const language = job.languageId && highlightLanguage(job.languageId, job.page.title);
	const lines = highlightLines(expandTabs(normalizeNewlines(job.text), job.tabSize), language);
	return renderCodePage({ ...job.page, lines });
}

export async function renderAsync(job: RenderJob): Promise<string> {
	// Worker startup costs more than rendering a small document.
	if (job.text.length < 32_000) {
		return render(job);
	}
	return new Promise((resolve, reject) => {
		const worker = new Worker(path.join(__dirname, 'renderWorker.js'), { workerData: job });
		const onExit = (code: number) => reject(new Error(`Print renderer exited without a result (code ${code}).`));
		worker.once('message', (html: string) => {
			worker.off('exit', onExit);
			resolve(html);
		});
		worker.once('error', reject);
		worker.once('exit', onExit);
	});
}
