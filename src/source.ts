/**
 * Works out which document a command should act on, and reads it. Documents
 * are read through VS Code, so this works the same for files on the remote
 * machine, untitled editors and virtual documents.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import { UserError } from './errors';
import { imageMimeType, isKnownBinary, suggestFileName } from './files';

export interface TextSource {
	kind: 'text';
	uri: vscode.Uri;
	document: vscode.TextDocument;
	/** The selection, when the document is in the active editor. */
	selection?: vscode.Selection;
}

/** Anything VS Code does not show as text: images, PDFs, notebooks... */
export interface BinarySource {
	kind: 'binary';
	uri: vscode.Uri;
	/** The editor has changes that are not saved (and so are not in the file). */
	dirty: boolean;
}

export type Source = TextSource | BinarySource;
/** A closed file need not be opened as text just to copy its bytes. */
export type SourceRef = Source | { kind: 'unopened'; uri: vscode.Uri; dirty: boolean };

export interface SourceContent {
	bytes: Uint8Array;
	/** Whether unsaved changes are in `bytes` ('included'), left out because only the saved file can be read ('excluded'), or there are none. */
	unsavedChanges: 'none' | 'included' | 'excluded';
}

/** The document for a command: the file a context menu passed in, or else the active editor tab. */
export function resolveSource(arg: unknown): SourceRef | undefined {
	return arg instanceof vscode.Uri ? sourceForUri(arg) : sourceForActiveTab();
}

function sourceForActiveTab(): SourceRef | undefined {
	const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
	const input = tab?.input;
	// Custom editors (image previews, PDF viewers...) and notebooks have no text editor of their own.
	if (input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputNotebook) {
		return sourceForUri(input.uri, tab?.isDirty);
	}
	if (input instanceof vscode.TabInputNotebookDiff) {
		return sourceForUri(input.modified);
	}
	const editor = vscode.window.activeTextEditor;
	if (editor) {
		return { kind: 'text', uri: editor.document.uri, document: editor.document, selection: editor.selection };
	}
	if (input instanceof vscode.TabInputText) {
		return sourceForUri(input.uri);
	}
	if (input instanceof vscode.TabInputTextDiff) {
		return sourceForUri(input.modified);
	}
	return undefined;
}

function sourceForUri(uri: vscode.Uri, dirty = false): SourceRef {
	const key = uri.toString();
	const document = vscode.workspace.textDocuments.find(candidate => candidate.uri.toString() === key);
	if (document) {
		const editor = vscode.window.activeTextEditor;
		return { kind: 'text', uri, document, selection: editor?.document === document ? editor.selection : undefined };
	}
	const notebook = vscode.workspace.notebookDocuments.find(candidate => candidate.uri.toString() === key);
	if (notebook) {
		return { kind: 'binary', uri, dirty: notebook.isDirty };
	}
	if (imageMimeType(uri.path) || isKnownBinary(uri.path)) {
		return { kind: 'binary', uri, dirty };
	}
	return { kind: 'unopened', uri, dirty };
}

/** Refresh the original URI, not whichever tab now has focus. */
export function afterPicker(source: SourceRef): SourceRef {
	if (source.kind === 'text') {
		if (source.document.isClosed) {
			throw new UserError('The document was closed. Reopen it and try again.');
		}
		return source;
	}
	const key = source.uri.toString();
	for (const group of vscode.window.tabGroups.all) {
		const tab = group.tabs.find(({ input }) => input instanceof vscode.TabInputCustom && input.uri.toString() === key);
		if (tab) {
			return sourceForUri(source.uri, tab.isDirty);
		}
	}
	return sourceForUri(source.uri, source.dirty);
}

/** Only printing needs to distinguish text from unknown binary formats. */
export async function openSource(source: SourceRef): Promise<Source> {
	if (source.kind !== 'unopened') {
		return source;
	}
	const { uri, dirty } = source;
	try {
		const opened = await vscode.workspace.openTextDocument(uri);
		return { kind: 'text', uri, document: opened };
	} catch {
		// VS Code will not open binary files as text.
		return { kind: 'binary', uri, dirty };
	}
}

/** A file name for the document on this computer. */
export function sourceName(source: SourceRef): string {
	const nameless = source.uri.scheme === 'untitled' || source.uri.scheme === 'output';
	return suggestFileName(source.uri.path, {
		addExtension: nameless,
		languageId: source.kind === 'text' ? source.document.languageId : undefined,
	});
}

/**
 * The document's bytes. A saved text document is copied byte for byte from
 * its file, keeping its encoding, BOM and line endings. Unsaved or untitled
 * documents, and those with no file behind them, are encoded from the editor
 * text using the document's encoding.
 */
export async function readSource(source: SourceRef): Promise<SourceContent> {
	if (source.kind === 'unopened' && !source.dirty) {
		// Only VS Code knows whether a provider treats differently cased paths as
		// the same document. Never substitute a different file on case-sensitive disks.
		const key = source.uri.toString(true).toLowerCase();
		const possibleAlias = source.uri.path.includes('\\') || path.posix.normalize(source.uri.path) !== source.uri.path
			|| vscode.workspace.textDocuments.some(doc => doc.isDirty && doc.uri.toString(true).toLowerCase() === key);
		if (possibleAlias || vscode.workspace.fs.isWritableFileSystem(source.uri.scheme) === undefined) {
			const opened = await openSource(source);
			if (opened.kind === 'text') {
				// Opening the document may also have activated its file system provider.
				return readSource(opened);
			}
		}
	}
	if (source.kind !== 'text') {
		return { bytes: await vscode.workspace.fs.readFile(source.uri), unsavedChanges: source.dirty ? 'excluded' : 'none' };
	}
	const { document } = source;
	if (!document.isUntitled && !document.isDirty) {
		try {
			return { bytes: await vscode.workspace.fs.readFile(document.uri), unsavedChanges: 'none' };
		} catch {
			// No file system behind this document (output channels, some virtual documents): use the editor text.
		}
	}
	return {
		bytes: await vscode.workspace.encode(document.getText(), { encoding: document.encoding }),
		unsavedChanges: document.isDirty && !document.isUntitled ? 'included' : 'none',
	};
}
