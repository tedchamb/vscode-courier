/**
 * The Courier commands. Courier is a UI extension: in a remote window (a
 * Codespace, SSH, a dev container, WSL...) VS Code runs it on this computer,
 * so it can use this computer's printers, apps and disk, while it reads
 * documents from the remote machine through VS Code.
 */
import * as crypto from 'crypto';
import { existsSync, promises as fs } from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { errorMessage, UserError } from './errors';
import { imageMimeType, isOpenableLocally, remoteLabel } from './files';
import { renderImagePage, renderMarkdownPage, unescapeHtml, type PageOptions } from './html';
import { embedImages, readImage } from './images';
import { defaultDownloadFolder, expandHome, launch, openSpec, removeStaleTempFiles, revealLabel, revealSpec, tildify, writeTempFile } from './local';
import { listPrinters, printerLabel, sortPrinters, submitPrintJob } from './printers';
import { renderAsync, shouldOfferSource } from './render';
import { afterPicker, openSource, readSource, resolveSource, sourceName, type Source, type SourceContent, type SourceRef, type TextSource } from './source';
import { expandTabs, normalizeNewlines, numberLines, selectedLines } from './text';

const LAST_FOLDER_KEY = 'lastDownloadFolder';
const LAST_PRINTER_KEY = 'lastPrinter';
/** Besides text, the file types CUPS can print on its own. */
const CUPS_PRINTABLE = new Set(['.gif', '.jpeg', '.jpg', '.pdf', '.png', '.tif', '.tiff']);
const DEFAULT_CUPS_OPTIONS = ['cpi=12', 'lpi=7'];

interface PrintSettings {
	lineNumbers: boolean;
	syntaxHighlighting: boolean;
	header: boolean;
	fontSize: number;
	fontFamily: string;
	markdown: string;
	browser: string;
}

/** Options for running the commands from scripts and tests. Menus never pass them. */
interface CommandOptions {
	/** `courier.download`: where to save (a path on this computer or a URI), instead of asking. */
	target?: unknown;
	/** Print and open commands: `false` only writes the file and returns its path. */
	open?: unknown;
}

export class Courier implements vscode.Disposable {
	private readonly log = vscode.window.createOutputChannel('Courier', { log: true });
	private readonly disposables: vscode.Disposable[] = [this.log];
	private cleanupTimer?: NodeJS.Timeout;
	private disposed = false;

	constructor(private readonly context: vscode.ExtensionContext) {
		this.disposables.push(
			this.command('courier.download', (arg, options) => this.download(arg, options)),
			this.command('courier.print', (arg, options) => this.print(arg, options, false)),
			this.command('courier.printSelection', (arg, options) => this.print(arg, options, true)),
			this.command('courier.sendToPrinter', arg => this.sendToPrinter(arg)),
			this.command('courier.openLocally', (arg, options) => this.openLocally(arg, options)),
		);
		void this.cleanTempFiles();
	}

	private async cleanTempFiles(): Promise<void> {
		try {
			const removed = await removeStaleTempFiles(undefined, Date.now(), message => {
				if (!this.disposed) {
					this.log.warn(message);
				}
			});
			if (!this.disposed && removed > 0) {
				this.log.info(`Removed ${removed} old temporary file(s).`);
			}
		} catch (error) {
			if (!this.disposed) {
				this.log.warn(`Could not clean up temporary files: ${errorMessage(error)}`);
			}
		}
		if (!this.disposed) {
			this.cleanupTimer = setTimeout(() => void this.cleanTempFiles(), 60 * 60 * 1000);
			this.cleanupTimer.unref();
		}
	}

	dispose(): void {
		this.disposed = true;
		clearTimeout(this.cleanupTimer);
		for (const disposable of this.disposables) {
			disposable.dispose();
		}
	}

	private command(id: string, handler: (arg: unknown, options: CommandOptions) => Promise<unknown>): vscode.Disposable {
		return vscode.commands.registerCommand(id, async (arg?: unknown, options?: unknown) => {
			try {
				return await handler(arg, commandOptions(options));
			} catch (error) {
				if (error instanceof UserError) {
					void vscode.window.showWarningMessage(error.message);
				} else {
					this.log.error(error instanceof Error ? error : String(error));
					void vscode.window.showErrorMessage(`Courier: ${errorMessage(error)}`);
				}
				return undefined;
			}
		});
	}

