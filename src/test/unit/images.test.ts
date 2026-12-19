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
		const result = await embedImages(tag.repeat(3), key => ({ key, load: async () => data }), 2 * data.length);
		assert.equal(result.omitted, true);
		assert.equal(result.body, `<img src="${data}">`.repeat(2) + tag);
	});

	it('keeps room for later small images when a large one no longer fits after repeats', async () => {
		const html = ['a', 'a', 'b', 'c'].map(name => `<img src="${name}">`).join('');
		const result = await embedImages(html, key => ({
			key,
			load: async remaining => {
				const data = key === 'b' ? 'long' : 'ok';
				return data.length > remaining ? null : data;
			},
		}), 6);
		assert.equal(result.omitted, true);
		assert.equal(result.body, '<img src="ok"><img src="ok"><img src="b"><img src="ok">');
	});

	it('overlaps at most four reads and reuses resolved URIs across batches', async () => {
		let active = 0;
		let peak = 0;
		let reads = 0;
		const html = ['a', 'b', 'c', 'd', 'e', './a', './b', 'f'].map(name => `<img src="${name}">`).join('');
		const result = await embedImages(html, source => ({
			key: source.replace(/^\.\//, ''),
			load: async () => {
				reads++;
				peak = Math.max(peak, ++active);
				await new Promise(resolve => setImmediate(resolve));
				active--;
				return 'data:image/png;base64,YQ==';
			},
		}));
		assert.equal(peak, 4);
		assert.equal(reads, 6);
		assert.equal(result.body.match(/data:image/g)?.length, 8);
	});

	it('allows a large early image to use more than its concurrent share', async () => {
		const result = await embedImages('<img src="a"><img src="b">', key => ({
			key,
			load: async remaining => {
				const data = key === 'a' ? 'large' : 'ok';
				return data.length > remaining ? null : data;
			},
		}), 6);
		assert.equal(result.body, '<img src="large"><img src="b">');
		assert.ok(result.omitted);
	});
});
