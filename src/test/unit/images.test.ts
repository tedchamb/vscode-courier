import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { embedImages, readImage } from '../../images';

describe('print image budgets', () => {
	it('rejects oversized files before reading them', async () => {
		const fs = { stat: async () => ({ size: 21 * 1024 * 1024 }), readFile: async () => assert.fail('unexpected read') };
		assert.equal(await readImage(fs, 'large.png', 'image/png'), undefined);
	});

	it('checks actual bytes, including base64 padding, and encodes only the view', async () => {
		const bytes = Buffer.from('abcde').subarray(1, 4);
		const fs = { stat: async () => ({ size: 0 }), readFile: async () => bytes };
		const expected = 'data:image/png;base64,YmNk';
		assert.equal(await readImage(fs, 'pixel.png', 'image/png', expected.length), expected);
		assert.equal(await readImage(fs, 'pixel.png', 'image/png', expected.length - 1), undefined);
	});

	it('charges repeated references against the output limit', async () => {
		const data = 'data:image/png;base64,YQ==';
		const tag = '<img src="x.png">';
		const result = await embedImages(tag.repeat(3), async () => data, 2 * data.length);
		assert.equal(result.omitted, true);
		assert.equal(result.body, `<img src="${data}">`.repeat(2) + tag);
	});

	it('keeps room for later small images when a large one no longer fits after repeats', async () => {
		const html = ['a', 'a', 'b', 'c'].map(name => `<img src="${name}">`).join('');
		const result = await embedImages(html, async source => source === 'b' ? 'large' : 'ok', 6);
		assert.equal(result.omitted, true);
		assert.equal(result.body, '<img src="ok"><img src="ok"><img src="b"><img src="ok">');
	});
});