	private requireSource(arg: unknown): SourceRef {
		if (vscode.env.remoteName && this.context.extension.extensionKind === vscode.ExtensionKind.Workspace) {
			throw new UserError(
				"Courier is running on the remote machine, where it can't reach this computer's printers or files. Install it locally and make sure `remote.extensionKind` doesn't move tedchamb.courier to the remote.",
			);
		}
		const source = resolveSource(arg);
		if (!source) {
			throw new UserError('There is no document to work with. Open a file (or click into its editor) and try again.');
		}
		return source;
	}

	// ---- Download ---------------------------------------------------------

	private async download(arg: unknown, options: CommandOptions): Promise<vscode.Uri | undefined> {
		let source = this.requireSource(arg);
		const name = sourceName(source);
		let target = targetUri(options.target);
		if (!target) {
			// A file: URI makes VS Code show this computer's own save dialog, even in a remote window.
			target = await vscode.window.showSaveDialog({
				defaultUri: vscode.Uri.file(path.join(this.downloadFolder(), name)),
				saveLabel: 'Download',
				title: `Download ${name} to This Computer`,
			});
			if (!target) {
				return undefined;
			}
			source = afterPicker(source);
		}
		const content = await readSource(source);
		await vscode.workspace.fs.writeFile(target, content.bytes);
		this.log.info(`Downloaded ${source.uri.toString(true)} to ${target.toString(true)} (${content.bytes.byteLength} bytes, unsaved changes: ${content.unsavedChanges}).`);
		if (target.scheme === 'file') {
			await this.context.globalState.update(LAST_FOLDER_KEY, path.dirname(target.fsPath));
			void this.announceDownload(target.fsPath, content.unsavedChanges);
		}
		return target;
	}

	private async announceDownload(file: string, unsavedChanges: SourceContent['unsavedChanges']): Promise<void> {
		const name = path.basename(file);
		const note =
			unsavedChanges === 'included'
				? ', including unsaved changes'
				: unsavedChanges === 'excluded'
					? ' (the saved version: unsaved changes are not included)'
					: '';
		const reveal = revealLabel();
		const actions = isOpenableLocally(name) ? [reveal, 'Open'] : [reveal];
		const choice = await vscode.window.showInformationMessage(`Downloaded ${name} to ${tildify(path.dirname(file))}${note}.`, ...actions);
		try {
			if (choice === reveal) {
				await launch(revealSpec(file));
			} else if (choice === 'Open') {
				await this.openWithDefaultApp(file);
			}
		} catch (error) {
			void vscode.window.showWarningMessage(`Courier: ${errorMessage(error)}`);
		}
	}

	private downloadFolder(): string {
		const configured = stringSetting(vscode.workspace.getConfiguration('courier.download'), 'defaultFolder', '');
		if (configured) {
			return expandHome(configured);
		}
		const last = this.context.globalState.get<string>(LAST_FOLDER_KEY);
		return last && existsSync(last) ? last : defaultDownloadFolder();
	}

	// ---- Print (through the browser's print dialog) ----------------------

	private async print(arg: unknown, options: CommandOptions, selectionOnly: boolean): Promise<string | undefined> {
		const source = await openSource(this.requireSource(arg));
		const name = sourceName(source);
		const open = options.open !== false;
		if (source.kind === 'binary') {
			if (selectionOnly) {
				throw new UserError('Select the lines you want to print in a text editor first.');
			}
			if (!imageMimeType(name)) {
				// PDFs, office documents...: the app that shows them on this computer can also print them.
				const file = await this.copyForLocalApp(source, name, open);
				if (open) {
					void vscode.window.showInformationMessage(`Opened ${name} in its app on this computer. Print it from there.`);
				}
				return file;
			}
		}
		const settings = this.printSettings(source.uri);
		const html = source.kind === 'text' ? await this.textPage(source, name, settings, selectionOnly, open) : await this.imagePage(source, name, settings);
		if (html === undefined) {
			return undefined;
		}
		const file = await writeTempFile(`${name}.print.html`, html);
		this.log.info(`Wrote the print page for ${source.uri.toString(true)} to ${file}.`);
		if (open) {
			await this.openPrintPage(file, settings.browser);
			vscode.window.setStatusBarMessage(`Courier: opened ${name} in your browser to print`, 5000);
		}
		return file;
	}

