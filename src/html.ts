/**
 * Builds the self-contained web pages Courier opens in the local browser for
 * printing. Everything a page needs is inline, and its Content-Security-Policy
 * only lets the page's own print script run.
 */

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, char => ESCAPES[char]);
}

/** Decodes the entities that renderers put in text and attribute values. Unknown entities are left alone. */
export function unescapeHtml(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, body: string) => {
		if (body.startsWith('#')) {
			const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
			return Number.isInteger(code) && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
		}
		const name = body.toLowerCase();
		return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : entity;
	});
}

const MONOSPACE_FALLBACK = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", "Courier New", monospace';

/** A CSS font-family list that starts with the preferred fonts, cleaned so a setting cannot break out of the style sheet. */
export function cssFontFamily(preferred: string): string {
	let safe = preferred.replace(/[^\w\s,'".-]/g, '');
	if ((safe.match(/"/g) ?? []).length % 2 !== 0 || (safe.match(/'/g) ?? []).length % 2 !== 0) {
		safe = safe.replace(/["']/g, '');
	}
	safe = safe.trim().replace(/^,+|,+$/g, '').trim();
	return safe ? `${safe}, ${MONOSPACE_FALLBACK}` : MONOSPACE_FALLBACK;
}

/** A double-quoted CSS string. `<` is escaped too so the value can never close the style element. */
function cssString(text: string): string {
	return `"${text.replace(/[\\"<\u0000-\u001f\u007f]/g, char => `\\${char.charCodeAt(0).toString(16)} `)}"`;
}

function points(value: number, fallback: number): string {
	return `${Number.isFinite(value) && value > 0 ? value : fallback}pt`;
}

export interface PageOptions {
	/** Shown in the browser tab, the header and the page footer. */
	title: string;
	/** Where the document lives, for the header. */
	location: string;
	/** When it was printed, already formatted for the reader. */
	printedAt: string;
	/** Show the title, location and date above the document. */
	header: boolean;
	/** Open the print dialog as soon as the page has loaded. */
	autoPrint: boolean;
	/** Random value that allows the page's own script under the CSP. */
	nonce: string;
	/** Preferred fonts for code, in CSS font-family syntax. */
	fontFamily: string;
}

export interface CodePageOptions extends PageOptions {
	/**
	 * One HTML string per line, already escaped (and highlighted). Tabs should
	 * be expanded to spaces: the hanging indent for wrapped lines shifts the
	 * browser's tab stops.
	 */
	lines: readonly string[];
	/** Number of the first line. */
	firstLine: number;
	lineNumbers: boolean;
	/** Font size in points. */
	fontSize: number;
}

export interface ImagePageOptions extends PageOptions {
	/** A data: URI. */
	src: string;
	alt: string;
}

export interface MarkdownPageOptions extends PageOptions {
	/** Rendered Markdown. */
	bodyHtml: string;
}

const BASE_CSS = `
:root { color-scheme: light; --fg: #1f2328; --muted: #59636e; --rule: #d1d9e0; --wash: #f6f8fa; }
* { box-sizing: border-box; }
html { background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; color: var(--fg); background: #fff; font: 10.5pt/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
.toolbar { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 20px; padding: 10px 0; color: var(--muted); background: #fff; border-bottom: 1px solid var(--rule); font-size: 10pt; }
.toolbar button { padding: 4px 14px; font: inherit; color: var(--fg); background: var(--wash); border: 1px solid var(--rule); border-radius: 6px; cursor: pointer; }
.doc-header { margin: 0 0 10pt; padding-bottom: 6pt; border-bottom: 1px solid var(--rule); }
.doc-header h1 { margin: 0; font-size: 12pt; font-weight: 600; overflow-wrap: anywhere; }
.doc-header p { display: flex; justify-content: space-between; gap: 16pt; margin: 2pt 0 0; color: var(--muted); font-size: 8pt; }
.doc-header .where { overflow-wrap: anywhere; }
.doc-header time { flex: none; }
@media screen {
	body { padding: 0 24px 48px; }
	.toolbar, .doc-header, main { max-width: 1040px; margin-left: auto; margin-right: auto; }
}
@media print {
	.toolbar { display: none; }
}
`;

/** Syntax colors for highlight.js classes, after GitHub's light theme. */
const THEME_CSS = `
.hljs-comment, .hljs-quote { color: #6e7781; font-style: italic; }
.hljs-keyword, .hljs-selector-tag, .hljs-type, .hljs-template-tag, .hljs-doctag, .hljs-meta .hljs-keyword { color: #cf222e; }
.hljs-string, .hljs-regexp, .hljs-meta .hljs-string, .hljs-char.escape_ { color: #0a3069; }
.hljs-number, .hljs-literal, .hljs-variable, .hljs-template-variable, .hljs-attr, .hljs-attribute, .hljs-selector-attr, .hljs-selector-class, .hljs-selector-id, .hljs-symbol, .hljs-bullet, .hljs-link, .hljs-operator { color: #0550ae; }
.hljs-title, .hljs-title.class_, .hljs-title.function_, .hljs-section { color: #8250df; }
.hljs-built_in, .hljs-name, .hljs-selector-pseudo { color: #116329; }
.hljs-meta { color: #953800; }
.hljs-params, .hljs-subst { color: var(--fg); }
.hljs-addition { color: #116329; background: #dafbe1; }
.hljs-deletion { color: #82071e; background: #ffebe9; }
.hljs-emphasis { font-style: italic; }
.hljs-strong, .hljs-section { font-weight: 600; }
`;

const MARKDOWN_CSS = `
.markdown { line-height: 1.55; overflow-wrap: break-word; }
.markdown > :first-child { margin-top: 0; }
.markdown h1, .markdown h2, .markdown h3, .markdown h4, .markdown h5, .markdown h6 { margin: 1.3em 0 0.5em; font-weight: 600; line-height: 1.25; break-after: avoid; }
.markdown h1 { padding-bottom: 0.25em; font-size: 1.9em; border-bottom: 1px solid var(--rule); }
.markdown h2 { padding-bottom: 0.25em; font-size: 1.45em; border-bottom: 1px solid var(--rule); }
.markdown h3 { font-size: 1.2em; }
.markdown h4 { font-size: 1em; }
.markdown h5 { font-size: 0.9em; }
.markdown h6 { font-size: 0.85em; color: var(--muted); }
.markdown p, .markdown ul, .markdown ol, .markdown dl, .markdown table, .markdown pre, .markdown blockquote { margin: 0 0 0.9em; }
.markdown ul, .markdown ol { padding-left: 2em; }
.markdown li + li { margin-top: 0.2em; }
.markdown li:has(> input[type="checkbox"]) { list-style: none; }
.markdown input[type="checkbox"] { margin: 0 0.35em 0 -1.4em; vertical-align: middle; }
.markdown a { color: #0969da; text-decoration: none; }
.markdown code { padding: 0.1em 0.35em; font-family: var(--mono); font-size: 0.88em; background: var(--wash); border-radius: 4px; }
.markdown pre { padding: 10px 12px; font-family: var(--mono); font-size: 0.85em; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--wash); border-radius: 6px; }
.markdown pre code { padding: 0; font-size: inherit; background: none; border-radius: 0; }
.markdown blockquote { padding: 0 1em; color: var(--muted); border-left: 0.25em solid var(--rule); }
.markdown table { border-collapse: collapse; }
.markdown th, .markdown td { padding: 4px 10px; border: 1px solid var(--rule); }
.markdown th { font-weight: 600; background: var(--wash); }
.markdown tr { break-inside: avoid; }
.markdown img { max-width: 100%; height: auto; }
.markdown hr { height: 0; margin: 1.5em 0; border: 0; border-top: 1px solid var(--rule); }
/* KaTeX output carries both MathML and HTML for the same formula. Without KaTeX's style sheet the HTML is a mess, so let the browser draw the MathML. */
.markdown .katex-html { display: none; }
`;

/** Wrapped lines continue under their own indentation, up to this many columns. */
const MAX_WRAP_INDENT = 24;

/** The number of spaces a (highlighted) line starts with. */
export function leadingSpaces(html: string): number {
	// Reads consecutive tags and runs of spaces from the start, and stops at anything else.
	const tokens = html.match(/<[^>]*>| +/gy) ?? [];
	return tokens.reduce((count, token) => (token.startsWith(' ') ? count + token.length : count), 0);
}

/** Prints the document's lines with optional line numbers. Long lines wrap rather than run off the page. */
export function renderCodePage(options: CodePageOptions): string {
	const lastLine = options.firstLine + Math.max(options.lines.length, 1) - 1;
	// A wrapped line continues two columns in from its own indentation (--indent), like an editor's
	// word wrap, so a continuation never looks like a line of its own.
	const css = `
.code { font-family: var(--mono); font-size: ${points(options.fontSize, 9)}; line-height: 1.35; }
.line { display: flex; min-height: 1.35em; break-inside: avoid; }
.src { flex: 1 1 auto; min-width: 0; padding-left: calc((var(--indent, 0) + 2) * 1ch); text-indent: calc((var(--indent, 0) + 2) * -1ch); white-space: pre-wrap; overflow-wrap: anywhere; }
.numbered .line::before { content: attr(data-n); flex: none; width: ${String(lastLine).length}ch; margin-right: 1ch; color: #8c959f; text-align: right; }
.numbered .src { padding-left: calc((var(--indent, 0) + 3) * 1ch); border-left: 1px solid var(--rule); }
`;
	const lines = options.lines
		.map((line, index) => {
			const indent = Math.min(leadingSpaces(line), MAX_WRAP_INDENT);
			const style = indent > 0 ? ` style="--indent: ${indent}"` : '';
			return `<div class="line" data-n="${options.firstLine + index}"${style}><span class="src">${line}</span></div>`;
		})
		.join('\n');
	return page(options, css, `<div class="code${options.lineNumbers ? ' numbered' : ''}">\n${lines}\n</div>`);
}

/** Prints an image, scaled down to fit the page. */
export function renderImagePage(options: ImagePageOptions): string {
	const css = `
.image { display: flex; justify-content: center; }
.image img { display: block; max-width: 100%; height: auto; }
@media print { .image img { max-height: ${options.header ? 85 : 95}vh; object-fit: contain; } }
`;
	return page(options, css, `<div class="image"><img src="${escapeHtml(options.src)}" alt="${escapeHtml(options.alt)}"></div>`);
}

/** Prints rendered Markdown. Remote (https) images are allowed to load, like in the Markdown preview. */
export function renderMarkdownPage(options: MarkdownPageOptions): string {
	return page(options, MARKDOWN_CSS, `<article class="markdown">\n${options.bodyHtml}\n</article>`, { remoteImages: true });
}

function page(options: PageOptions, css: string, content: string, policy: { remoteImages?: boolean } = {}): string {
	const nonce = escapeHtml(options.nonce);
	const csp = ["default-src 'none'", `img-src data:${policy.remoteImages ? ' https:' : ''}`, "style-src 'unsafe-inline'", `script-src 'nonce-${nonce}'`].join('; ');
	// Page margin boxes (Chrome and Edge) put the file name and page number on every page, in
	// place of the browser's own header and footer, which would show the temporary file's path.
	const footer = `
@page {
	margin: 14mm 12mm 16mm;
	@top-left { content: ""; }
	@top-center { content: ""; }
	@top-right { content: ""; }
	@bottom-left { content: ${cssString(options.title)}; font: 8pt -apple-system, "Segoe UI", system-ui, sans-serif; color: #59636e; }
	@bottom-right { content: counter(page) " / " counter(pages); font: 8pt -apple-system, "Segoe UI", system-ui, sans-serif; color: #59636e; }
}`;
	const header = options.header
		? `<header class="doc-header">
<h1>${escapeHtml(options.title)}</h1>
<p><span class="where">${escapeHtml(options.location)}</span><time>${escapeHtml(options.printedAt)}</time></p>
</header>`
		: '';
	const autoPrint = options.autoPrint ? `\nwindow.addEventListener('load', () => setTimeout(() => window.print(), 250));` : '';
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(options.title)}</title>
<style>${footer}
:root { --mono: ${cssFontFamily(options.fontFamily)}; }
${BASE_CSS}${THEME_CSS}${css}</style>
</head>
<body>
<div class="toolbar"><span>Pick any printer on this computer in the print dialog.</span><button type="button" id="print">Print…</button></div>
${header}
<main>
${content}
</main>
<script nonce="${nonce}">
document.getElementById('print').addEventListener('click', () => window.print());${autoPrint}
</script>
</body>
</html>
`;
}

const IMG_TAG = /<img\b[^>]*>/gi;
const SRC_ATTRIBUTE = /\s(data-src|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

function imageSource(tag: string): string | undefined {
	let src: string | undefined;
	for (const match of tag.matchAll(SRC_ATTRIBUTE)) {
		const value = match[2] ?? match[3];
		if (match[1].toLowerCase() === 'data-src') {
			// VS Code's Markdown renderer keeps the original path here and rewrites `src`.
			return value;
		}
		src ??= value;
	}
	return src;
}

/** HTML-escaped sources in document order, including repeated images. */
export function findImageSources(html: string): string[] {
	const sources: string[] = [];
	for (const [tag] of html.matchAll(IMG_TAG)) {
		const source = imageSource(tag);
		if (source) {
			sources.push(source);
		}
	}
	return sources;
}

/** Points images at new sources (data: URIs), keyed by what `findImageSources` returned. */
export function replaceImageSources(html: string, replacementFor: (source: string) => string | undefined): string {
	return html.replace(IMG_TAG, tag => {
		const source = imageSource(tag);
		const replacement = source ? replacementFor(source) : undefined;
		if (replacement === undefined) {
			return tag;
		}
		const withSrc = tag.replace(/\ssrc\s*=\s*(?:"[^"]*"|'[^']*')/i, ` src="${escapeHtml(replacement)}"`);
		return withSrc === tag ? tag.replace(/^<img\b/i, `<img src="${escapeHtml(replacement)}"`) : withSrc;
	});
}
