/**
 * Syntax highlighting for printed code with highlight.js, split into one HTML
 * string per line so that every line can carry its own line number.
 */
import hljs from 'highlight.js/lib/common';
import apache from 'highlight.js/lib/languages/apache';
import awk from 'highlight.js/lib/languages/awk';
import clojure from 'highlight.js/lib/languages/clojure';
import cmake from 'highlight.js/lib/languages/cmake';
import dart from 'highlight.js/lib/languages/dart';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import dos from 'highlight.js/lib/languages/dos';
import elixir from 'highlight.js/lib/languages/elixir';
import erlang from 'highlight.js/lib/languages/erlang';
import fortran from 'highlight.js/lib/languages/fortran';
import fsharp from 'highlight.js/lib/languages/fsharp';
import gradle from 'highlight.js/lib/languages/gradle';
import groovy from 'highlight.js/lib/languages/groovy';
import handlebars from 'highlight.js/lib/languages/handlebars';
import haskell from 'highlight.js/lib/languages/haskell';
import http from 'highlight.js/lib/languages/http';
import julia from 'highlight.js/lib/languages/julia';
import latex from 'highlight.js/lib/languages/latex';
import matlab from 'highlight.js/lib/languages/matlab';
import nginx from 'highlight.js/lib/languages/nginx';
import nix from 'highlight.js/lib/languages/nix';
import ocaml from 'highlight.js/lib/languages/ocaml';
import powershell from 'highlight.js/lib/languages/powershell';
import properties from 'highlight.js/lib/languages/properties';
import protobuf from 'highlight.js/lib/languages/protobuf';
import scala from 'highlight.js/lib/languages/scala';
import vim from 'highlight.js/lib/languages/vim';
import * as path from 'path';
import { escapeHtml, unescapeHtml } from './html';

// `lib/common` has the ~35 most popular languages; add others that are common in repositories.
const EXTRA_LANGUAGES = {
	apache, awk, clojure, cmake, dart, dockerfile, dos, elixir, erlang, fortran, fsharp, gradle, groovy, handlebars,
	haskell, http, julia, latex, matlab, nginx, nix, ocaml, powershell, properties, protobuf, scala, vim,
};
for (const [name, language] of Object.entries(EXTRA_LANGUAGES)) {
	if (!hljs.getLanguage(name)) {
		hljs.registerLanguage(name, language);
	}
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
	return candidate && candidate !== 'plaintext' && hljs.getLanguage(candidate) ? candidate : undefined;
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
export function highlightLines(text: string, language: string | undefined): string[] {
	// A final newline would only add an empty, numbered line at the end of the printout.
	const normalized = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
	if (language && normalized.length <= MAX_HIGHLIGHT_LENGTH) {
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
		const language = fence ? knownLanguage(fence) : undefined;
		if (!language || code.length > MAX_HIGHLIGHT_LENGTH || code.includes('<span')) {
			return block;
		}
		try {
			const highlighted = hljs.highlight(unescapeHtml(code), { language, ignoreIllegals: true }).value;
			return `<pre${preAttributes}><code${codeAttributes}>${highlighted}</code></pre>`;
		} catch {
			return block;
		}
	});
}