	private async textPage(source: TextSource, name: string, settings: PrintSettings, selectionOnly: boolean, open: boolean): Promise<string | undefined> {
		const { document } = source;
		let text: string;
		let firstLine = 1;
		if (selectionOnly) {
			if (!source.selection || source.selection.isEmpty) {
				throw new UserError('Select the lines you want to print first.');
			}
			const { first, last } = selectedLines(source.selection.start, source.selection.end);
			text = document.getText(new vscode.Range(first, 0, last, document.lineAt(last).text.length));
			firstLine = first + 1;
		} else {
			text = document.getText();
		}
		const page = this.pageOptions(source, name, settings);
		if (document.languageId === 'markdown' && settings.markdown === 'rendered') {
			if (shouldOfferSource(text)) {
				const message = 'This Markdown is too large to render. Print the source instead, or select fewer lines and use Print Selection.';
				if (open && await vscode.window.showWarningMessage(message, { modal: true }, 'Print Source') !== 'Print Source') {
					return undefined;
				}
				this.log.warn(`Printing ${name} as source because it is too large to render.`);
			} else {
				const body = await this.renderMarkdown(text, document.uri, settings, open);
				if (body === null) {
					return undefined;
				}
				if (body !== undefined) {
					return renderMarkdownPage({ ...page, bodyHtml: body });
				}
			}
		}
		return renderAsync({
			kind: 'code', text, tabSize: tabSize(document),
			languageId: settings.syntaxHighlighting ? document.languageId : undefined,
			page: { ...page, firstLine, lineNumbers: settings.lineNumbers, fontSize: settings.fontSize },
		});
	}

	private async imagePage(source: Source, name: string, settings: PrintSettings): Promise<string> {
		const mime = imageMimeType(name) ?? 'application/octet-stream';
		const src = await readImage(vscode.workspace.fs, source.uri, mime);
		if (!src) {
			throw new UserError('This image exceeds the 20 MiB print limit. Use "Courier: Open in Local App" to print it instead.');
		}
		return renderImagePage({ ...this.pageOptions(source, name, settings), src, alt: name });
	}

	private pageOptions(source: Source, name: string, settings: PrintSettings): PageOptions {
		return {
			title: name,
			location: describeLocation(source.uri),
			printedAt: new Date().toLocaleString(),
			header: settings.header,
			autoPrint: true,
			nonce: crypto.randomBytes(16).toString('hex'),
			fontFamily: settings.fontFamily,
		};
	}

	/** Undefined if the renderer is unavailable; null if the user cancels. */
	private async renderMarkdown(text: string, documentUri: vscode.Uri, settings: PrintSettings, open: boolean): Promise<string | undefined | null> {
		let html: unknown;
		try {
			html = await vscode.commands.executeCommand('markdown.api.render', text);
		} catch (error) {
			this.log.warn(`Markdown rendering is not available, so the source is printed instead: ${errorMessage(error)}`);
			return undefined;
		}
		if (typeof html !== 'string') {
			return undefined;
		}
		const body = settings.syntaxHighlighting && html.includes('<pre') ? await renderAsync({ kind: 'markdown', text: html }) : html;
		// The page is opened from a temporary folder on this computer, where relative image paths lead nowhere.
		const result = await embedImages(body, source => {
			const uri = resolveImageUri(unescapeHtml(source), documentUri);
			const mime = uri && imageMimeType(uri.path);
			if (!uri || !mime) {
				return undefined;
			}
			const unavailable = (error: unknown) => {
				this.log.warn(`Could not include the image ${uri.toString(true)}: ${errorMessage(error)}`);
				return undefined;
			};
			return {
				key: uri.toString(), mime,
				size: async () => vscode.workspace.fs.stat(uri).then(stat => stat.size, unavailable),
				read: async () => vscode.workspace.fs.readFile(uri).then(bytes => bytes, unavailable),
			};
		});
		if (result.omitted) {
			const message = 'Some images exceed the print limits (20 MiB per image or 32 MiB of embedded images per document). Print without those images?';
			this.log.warn(message);
			if (open && await vscode.window.showWarningMessage(message, { modal: true }, 'Print Without Those Images') !== 'Print Without Those Images') {
				return null;
			}
		}
		return result.body;
	}

