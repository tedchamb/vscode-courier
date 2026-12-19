import { findImageSources, replaceImageSources } from './html';

/** Encoded local images in one Markdown print page, including repeated references. */
export const IMAGE_BUDGET = 32 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_PARALLEL_READS = 4;

interface ImageReader<Uri> {
	stat(uri: Uri): PromiseLike<{ size: number }>;
	readFile(uri: Uri): PromiseLike<Uint8Array>;
}

function encodedSize(mime: string, bytes: number): number {
	return bytes > MAX_IMAGE_BYTES ? Infinity : `data:${mime};base64,`.length + Math.ceil(bytes / 3) * 4;
}

function encode(mime: string, bytes: Uint8Array, remaining: number): string | undefined {
	if (encodedSize(mime, bytes.byteLength) > remaining) {
		return undefined;
	}
	return `data:${mime};base64,` + Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

/** Undefined means the image would exceed a limit, not that the provider failed. */
export async function readImage<Uri>(fs: ImageReader<Uri>, uri: Uri, mime: string, remaining = IMAGE_BUDGET): Promise<string | undefined> {
	if (encodedSize(mime, (await fs.stat(uri)).size) > remaining) {
		return undefined;
	}
	return encode(mime, await fs.readFile(uri), remaining);
}

export interface ImageSource {
	key: string;
	mime: string;
	size(): Promise<number | undefined>;
	read(): Promise<Uint8Array | undefined>;
}

// Keep raw bytes out of the async frame that waits for subsequent batches.
async function consume(image: ImageSource, loaded: Map<string, Uint8Array>, remaining: number): Promise<string | null | undefined> {
	const bytes = loaded.get(image.key) ?? await image.read();
	loaded.delete(image.key);
	return bytes ? encode(image.mime, bytes, remaining) ?? null : undefined;
}

export async function embedImages(html: string, resolve: (source: string) => ImageSource | undefined, remaining = IMAGE_BUDGET): Promise<{ body: string; omitted: boolean }> {
	const sources = findImageSources(html);
	const images = new Map<string, string | null | undefined>();
	const replacements: (string | undefined)[] = [];
	let omitted = false;
	for (let i = 0; i < sources.length; i += MAX_PARALLEL_READS) {
		const batch = sources.slice(i, i + MAX_PARALLEL_READS).map(resolve);
		const pending = new Map<string, ImageSource>();
		for (const image of batch) {
			if (image && !images.has(image.key)) {
				if (encodedSize(image.mime, 0) > remaining) {
					images.set(image.key, null);
				} else {
					pending.set(image.key, image);
				}
			}
		}
		const sizes = new Map<string, number>();
		await Promise.all([...pending.values()].map(async image => {
			const size = await image.size();
			if (size === undefined) {
				images.set(image.key, undefined);
			} else {
				sizes.set(image.key, size);
			}
		}));
		// Reserve a prefix in document order. Don't prefetch past a skipped
		// image: it could still fit if an earlier read fails.
		let available = remaining;
		const reads = new Set<string>();
		for (const image of batch) {
			if (!image) {
				continue;
			}
			const size = sizes.get(image.key);
			if (size !== undefined && size <= 0) {
				break;
			}
			const cost = size === undefined ? images.get(image.key)?.length : encodedSize(image.mime, size);
			if (cost && cost > available) {
				break;
			}
			if (cost) {
				available -= cost;
				if (size !== undefined) {
					reads.add(image.key);
				}
			}
		}
		const loaded = new Map<string, Uint8Array>();
		await Promise.all([...reads].map(async key => {
			const bytes = await pending.get(key)!.read();
			if (!bytes) {
				images.set(key, undefined);
			} else if (bytes.byteLength > MAX_IMAGE_BYTES) {
				images.set(key, null);
			} else {
				loaded.set(key, bytes);
			}
		}));
		for (const image of batch) {
			if (image && !images.has(image.key)) {
				const size = sizes.get(image.key) ?? 0;
				if (encodedSize(image.mime, Math.max(0, size)) > remaining) {
					images.set(image.key, null);
					loaded.delete(image.key);
				} else {
					images.set(image.key, await consume(image, loaded, remaining));
				}
			}
			const data = image && images.get(image.key);
			if (image && (data === null || (data && data.length > remaining))) {
				images.set(image.key, null);
				omitted = true;
				replacements.push(undefined);
			} else {
				remaining -= data?.length ?? 0;
				replacements.push(data ?? undefined);
			}
		}
	}
	let index = 0;
	const body = replacements.some(Boolean) ? replaceImageSources(html, () => replacements[index++]) : html;
	return { body, omitted };
}
