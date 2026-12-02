/**
 * Naming and classifying documents by their file name. Pure functions with no
 * `vscode` import, so they run under the plain Node test runner.
 */
import * as path from 'path';

/** Extensions for documents that have no file name of their own, by VS Code language id. */
const LANGUAGE_EXTENSIONS: Readonly<Record<string, string>> = {
	bat: '.bat',
	c: '.c',
	clojure: '.clj',
	cpp: '.cpp',
	csharp: '.cs',
	css: '.css',
	csv: '.csv',
	dart: '.dart',
	diff: '.diff',
	dockerfile: '.dockerfile',
	fsharp: '.fs',
	go: '.go',
	graphql: '.graphql',
	groovy: '.groovy',
	html: '.html',
	ini: '.ini',
	java: '.java',
	javascript: '.js',
	javascriptreact: '.jsx',
	json: '.json',
	jsonc: '.jsonc',
	jsonl: '.jsonl',
	julia: '.jl',
	kotlin: '.kt',
	latex: '.tex',
	less: '.less',
	log: '.log',
	lua: '.lua',
	makefile: '.mk',
	markdown: '.md',
	'objective-c': '.m',
	'objective-cpp': '.mm',
	perl: '.pl',
	php: '.php',
	plaintext: '.txt',
	powershell: '.ps1',
	properties: '.properties',
	python: '.py',
	r: '.r',
	ruby: '.rb',
	rust: '.rs',
	scala: '.scala',
	scss: '.scss',
	shellscript: '.sh',
	sql: '.sql',
	swift: '.swift',
	toml: '.toml',
	typescript: '.ts',
	typescriptreact: '.tsx',
	vb: '.vb',
	xml: '.xml',
	yaml: '.yaml',
};

/** Images every current browser can show, so they can be printed from a web page. */
const BROWSER_IMAGE_TYPES: Readonly<Record<string, string>> = {
	'.apng': 'image/apng',
	'.avif': 'image/avif',
	'.bmp': 'image/bmp',
	'.gif': 'image/gif',
	'.ico': 'image/x-icon',
	'.jpeg': 'image/jpeg',
	'.jpg': 'image/jpeg',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.webp': 'image/webp',
};

/** Files that are never worth opening as text. */
const BINARY_EXTENSIONS = new Set([
	'.apng', '.avif', '.bmp', '.gif', '.heic', '.ico', '.jpeg', '.jpg', '.png', '.psd', '.tif', '.tiff', '.webp',
	'.pdf', '.doc', '.docx', '.epub', '.odp', '.ods', '.odt', '.ppt', '.pptx', '.xls', '.xlsx',
	'.7z', '.bz2', '.gz', '.jar', '.nupkg', '.rar', '.tar', '.tgz', '.vsix', '.war', '.whl', '.xz', '.zip', '.zst',
	'.aac', '.avi', '.flac', '.m4a', '.m4v', '.mkv', '.mov', '.mp3', '.mp4', '.ogg', '.wav', '.webm',
	'.eot', '.otf', '.ttf', '.woff', '.woff2',
	'.a', '.bin', '.class', '.dll', '.dylib', '.exe', '.lib', '.node', '.o', '.pyc', '.so', '.wasm',
	'.db', '.sqlite', '.sqlite3',
]);

/**
 * Files that may be handed to this computer's default app. This is an
 * allowlist of documents, images and media on purpose: opening anything else
 * (scripts, executables, installers, shortcuts, macro-enabled documents...)
 * with its default app could run code from the remote machine on this one.
 */
const OPENABLE_EXTENSIONS = new Set([
	'.csv', '.docx', '.epub', '.log', '.markdown', '.md', '.odp', '.ods', '.odt', '.pdf', '.pptx', '.tsv', '.txt', '.xlsx',
	'.apng', '.avif', '.bmp', '.gif', '.heic', '.ico', '.jpeg', '.jpg', '.png', '.svg', '.tif', '.tiff', '.webp',
	'.aac', '.flac', '.m4a', '.m4v', '.mkv', '.mov', '.mp3', '.mp4', '.ogg', '.wav', '.webm',
	'.htm', '.html',
]);

const MAX_NAME_LENGTH = 200;
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

function lookup<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
	return Object.hasOwn(table, key) ? table[key] : undefined;
}

function extensionOf(name: string): string {
	return path.extname(name).toLowerCase();
}

/** The file extension to give a nameless document of the given language. */
export function extensionForLanguage(languageId: string | undefined): string {
	return (languageId !== undefined && lookup(LANGUAGE_EXTENSIONS, languageId)) || '.txt';
}

export interface FileNameOptions {
	/** Add an extension for the document's language if the name has none (for untitled documents and the like). */
	addExtension?: boolean;
	languageId?: string;
}

/** A name for saving a document on this computer: the last segment of its path, made safe for any file system. */
export function suggestFileName(documentPath: string, options: FileNameOptions = {}): string {
	let name = path.posix.basename(documentPath.replace(/\\/g, '/'));
	if (options.addExtension && !path.posix.extname(name)) {
		name = (name || 'document') + extensionForLanguage(options.languageId);
	}
	return sanitizeFileName(name);
}

/** Replaces characters that Windows, macOS or Linux do not allow in file names. */
export function sanitizeFileName(name: string): string {
	let safe = name
		.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
		.replace(/[. ]+$/, '')
		.trim();
	if (!safe.replace(/\./g, '')) {
		safe = 'document';
	}
	if (WINDOWS_RESERVED_NAME.test(safe)) {
		safe = `_${safe}`;
	}
	if (safe.length > MAX_NAME_LENGTH) {
		const extension = path.extname(safe);
		const keep = extension.length <= 20 ? extension : '';
		safe = safe.slice(0, MAX_NAME_LENGTH - keep.length) + keep;
	}
	return safe;
}

/** The MIME type of an image a browser can print, or undefined. */
export function imageMimeType(name: string): string | undefined {
	return lookup(BROWSER_IMAGE_TYPES, extensionOf(name));
}

/** Whether a file is binary by its extension (images, documents, archives, media, executables...). */
export function isKnownBinary(name: string): boolean {
	return BINARY_EXTENSIONS.has(extensionOf(name));
}

/** Whether a file is a document, image or media file that is safe to open with this computer's default app. */
export function isOpenableLocally(name: string): boolean {
	return OPENABLE_EXTENSIONS.has(extensionOf(name));
}

/** A short, readable description of a remote authority such as `codespaces+my-codespace`. */
export function remoteLabel(authority: string): string {
	const separator = authority.indexOf('+');
	const kind = separator === -1 ? authority : authority.slice(0, separator);
	const detail = separator === -1 ? '' : authority.slice(separator + 1);
	// Some remotes hex-encode a JSON blob into the authority, which means nothing to a reader.
	const suffix = detail && !/^[0-9a-f]{16,}$/i.test(detail) ? ` ${detail}` : '';
	switch (kind) {
		case 'codespaces':
			return `Codespace${suffix}`;
		case 'ssh-remote':
			return `SSH${suffix}`;
		case 'wsl':
			return `WSL${suffix}`;
		case 'tunnel':
			return `Tunnel${suffix}`;
		case 'dev-container':
		case 'attached-container':
			return 'Dev Container';
		default:
			return kind;
	}
}