	private async openPrintPage(file: string, browser: string): Promise<void> {
		if (!browser) {
			return this.openWithDefaultApp(file);
		}
		try {
			await launch(openSpec(file, browser));
		} catch (error) {
			if (error instanceof UserError) {
				throw error;
			}
			throw new UserError(`Could not open the print page with "${browser}" (${errorMessage(error)}). Check the courier.print.browser setting.`);
		}
	}

	private printSettings(scope: vscode.Uri): PrintSettings {
		const print = vscode.workspace.getConfiguration('courier.print', scope);
		const fontSize = numberSetting(print, 'fontSize', 9);
		return {
			lineNumbers: booleanSetting(print, 'lineNumbers', true),
			syntaxHighlighting: booleanSetting(print, 'syntaxHighlighting', true),
			header: booleanSetting(print, 'header', true),
			fontSize: Math.min(24, Math.max(5, fontSize)),
			fontFamily: stringSetting(print, 'fontFamily', '') || stringSetting(vscode.workspace.getConfiguration('editor', scope), 'fontFamily', ''),
			markdown: stringSetting(print, 'markdown', 'rendered'),
			browser: stringSetting(print, 'browser', ''),
		};
	}

	// ---- Send to printer (no dialog) -------------------------------------

	private async sendToPrinter(arg: unknown): Promise<void> {
		const source = this.requireSource(arg);
		const name = sourceName(source);
		if (source.kind === 'binary') {
			this.validatePrinterFile(name);
		}
		const printers = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Courier: looking for printers' }, () => listPrinters());
		if (printers.length === 0) {
			throw new UserError('There are no printers set up on this computer. Add one in your system settings, or use "Courier: Print…" to save a PDF instead.');
		}
		const lastUsed = this.context.globalState.get<string>(LAST_PRINTER_KEY);
		const picked = await vscode.window.showQuickPick(
			sortPrinters(printers, lastUsed).map(printer => ({
				label: printerLabel(printer),
				description: [printer.isDefault ? 'default' : '', printer.name === lastUsed ? 'last used' : ''].filter(Boolean).join(' · ') || undefined,
				detail: printer.description && printer.description !== printer.name ? printer.name : undefined,
				printer,
			})),
			{ title: `Send ${name} to a Printer`, placeHolder: 'Printers on this computer', matchOnDetail: true },
		);
		if (!picked) {
			return;
		}
		const job = await this.printerJob(await openSource(afterPicker(source)), name);
		const file = await writeTempFile(job.fileName, job.data);
		try {
			const jobId = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Sending ${name} to ${picked.label}…` }, () =>
				submitPrintJob(file, picked.printer.name, name, this.cupsOptions()),
			);
			await this.context.globalState.update(LAST_PRINTER_KEY, picked.printer.name);
			this.log.info(`Sent ${source.uri.toString(true)} to ${picked.printer.name}${jobId ? ` as job ${jobId}` : ''}.`);
			void vscode.window.showInformationMessage(`Sent ${name} to ${picked.label}.`);
		} finally {
			await fs.rm(path.dirname(file), { recursive: true, force: true }).catch(() => undefined);
		}
	}

	private async printerJob(source: Source, name: string): Promise<{ fileName: string; data: Uint8Array | string }> {
		if (source.kind === 'text') {
			let text = expandTabs(normalizeNewlines(source.document.getText()), tabSize(source.document));
			if (this.printSettings(source.uri).lineNumbers) {
				text = numberLines(text);
			}
			return { fileName: `${name}.txt`, data: text };
		}
		this.validatePrinterFile(name);
		return { fileName: name, data: (await readSource(source)).bytes };
	}

	private validatePrinterFile(name: string): void {
		if (process.platform === 'win32') {
			throw new UserError(`On Windows, Send to Printer only prints text. Use "Courier: Print…" for ${name}.`);
		}
		if (!CUPS_PRINTABLE.has(path.extname(name).toLowerCase())) {
			throw new UserError(`Printers can't take ${name} directly. Use "Courier: Print…" instead.`);
		}
	}

