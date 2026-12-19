import { findImageSources, replaceImageSources } from './html';

/** Encoded local images in one Markdown print page, including repeated references. */
export const IMAGE_BUDGET = 32 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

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

/** null means over budget, undefined means a non-local or unavailable image. */
type LoadImage = (source: string, remaining: number) => Promise<string | null | undefined>;

export async function embedImages(html: string, load: LoadImage, remaining = IMAGE_BUDGET): Promise<{ body: string; omitted: boolean }> {
	const images = new Map<string, string | null | undefined>();
	const replacements: (string | undefined)[] = [];
	let omitted = false;
	for (const source of findImageSources(html)) {
		if (!images.has(source)) {
			images.set(source, await load(source, remaining));
		}
		const data = images.get(source);
		if (data === null || (data && data.length > remaining)) {
			omitted = true;
			replacements.push(undefined);
		} else {
			remaining -= data?.length ?? 0;
			replacements.push(data);
		}
	}
	let index = 0;
	const body = replacements.length ? replaceImageSources(html, () => replacements[index++]) : html;
	return { body, omitted };
}
