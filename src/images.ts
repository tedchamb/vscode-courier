import { replaceImageSources } from './html';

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

/** Charge each occurrence, even when several tags share a single cached image. */
export function embedImages(html: string, images: ReadonlyMap<string, string>, remaining = IMAGE_BUDGET): { body: string; omitted: boolean } {
	let omitted = false;
	const body = replaceImageSources(html, source => {
		const data = images.get(source);
		if (data && data.length > remaining) {
			omitted = true;
			return undefined;
		}
		remaining -= data?.length ?? 0;
		return data;
	});
	return { body, omitted };
}