	private cupsOptions(): string[] {
		const options = vscode.workspace.getConfiguration('courier.sendToPrinter').get<unknown>('cupsOptions', DEFAULT_CUPS_OPTIONS);
		return Array.isArray(options) ? options.filter((option): option is string => typeof option === 'string') : DEFAULT_CUPS_OPTIONS;
	}

	// ---- Open in a local app ---------------------------------------------

	private async openLocally(arg: unknown, options: CommandOptions): Promise<string | undefined> {
		const source = this.requireSource(arg);
		return this.copyForLocalApp(source, sourceName(source), options.open !== false);
	}

	private async copyForLocalApp(source: SourceRef, name: string, open: boolean): Promise<string> {
		if (!isOpenableLocally(name)) {
			throw new UserError(
				`For safety, Courier only opens documents, images and media in local apps, and ${name} isn't one of those. Use "Courier: Download to This Computer…" instead.`,
			);
		}
		const content = await readSource(source);
		const file = await writeTempFile(name, content.bytes);
		this.log.info(`Copied ${source.uri.toString(true)} to ${file}.`);
		if (open) {
			await this.openWithDefaultApp(file);
		}
		return file;
	}

	private async openWithDefaultApp(file: string): Promise<void> {
		try {
			await launch(openSpec(file));
		} catch (error) {
			if (error instanceof UserError) {
				throw error;
			}
			this.log.warn(`Could not open ${file} directly (${errorMessage(error)}), so asking VS Code to open it.`);
			if (!(await vscode.env.openExternal(vscode.Uri.file(file)))) {
				throw new UserError(`Could not open ${path.basename(file)}. It is saved at ${file}.`);
			}
		}
	}
}

function commandOptions(value: unknown): CommandOptions {
	return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof vscode.Uri) ? (value as CommandOptions) : {};
}

function targetUri(value: unknown): vscode.Uri | undefined {
	if (value instanceof vscode.Uri) {
		return value;
	}
	if (typeof value === 'string' && value.trim()) {
		return vscode.Uri.file(expandHome(value.trim()));
	}
	return undefined;
}

function booleanSetting(config: vscode.WorkspaceConfiguration, key: string, fallback: boolean): boolean {
	const value = config.get<unknown>(key);
	return typeof value === 'boolean' ? value : fallback;
}

function numberSetting(config: vscode.WorkspaceConfiguration, key: string, fallback: number): number {
	const value = config.get<unknown>(key);
	return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringSetting(config: vscode.WorkspaceConfiguration, key: string, fallback: string): string {
	const value = config.get<unknown>(key);
	return typeof value === 'string' ? value.trim() : fallback;
}

/** The tab size the document is shown with. */
function tabSize(document: vscode.TextDocument): number {
	const shown = vscode.window.visibleTextEditors.find(editor => editor.document === document)?.options.tabSize;
	return typeof shown === 'number' ? shown : numberSetting(vscode.workspace.getConfiguration('editor', document), 'tabSize', 4);
}

function describeLocation(uri: vscode.Uri): string {
	switch (uri.scheme) {
		case 'untitled':
			return 'Unsaved document';
		case 'file':
			return uri.fsPath;
		case 'vscode-remote':
			return `${remoteLabel(uri.authority)}: ${uri.path}`;
		default:
			return uri.toString(true);
	}
}

/** Resolves an image path in Markdown the way the Markdown preview does. Undefined for URLs (https:, data:...). */
function resolveImageUri(src: string, documentUri: vscode.Uri): vscode.Uri | undefined {
	if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) {
		return undefined;
	}
	const pathPart = src.split(/[?#]/)[0];
	let decoded = pathPart;
	try {
		decoded = decodeURIComponent(pathPart);
	} catch {
		// Use it as written.
	}
	if (!decoded) {
		return undefined;
	}
	const base = documentUri.with({ query: '', fragment: '' });
	if (decoded.startsWith('/')) {
		// Absolute paths are relative to the workspace folder.
		const folder = vscode.workspace.getWorkspaceFolder(documentUri);
		return folder ? vscode.Uri.joinPath(folder.uri, decoded) : base.with({ path: decoded });
	}
	return documentUri.scheme === 'untitled' ? undefined : vscode.Uri.joinPath(base, '..', decoded);
}
