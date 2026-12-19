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
		const result = await embedImages(tag.repeat(3), key => ({ key, mime: 'image/png', size: async () => 1, read: async () => Buffer.from('a') }), 2 * data.length);
		assert.equal(result.omitted, true);
		assert.equal(result.body, `<img src="${data}">`.repeat(2) + tag);
	});

	it('keeps room for later small images when a large one no longer fits after repeats', async () => {
		const html = ['a', 'a', 'b', 'c'].map(name => `<img src="${name}">`).join('');
		const reads: string[] = [];
		const result = await embedImages(html, key => ({
			key, mime: 'image/png',
			size: async () => key === 'b' ? 12 : 1,
			read: async () => { reads.push(key); return Buffer.from(key); },
		}), 78);
		assert.equal(result.omitted, true);
		assert.deepEqual(reads, ['a', 'c']);
		assert.equal(result.body, '<img src="data:image/png;base64,YQ==">'.repeat(2) + '<img src="b"><img src="data:image/png;base64,Yw==">');
	});

	it('overlaps at most four reads and reuses resolved URIs across batches', async () => {
		let active = 0;
		let peak = 0;
		let reads = 0;
		const html = ['a', 'b', 'c', 'd', 'e', './a', './b', 'f'].map(name => `<img src="${name}">`).join('');
		const result = await embedImages(html, source => ({
			key: source.replace(/^\.\//, ''),
			mime: 'image/png',
			size: async () => 1,
			read: async () => {
				reads++;
				peak = Math.max(peak, ++active);
				await new Promise(resolve => setImmediate(resolve));
				active--;
				return Buffer.from('a');
			},
		}));
		assert.equal(peak, 4);
		assert.equal(reads, 6);
		assert.equal(result.body.match(/data:image/g)?.length, 8);
	});

	it('reserves a large early image before starting later reads, even with unknown sizes', async () => {
		for (const size of [0, 90]) {
			const reads: string[] = [];
			const result = await embedImages('<img src="a"><img src="b"><img src="c"><img src="d">', key => ({
				key, mime: 'image/png',
				size: async () => key === 'a' ? size : 1,
				read: async () => { reads.push(key); return Buffer.alloc(90); },
			}), 150);
			assert.deepEqual(reads, ['a']);
			assert.ok(result.omitted);
		}
	});

	it('does not prefetch past an image that may fit after a failed read', async () => {
		const reads: string[] = [];
		const result = await embedImages('<img src="a"><img src="b"><img src="c">', key => ({
			key, mime: 'image/png',
			size: async () => key === 'a' ? 15 : key === 'b' ? 90 : 60,
			read: async () => {
				reads.push(key);
				return key === 'a' ? undefined : Buffer.alloc(90);
			},
		}), 150);
		assert.deepEqual(reads, ['a', 'b']);
		assert.ok(result.omitted);
	});

	it('does not request metadata when the budget is exhausted', async () => {
		const result = await embedImages('<img src="x">', key => ({
			key, mime: 'image/png',
			size: async () => assert.fail('unexpected stat'),
			read: async () => assert.fail('unexpected read'),
		}), 0);
		assert.ok(result.omitted);
	});
});
