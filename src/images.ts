import { findImageSources, replaceImageSources } from './html';

/** Encoded local images in one Markdown print page, including repeated references. */
export const IMAGE_BUDGET = 32 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_PARALLEL_READS = 4;

interface ImageReader<Uri> {
	stat(uri: Uri): PromiseLike<{ size: number }>;
	readFile(uri: Uri): PromiseLike<Uint8Array>;
}

/** Undefined means the image would exceed a limit, not that the provider failed. */
export async function readImage<Uri>(fs: ImageReader<Uri>, uri: Uri, mime: string, remaining = IMAGE_BUDGET): Promise<string | undefined> {
	const prefix = `data:${mime};base64,`;
	const limit = Math.min(MAX_IMAGE_BYTES, Math.floor((remaining - prefix.length) / 4) * 3);
	if (limit < 0 || (await fs.stat(uri)).size > limit) {
		return undefined;
	}
	const bytes = await fs.readFile(uri);
	// The provider may not know the size, or the file may have changed since stat.
	if (bytes.byteLength > limit) {
		return undefined;
	}
	return prefix + Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

export interface ImageSource {
	key: string;
	/** null means over budget, undefined means unavailable. */
	load(remaining: number): Promise<string | null | undefined>;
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
				pending.set(image.key, image);
			}
		}
		// Split the available space across concurrent reads. Reconsider larger
		// images in document order rather than letting completion order decide.
		const share = Math.floor(remaining / Math.max(1, pending.size));
		await Promise.all([...pending.values()].map(async image => {
			const data = await image.load(share);
			if (data !== null || pending.size === 1) {
				images.set(image.key, data);
			}
		}));
		for (const image of batch) {
			if (image && !images.has(image.key)) {
				images.set(image.key, remaining > share ? await image.load(remaining) : null);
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
