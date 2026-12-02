import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { expandTabs, normalizeNewlines, numberLines, selectedLines } from '../../text';

describe('selectedLines', () => {
	it('covers the lines between the ends of the selection', () => {
		assert.deepEqual(selectedLines({ line: 2, character: 4 }, { line: 5, character: 1 }), { first: 2, last: 5 });
	});

	it('leaves out the last line when the selection ends at its very start', () => {
		assert.deepEqual(selectedLines({ line: 2, character: 0 }, { line: 5, character: 0 }), { first: 2, last: 4 });
	});

	it('keeps a single line selected from its start', () => {
		assert.deepEqual(selectedLines({ line: 3, character: 0 }, { line: 3, character: 0 }), { first: 3, last: 3 });
	});
});

describe('normalizeNewlines', () => {
	it('turns CRLF and CR into LF', () => {
		assert.equal(normalizeNewlines('a\r\nb\rc\n'), 'a\nb\nc\n');
	});
});

describe('expandTabs', () => {
	it('pads to the next tab stop', () => {
		assert.equal(expandTabs('\tx\n  \ty\nab\tc', 4), '    x\n    y\nab  c');
	});

	it('counts characters, not UTF-16 code units', () => {
		assert.equal(expandTabs('😀\tx', 4), '😀   x');
	});

	it('survives nonsense tab sizes', () => {
		assert.equal(expandTabs('\tx', 0), ' x');
	});
});

describe('numberLines', () => {
	it('right-aligns numbers to the widest one', () => {
		const text = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n');
		const numbered = numberLines(text).split('\n');
		assert.equal(numbered[0], ' 1  line 1');
		assert.equal(numbered[9], '10  line 10');
	});

	it('keeps a trailing newline without numbering an empty last line', () => {
		assert.equal(numberLines('a\nb\n'), '1  a\n2  b\n');
	});

	it('starts from the given line', () => {
		assert.equal(numberLines('x\ny', 99), ' 99  x\n100  y');
	});
});
