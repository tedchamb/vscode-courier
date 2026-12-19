import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { highlightCodeBlocks, highlightLanguage, highlightLines, splitHighlightedHtml } from '../../highlight';
import { renderAsync, shouldOfferSource } from '../../render';

it('does not load grammars for plain text or already highlighted Markdown', () => {
	const modulePath = require.resolve('../../grammars');
	highlightLines('hello', 'plaintext', 'script.ts');
	highlightLines('code', undefined, 'script.ts');
	highlightCodeBlocks('<pre><code class="language-js"><span>const</span></code></pre>');
	assert.equal(require.cache[modulePath], undefined);
	assert.match(highlightLines('const n = 1;', 'typescript')[0], /hljs-keyword/);
	assert.ok(require.cache[modulePath]);
});

describe('Markdown rendering limits', () => {
	it('offers source before VS Code can highlight large fenced documents', () => {
		const code = 'const x = 1;\n'.repeat(70_000);
		assert.equal(shouldOfferSource('```ts\n' + code + '```'), true);
		assert.equal(shouldOfferSource('~~~ts\n' + code + '~~~'), true);
		assert.equal(shouldOfferSource('```ts\nconst x = 1;\n```'), false);
		assert.equal(shouldOfferSource('prose '.repeat(20_000)), false);
		assert.equal(shouldOfferSource('prose '.repeat(170_000)), true);
	});
});

describe('splitHighlightedHtml', () => {
	it('closes and reopens spans that cross line breaks', () => {
		assert.deepEqual(splitHighlightedHtml('<span class="hljs-comment">/* a\nb */</span> x'), [
			'<span class="hljs-comment">/* a</span>',
			'<span class="hljs-comment">b */</span> x',
		]);
	});

	it('handles nested spans', () => {
		assert.deepEqual(splitHighlightedHtml('<span class="a">1<span class="b">2\n3</span>4\n5</span>'), [
			'<span class="a">1<span class="b">2</span></span>',
			'<span class="a"><span class="b">3</span>4</span>',
			'<span class="a">5</span>',
		]);
	});

	it('keeps empty lines', () => {
		assert.deepEqual(splitHighlightedHtml('a\n\nb'), ['a', '', 'b']);
	});
});

describe('highlightLines', () => {
	it('highlights by language with one entry per line', () => {
		const lines = highlightLines('const a = "<b>";\n/* one\ntwo */\n', 'typescript');
		assert.equal(lines.length, 3);
		assert.match(lines[0], /<span class="hljs-keyword">const<\/span>/);
		assert.match(lines[0], /&lt;b&gt;/);
		assert.doesNotMatch(lines.join('\n'), /<b>/);
		assert.equal(lines[2], '<span class="hljs-comment">two */</span>');
	});

	it('escapes plain text', () => {
		assert.deepEqual(highlightLines('<a href="x">&</a>', undefined), ['&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;']);
	});

	it('normalizes line endings and drops only the final newline', () => {
		assert.deepEqual(highlightLines('a\r\nb\r\n\r\n', undefined), ['a', 'b', '']);
	});

	it('prints an empty document as one empty line', () => {
		assert.deepEqual(highlightLines('', 'python'), ['']);
	});
});

describe('highlightLanguage', () => {
	it('maps VS Code language ids to highlight.js languages', () => {
		assert.equal(highlightLanguage('typescriptreact'), 'typescript');
		assert.equal(highlightLanguage('shellscript'), 'bash');
		assert.equal(highlightLanguage('bat'), 'dos');
		assert.equal(highlightLanguage('jsonc'), 'json');
		assert.equal(highlightLanguage('html'), 'xml');
		assert.equal(highlightLanguage('python'), 'python');
		assert.equal(highlightLanguage('dockerfile'), 'dockerfile');
	});

	it('falls back to the file extension for unknown ids', () => {
		assert.equal(highlightLanguage('some-unknown-id', 'build.gradle'), 'gradle');
	});

	it('respects documents set to plain text', () => {
		assert.equal(highlightLanguage('plaintext', 'script.py'), undefined);
	});

	it('gives up on languages it does not know', () => {
		assert.equal(highlightLanguage('log', 'server.log'), undefined);
	});
});

describe('highlightCodeBlocks', () => {
	it('leaves oversized fences plain', () => {
		const block = `<pre><code class="language-js">const x = 1;${' '.repeat(1_000_000)}</code></pre>`;
		assert.equal(highlightCodeBlocks(block), block);
	});

	it('highlights large Markdown jobs without blocking the caller', async () => {
		const text = `<pre><code class="language-js">const x = 1;</code></pre>${' '.repeat(40_000)}`;
		const result = renderAsync({ kind: 'markdown', text });
		assert.equal(await Promise.race([result, new Promise(resolve => setImmediate(resolve, 'yielded'))]), 'yielded');
		assert.equal(await result, highlightCodeBlocks(text));
	});

	it('highlights fenced code that the Markdown renderer left plain, keeping it escaped', () => {
		const html = highlightCodeBlocks('<pre><code class="hljs language-js">const x = &quot;&lt;&quot;;\n</code></pre>');
		assert.match(html, /^<pre><code class="hljs language-js"><span class="hljs-keyword">const<\/span>/);
		assert.match(html, /&lt;/);
		assert.doesNotMatch(html, /"<"/);
	});

	it('leaves blocks without a known language alone', () => {
		const block = '<pre><code class="language-unknownlang">a &lt; b</code></pre>';
		assert.equal(highlightCodeBlocks(block), block);
		assert.equal(highlightCodeBlocks('<pre><code>x</code></pre>'), '<pre><code>x</code></pre>');
	});

	it('does not highlight twice', () => {
		const block = '<pre><code class="language-js"><span class="hljs-keyword">let</span> x</code></pre>';
		assert.equal(highlightCodeBlocks(block), block);
	});
});
