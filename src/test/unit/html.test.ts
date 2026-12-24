import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	cssFontFamily,
	escapeHtml,
	findImageSources,
	leadingSpaces,
	renderCodePage,
	renderImagePage,
	renderMarkdownPage,
	replaceImageSources,
	unescapeHtml,
	type PageOptions,
} from '../../html';

const page: PageOptions = {
	title: 'a<b>.ts',
	location: 'Codespace x: /workspaces/a<b>.ts',
	printedAt: '12/2/2026, 2:00 PM',
	header: true,
	autoPrint: true,
	nonce: 'n0nce',
	fontFamily: '',
};

function styleOf(html: string): string {
	return /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
}

describe('escapeHtml / unescapeHtml', () => {
	it('round-trips special characters', () => {
		const text = `<a href="x">'&'</a>`;
		assert.equal(escapeHtml(text), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
		assert.equal(unescapeHtml(escapeHtml(text)), text);
	});

	it('decodes numeric entities and leaves unknown ones alone', () => {
		assert.equal(unescapeHtml('&#x27;&#39;&nbsp;&bogus;&constructor;&#x110000;'), "'' &bogus;&constructor;&#x110000;");
	});
});

describe('cssFontFamily', () => {
	it('puts the preferred fonts before a monospace fallback', () => {
		assert.match(cssFontFamily("Menlo, Monaco, 'Courier New', monospace"), /^Menlo, Monaco, 'Courier New', monospace, ui-monospace/);
	});

	it('cannot break out of the style sheet', () => {
		const css = cssFontFamily('Fira Code; } body { display: none } </style><script>');
		assert.doesNotMatch(css, /[;{}<>]/);
	});

	it('drops unbalanced quotes', () => {
		assert.doesNotMatch(cssFontFamily('"Fira Code'), /"Fira/);
	});

	it('uses the fallback when nothing is set', () => {
		assert.match(cssFontFamily(''), /^ui-monospace/);
	});
});

describe('renderCodePage', () => {
	const code = renderCodePage({ ...page, lines: ['<span class="hljs-keyword">let</span> a;', ''], firstLine: 9, lineNumbers: true, fontSize: 9 });

	it('numbers lines from the first line', () => {
		assert.match(code, /<div class="line" data-n="9"><span class="src"><span class="hljs-keyword">let<\/span> a;<\/span><\/div>/);
		assert.match(code, /data-n="10"/);
		assert.match(code, /class="code numbered"/);
		assert.match(code, /width: 2ch/);
	});

	it('escapes the title and location', () => {
		assert.match(code, /<title>a&lt;b&gt;\.ts<\/title>/);
		assert.match(code, /<h1>a&lt;b&gt;\.ts<\/h1>/);
		assert.match(code, /\/workspaces\/a&lt;b&gt;\.ts/);
		assert.doesNotMatch(code, /<b>/);
	});

	it('only runs its own script', () => {
		assert.match(code, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-n0nce'">/);
		assert.equal((code.match(/<script/g) ?? []).length, 1);
		assert.match(code, /<script nonce="n0nce">/);
	});

	it('prints on load', () => {
		assert.match(code, /window\.addEventListener\('load', \(\) => setTimeout\(\(\) => window\.print\(\), 250\)\)/);
	});

	it('puts the title in the page footer without breaking out of the style sheet', () => {
		const hostile = renderCodePage({ ...page, title: 'x"; } </style><script>alert(1)</script>', lines: [], firstLine: 1, lineNumbers: false, fontSize: 9 });
		assert.match(styleOf(hostile), /@bottom-left \{ content: "x\\22 ; } \\3c \/style>/);
		assert.equal((hostile.match(/<\/style>/g) ?? []).length, 1);
		assert.equal((hostile.match(/<script/g) ?? []).length, 1);
	});

	it('can leave out the header, line numbers and automatic printing', () => {
		const plain = renderCodePage({ ...page, header: false, autoPrint: false, lines: ['x'], firstLine: 1, lineNumbers: false, fontSize: 9 });
		assert.doesNotMatch(plain, /<header/);
		assert.doesNotMatch(plain, /addEventListener\('load'/);
		assert.match(plain, /class="code"/);
	});

	it('falls back to sensible sizes', () => {
		const odd = renderCodePage({ ...page, lines: ['x'], firstLine: 1, lineNumbers: true, fontSize: Number.NaN });
		assert.match(odd, /font-size: 9pt/);
	});
});

describe('leadingSpaces', () => {
	it('counts the spaces a line starts with, looking through highlight spans', () => {
		assert.equal(leadingSpaces('    return x;'), 4);
		assert.equal(leadingSpaces('<span class="hljs-comment">   * more</span>'), 3);
		assert.equal(leadingSpaces('<span class="hljs-keyword">let</span> x'), 0);
		assert.equal(leadingSpaces('  <span class="hljs-meta"><span class="hljs-string">  </span></span> x  y'), 5);
		assert.equal(leadingSpaces(''), 0);
	});
});

describe('wrapped lines', () => {
	it('continue under their own indentation, within limits', () => {
		const html = renderCodePage({ ...page, lines: ['top', '        nested', `${' '.repeat(60)}deep`], firstLine: 1, lineNumbers: true, fontSize: 9 });
		assert.match(html, /data-n="1"><span class="src">top/);
		assert.match(html, /data-n="2" style="--indent: 8">/);
		assert.match(html, /data-n="3" style="--indent: 24">/);
	});
});

describe('renderImagePage', () => {
	it('embeds the image', () => {
		const html = renderImagePage({ ...page, src: 'data:image/png;base64,AAAA', alt: 'a<b>.png' });
		assert.match(html, /<img src="data:image\/png;base64,AAAA" alt="a&lt;b&gt;\.png">/);
		assert.match(html, /img-src data:;/);
	});
});

describe('renderMarkdownPage', () => {
	it('allows https images like the Markdown preview does', () => {
		const html = renderMarkdownPage({ ...page, bodyHtml: '<h1>Hi</h1>' });
		assert.match(html, /<article class="markdown">\n<h1>Hi<\/h1>\n<\/article>/);
		assert.match(html, /img-src data: https:;/);
	});
});

describe('findImageSources / replaceImageSources', () => {
	const html = '<p><img src="img/a%20b.png" alt="x" data-src="img/a b.png"> <img alt="y" src=\'pic.png\'> <img src="https://example.com/x.png"></p>';

	it('prefers the original path the Markdown renderer keeps in data-src', () => {
		assert.deepEqual(findImageSources(html), ['img/a b.png', 'pic.png', 'https://example.com/x.png']);
	});

	it('points images at new sources and leaves the rest', () => {
		const images = new Map([
			['img/a b.png', 'data:image/png;base64,AA'],
			['pic.png', 'data:image/png;base64,BB'],
		]);
		const replaced = replaceImageSources(html, source => images.get(source));
		assert.match(replaced, /<img src="data:image\/png;base64,AA" alt="x" data-src="img\/a b\.png">/);
		assert.match(replaced, /<img alt="y" src="data:image\/png;base64,BB">/);
		assert.match(replaced, /<img src="https:\/\/example\.com\/x\.png">/);
	});

	it('does nothing without replacements', () => {
		assert.equal(replaceImageSources(html, () => undefined), html);
	});
});
