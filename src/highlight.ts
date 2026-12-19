/**
 * Syntax highlighting for printed code with highlight.js, split into one HTML
 * string per line so that every line can carry its own line number.
 */
import * as path from 'path';
import { escapeHtml, unescapeHtml } from './html';

function grammars(): typeof import('./grammars') {
	return require('./grammars');
}

/** VS Code language ids (and code fence tags) whose highlight.js name differs. */
const LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
	bat: 'dos',
	'cuda-cpp': 'cpp',
	dockercompose: 'yaml',
	dotenv: 'bash',
	'github-actions-workflow': 'yaml',
	html: 'xml',
	javascriptreact: 'javascript',
	jsonc: 'json',
	jsonl: 'json',
	'objective-c': 'objectivec',
	'objective-cpp': 'objectivec',
	postcss: 'css',
	proto3: 'protobuf',
	razor: 'xml',
	shellscript: 'bash',
	svelte: 'xml',
	tex: 'latex',
	toml: 'ini',
	typescriptreact: 'typescript',
	vb: 'vbnet',
	vue: 'xml',
	xsl: 'xml',
};

/** Above this many characters highlighting gets slow, so the text is printed plain. */
export const MAX_HIGHLIGHT_LENGTH = 1_000_000;

function knownLanguage(name: string): string | undefined {
	const candidate = Object.hasOwn(LANGUAGE_ALIASES, name) ? LANGUAGE_ALIASES[name] : name;
	return candidate && candidate !== 'plaintext' && grammars().getLanguage(candidate) ? candidate : undefined;
}

/**
 * The highlight.js language for a document, or undefined to print it plain.
 * Falls back to the file extension for languages highlight.js knows under
 * another name, but respects a document deliberately set to Plain Text.
 */
export function highlightLanguage(languageId: string, fileName = ''): string | undefined {
	if (languageId === 'plaintext') {
		return undefined;
	}
	return knownLanguage(languageId) ?? knownLanguage(path.extname(fileName).slice(1).toLowerCase());
}

/**
 * Splits highlighted HTML into lines. highlight.js spans can cross line
 * breaks (block comments, template strings), so each line closes the spans
 * that are still open and the next line reopens them.
 */
export function splitHighlightedHtml(html: string): string[] {
	const lines: string[] = [];
	const open: string[] = [];
	let current = '';
	for (const [token] of html.matchAll(/<span\b[^>]*>|<\/span>|\n|[^<\n]+|</g)) {
		if (token === '\n') {
			lines.push(current + '</span>'.repeat(open.length));
			current = open.join('');
		} else if (token === '</span>') {
			open.pop();
			current += token;
		} else {
			if (token.startsWith('<span')) {
				open.push(token);
			}
			current += token;
		}
	}
	lines.push(current + '</span>'.repeat(open.length));
	return lines;
}

/** The document as one HTML string per line, highlighted when a language is given. */
export function highlightLines(text: string, languageId: string | undefined, fileName = ''): string[] {
	// A final newline would only add an empty, numbered line at the end of the printout.
	const normalized = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
	const language = languageId && normalized.length <= MAX_HIGHLIGHT_LENGTH ? highlightLanguage(languageId, fileName) : undefined;
	if (language) {
		const hljs = grammars();
		try {
			return splitHighlightedHtml(hljs.highlight(normalized, { language, ignoreIllegals: true }).value);
		} catch {
			// Print it plain instead.
		}
	}
	return normalized.split('\n').map(escapeHtml);
}

/** Highlights fenced code blocks in rendered Markdown that the renderer left plain. */
export function highlightCodeBlocks(html: string): string {
	return html.replace(/<pre([^>]*)><code([^>]*)>([\s\S]*?)<\/code><\/pre>/g, (block, preAttributes: string, codeAttributes: string, code: string) => {
		const fence = /\blanguage-([\w#+.-]+)/.exec(codeAttributes)?.[1]?.toLowerCase();
		if (!fence || code.length > MAX_HIGHLIGHT_LENGTH || code.includes('<span')) {
			return block;
		}
		const language = knownLanguage(fence);
		if (!language) {
			return block;
		}
		try {
			const highlighted = grammars().highlight(unescapeHtml(code), { language, ignoreIllegals: true }).value;
			return `<pre${preAttributes}><code${codeAttributes}>${highlighted}</code></pre>`;
		} catch {
			return block;
		}
	});
}
