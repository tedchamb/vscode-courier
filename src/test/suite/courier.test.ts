/**
 * End-to-end tests that run the commands inside a real VS Code instance.
 * Nothing is printed and no app is opened: the commands are run with
 * `{ open: false }` (print pages and local copies are only written) or a
 * download `target` (instead of the save dialog), and the results checked.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { afterPicker, readSource } from '../../source';

const EXTENSION_ID = 'tedchamb.courier';
// A 1×1 transparent PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

async function until(condition: () => boolean, description: string, timeoutMs = 15_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!condition()) {
		if (Date.now() > deadline) {
			throw new Error(`Timed out waiting for ${description}`);
		}
		await new Promise(resolve => setTimeout(resolve, 100));
	}
}

async function closeAllEditors(): Promise<void> {
	// Revert first so closing never asks whether to save.
	for (const document of vscode.workspace.textDocuments.filter(candidate => candidate.isDirty)) {
		await vscode.window.showTextDocument(document);
		await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
	}
	await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}

describe('Courier', function () {
	let dir: string;

	function file(name: string, contents: string | Buffer): vscode.Uri {
		const filePath = path.join(dir, name);
		fs.mkdirSync(path.dirname(filePath), { recursive: true });
		fs.writeFileSync(filePath, contents);
		return vscode.Uri.file(filePath);
	}

	async function run<T>(command: string, ...args: unknown[]): Promise<T> {
		return vscode.commands.executeCommand<T>(command, ...args);
	}

	before(async () => {
		dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'courier-test-')));
		const extension = vscode.extensions.getExtension(EXTENSION_ID);
		assert.ok(extension, `${EXTENSION_ID} is not installed`);
		await extension.activate();
	});

	after(() => {
		// VS Code may still hold files in here open, and Windows will not delete those,
		// so a leftover temporary folder is not a test failure.
		try {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
		} catch (error) {
			console.warn(`Could not remove ${dir}: ${error}`);
		}
	});

	afterEach(closeAllEditors);

	it('registers its commands', async () => {
		const commands = await vscode.commands.getCommands(true);
		for (const id of ['courier.download', 'courier.print', 'courier.printSelection', 'courier.sendToPrinter', 'courier.openLocally']) {
			assert.ok(commands.includes(id), id);
		}
	});

	describe('Download to This Computer', () => {
		it('reports excluded changes for a dirty custom editor after the picker', async () => {
			const uri = file('custom.dat', 'saved');
			const content = await readSource(afterPicker({ kind: 'unopened', uri, dirty: true }));
			assert.strictEqual(content.unsavedChanges, 'excluded');
			assert.strictEqual(Buffer.from(content.bytes).toString(), 'saved');
		});

		it('saves an untitled document', async () => {
			const document = await vscode.workspace.openTextDocument({ language: 'python', content: 'print("héllo wörld")\n' });
			await vscode.window.showTextDocument(document);
			const target = path.join(dir, 'downloads', 'untitled.py');
			fs.mkdirSync(path.dirname(target), { recursive: true });

			const saved = await run<vscode.Uri>('courier.download', undefined, { target });

			// Compare through Uri.fsPath, which lower-cases Windows drive letters.
			assert.strictEqual(saved?.fsPath, vscode.Uri.file(target).fsPath);
			assert.strictEqual(fs.readFileSync(target, 'utf8'), 'print("héllo wörld")\n');
		});

		it('copies a saved file byte for byte, keeping its BOM and line endings', async () => {
			const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('one\r\ntwo\r\n')]);
			await vscode.window.showTextDocument(file('crlf.txt', bytes));
			const target = path.join(dir, 'downloads', 'crlf.txt');

			await run('courier.download', undefined, { target });

			assert.deepStrictEqual(fs.readFileSync(target), bytes);
		});

		it('includes unsaved changes', async () => {
			const editor = await vscode.window.showTextDocument(file('dirty.txt', 'saved\n'));
			await editor.edit(edit => edit.insert(new vscode.Position(0, 0), 'unsaved '));
			const target = path.join(dir, 'downloads', 'dirty.txt');

			await run('courier.download', undefined, { target });

			assert.strictEqual(fs.readFileSync(target, 'utf8'), 'unsaved saved\n');
		});

		it('lets the provider resolve case-only aliases of dirty documents', async () => {
			const uri = file('Alias.txt', 'saved');
			const editor = await vscode.window.showTextDocument(uri);
			await editor.edit(edit => edit.insert(new vscode.Position(0, 0), 'dirty '));
			const alias = vscode.Uri.file(path.join(dir, 'alias.txt'));
			const sameFile = fs.existsSync(alias.fsPath);
			if (!sameFile) {
				file('alias.txt', 'separate');
			}
			const target = path.join(dir, 'alias-copy.txt');
			await run('courier.download', alias, { target });
			assert.strictEqual(fs.readFileSync(target, 'utf8'), sameFile ? 'dirty saved' : 'separate');
		});

		it('saves in the encoding of the document', async () => {
			const latin1 = Buffer.from('caf\xe9\n', 'latin1');
			const uri = file('latin1.txt', latin1);
			const document = await vscode.workspace.openTextDocument(uri, { encoding: 'iso88591' });
			const editor = await vscode.window.showTextDocument(document);
			await editor.edit(edit => edit.insert(new vscode.Position(1, 0), 'na\xefve\n'));
			const target = path.join(dir, 'downloads', 'latin1.txt');

			await run('courier.download', undefined, { target });

			assert.deepStrictEqual(fs.readFileSync(target), Buffer.from('caf\xe9\nna\xefve\n', 'latin1'));
		});

		it('downloads the image shown in an image preview', async () => {
			await run('vscode.open', file('pixel.png', PNG));
			await until(() => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputCustom, 'the image preview');
			const target = path.join(dir, 'downloads', 'pixel.png');

			await run('courier.download', undefined, { target });

			assert.deepStrictEqual(fs.readFileSync(target), PNG);
		});

		it('downloads a file passed in by a context menu', async () => {
			const pdf = file('docs/report.pdf', '%PDF-1.4 not really a pdf');
			const target = path.join(dir, 'downloads', 'report.pdf');

			await run('courier.download', pdf, { target });

			assert.strictEqual(fs.readFileSync(target, 'utf8'), '%PDF-1.4 not really a pdf');
		});

		it('copies a closed text file without opening it as a document', async () => {
			const bytes = Buffer.from('caf\xe9\r\n', 'latin1');
			const uri = file('never-opened.txt', bytes);
			const target = path.join(dir, 'copied.txt');
			let opened = false;
			const listener = vscode.workspace.onDidOpenTextDocument(doc => {
				if (doc.uri.toString() === uri.toString()) {
					opened = true;
				}
			});
			try {
				await run('courier.download', uri, { target });
				assert.deepStrictEqual(fs.readFileSync(target), bytes);
				assert.equal(opened, false);
			} finally {
				listener.dispose();
			}
		});
	});

	describe('Print', () => {
		it('prints large files through the bundled renderer', async () => {
			const uri = file('large.ts', 'const greeting = "hello";\n'.repeat(2000));
			const page = fs.readFileSync(await run<string>('courier.print', uri, { open: false }), 'utf8');
			assert.match(page, /data-n="2000"><span class="src"><span class="hljs-keyword">const<\/span>/);
		});

		it('offers a rendered selection even when the full Markdown prints as source', async () => {
			const editor = await vscode.window.showTextDocument(file('large.md', '# Title\n\n```ts\n' + 'const x = 1;\n'.repeat(5000) + '```'));
			const full = fs.readFileSync(await run<string>('courier.print', undefined, { open: false }), 'utf8');
			assert.doesNotMatch(full, /<article class="markdown">/);
			editor.selection = new vscode.Selection(0, 0, 1, 0);
			const part = fs.readFileSync(await run<string>('courier.printSelection', undefined, { open: false }), 'utf8');
			assert.match(part, /<h1[^>]*>Title<\/h1>/);
		});

		it('turns code into a highlighted page with line numbers', async () => {
			await vscode.window.showTextDocument(file('app.ts', 'const tag = "<b>";\n/* a\ncomment */\n'));

			const page = fs.readFileSync(await run<string>('courier.print', undefined, { open: false }), 'utf8');

			assert.match(page, /<title>app\.ts<\/title>/);
			assert.match(page, /<span class="hljs-keyword">const<\/span>/);
			assert.match(page, /&lt;b&gt;/);
			assert.doesNotMatch(page, /"<b>"/);
			assert.match(page, /data-n="3"><span class="src"><span class="hljs-comment">comment \*\/<\/span>/);
			assert.ok(page.includes(vscode.Uri.file(path.join(dir, 'app.ts')).fsPath), 'the header says where the file is');
		});

		it('prints the selected lines with their own line numbers', async () => {
			const editor = await vscode.window.showTextDocument(file('lines.txt', 'one\ntwo\nthree\nfour\n'));
			editor.selection = new vscode.Selection(1, 1, 3, 0);

			const page = fs.readFileSync(await run<string>('courier.printSelection', undefined, { open: false }), 'utf8');

			assert.match(page, /data-n="2"><span class="src">two<\/span>/);
			assert.match(page, /data-n="3"><span class="src">three<\/span>/);
			assert.doesNotMatch(page, />one</);
			assert.doesNotMatch(page, />four</);
		});

		it('refuses to print an empty selection', async () => {
			await vscode.window.showTextDocument(file('nothing.txt', 'text\n'));

			assert.strictEqual(await run('courier.printSelection', undefined, { open: false }), undefined);
		});

		it('renders Markdown with its images and highlighted code', async () => {
			file('docs/pixel.png', PNG);
			await vscode.window.showTextDocument(file('docs/README.md', '# Hello\n\n![pixel](pixel.png)\n\n```js\nconst answer = 42;\n```\n'));

			const page = fs.readFileSync(await run<string>('courier.print', undefined, { open: false }), 'utf8');

			assert.match(page, /<article class="markdown">/);
			assert.match(page, /<h1[^>]*>Hello<\/h1>/);
			assert.ok(page.includes(`src="data:image/png;base64,${PNG.toString('base64')}"`), 'the image is embedded');
			assert.match(page, /<span class="hljs-keyword">const<\/span>/);
		});

		it('prints the source of Markdown when asked to', async () => {
			const settings = vscode.workspace.getConfiguration('courier.print');
			await settings.update('markdown', 'source', vscode.ConfigurationTarget.Global);
			try {
				await vscode.window.showTextDocument(file('notes.md', '# Notes\n'));

				const page = fs.readFileSync(await run<string>('courier.print', undefined, { open: false }), 'utf8');

				assert.doesNotMatch(page, /<article class="markdown">/);
				assert.match(page, /data-n="1"><span class="src"><span class="hljs-section"># Notes<\/span>/);
			} finally {
				await settings.update('markdown', undefined, vscode.ConfigurationTarget.Global);
			}
		});

		it('embeds the image shown in an image preview', async () => {
			await run('vscode.open', file('print-me.png', PNG));
			await until(() => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputCustom, 'the image preview');

			const page = fs.readFileSync(await run<string>('courier.print', undefined, { open: false }), 'utf8');

			assert.ok(page.includes(`<img src="data:image/png;base64,${PNG.toString('base64')}" alt="print-me.png">`));
		});

		it('hands documents such as PDFs to the local app that opens them', async () => {
			const pdf = file('manual.pdf', '%PDF-1.4 manual');

			const copy = await run<string>('courier.print', pdf, { open: false });

			assert.strictEqual(path.basename(copy), 'manual.pdf');
			assert.strictEqual(fs.readFileSync(copy, 'utf8'), '%PDF-1.4 manual');
		});
	});

	describe('Open in Local App', () => {
		it('opens a copy of documents', async () => {
			const copy = await run<string>('courier.openLocally', file('data.csv', 'a,b\n1,2\n'), { open: false });

			assert.strictEqual(path.basename(copy), 'data.csv');
			assert.strictEqual(fs.readFileSync(copy, 'utf8'), 'a,b\n1,2\n');
		});

		it('refuses files that could run code', async () => {
			assert.strictEqual(await run('courier.openLocally', file('install.sh', 'echo hi\n'), { open: false }), undefined);
		});
	});
});
