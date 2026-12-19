import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { UserError } from '../../errors';
import { expandHome, launch, openSpec, removeStaleTempFiles, revealLabel, revealSpec, tildify, writeTempFile } from '../../local';

describe('launch', () => {
	it('drains large diagnostics while bounding the error message', async () => {
		const args = ['-e', 'process.stderr.write("problem: " + "x".repeat(4 * 1024 * 1024)); process.exitCode = 1'];
		await assert.rejects(launch({ command: process.execPath, args }), (error: Error) => {
			assert.match(error.message, /^problem: .* \[output truncated\]$/);
			assert.ok(error.message.length < 8300);
			return true;
		});
	});

	it('stops waiting on a stalled helper', async () => {
		const args = ['-e', 'setTimeout(() => {}, 10000)'];
		await assert.rejects(launch({ command: process.execPath, args }, 100), /did not respond in time/);
	});

	it('preserves the timeout warning if termination fails synchronously', async t => {
		t.mock.method(ChildProcess.prototype, 'kill', function (this: ChildProcess) {
			this.emit('error', new Error('denied'));
			return false;
		});

		it('honors a successful exit when a descendant inherits stderr', async () => {
			const script = `require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], {
				stdio: ['ignore', 'ignore', 'inherit']
			}).unref()`;
			await launch({ command: process.execPath, args: ['-e', script] }, 1000);
		});
		const args = ['-e', 'setTimeout(() => {}, 200)'];
		await assert.rejects(launch({ command: process.execPath, args }, 20), UserError);
	});

	it('still resolves detached apps on spawn', async () => {
		await launch({ command: process.execPath, args: ['-e', 'process.exitCode = 1'], detached: true }, 1);
	});
});

describe('openSpec', () => {
	it('uses open on macOS', () => {
		assert.deepEqual(openSpec('/t/a.html', undefined, 'darwin'), { command: 'open', args: ['/t/a.html'] });
		assert.deepEqual(openSpec('/t/a.html', 'Google Chrome', 'darwin'), { command: 'open', args: ['-a', 'Google Chrome', '/t/a.html'] });
	});

	it('starts xdg-open or the given browser in the background on Linux', () => {
		assert.deepEqual(openSpec('/t/a.html', undefined, 'linux'), { command: 'xdg-open', args: ['/t/a.html'], detached: true });
		assert.deepEqual(openSpec('/t/a.html', 'firefox', 'linux'), { command: 'firefox', args: ['/t/a.html'], detached: true });
	});

	it('passes paths to PowerShell through the environment on Windows', () => {
		const file = 'C:\\Users\\me\\AppData\\Local\\Temp\\vscode-courier\\job-1\\it\'s "here".html';
		for (const spec of [openSpec(file, undefined, 'win32'), openSpec(file, 'C:\\Program Files\\Browser\\browser.exe', 'win32')]) {
			assert.equal(spec.command, 'powershell.exe');
			assert.equal(spec.env?.COURIER_FILE, file);
			assert.ok(spec.args.every(arg => !arg.includes(file) && !arg.includes('"')), spec.args.join(' '));
		}
	});
});

describe('revealSpec', () => {
	it('selects the file where the platform can', () => {
		assert.deepEqual(revealSpec('/t/a.txt', 'darwin'), { command: 'open', args: ['-R', '/t/a.txt'] });
		assert.deepEqual(revealSpec('C:\\t\\a.txt', 'win32'), { command: 'explorer.exe', args: ['/select,C:\\t\\a.txt'], ignoreExitCode: true });
		assert.deepEqual(revealSpec('/t/a.txt', 'linux'), { command: 'xdg-open', args: ['/t'], detached: true });
	});

	it('names the file manager', () => {
		assert.equal(revealLabel('darwin'), 'Reveal in Finder');
		assert.equal(revealLabel('win32'), 'Reveal in File Explorer');
		assert.equal(revealLabel('linux'), 'Open Containing Folder');
	});
});

describe('expandHome / tildify', () => {
	it('expands ~', () => {
		assert.equal(expandHome('~', '/home/me'), '/home/me');
		assert.equal(expandHome('~/Downloads', '/home/me'), path.join('/home/me', 'Downloads'));
		assert.equal(expandHome('/tmp/~x', '/home/me'), '/tmp/~x');
	});

	it('shortens paths under home, except on Windows', () => {
		assert.equal(tildify('/home/me/Downloads', '/home/me', 'linux'), '~/Downloads');
		assert.equal(tildify('/home/me', '/home/me', 'darwin'), '~');
		assert.equal(tildify('/home/meadow/x', '/home/me', 'linux'), '/home/meadow/x');
		assert.equal(tildify('C:\\Users\\me\\x', 'C:\\Users\\me', 'win32'), 'C:\\Users\\me\\x');
	});
});

describe('temporary files', () => {
	let root: string;

	before(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), 'courier-unit-'));
	});

	after(() => {
		fs.rmSync(root, { recursive: true, force: true });
	});

	it('writes every job into its own folder', async () => {
		const first = await writeTempFile('same.txt', 'one', root);
		const second = await writeTempFile('same.txt', new Uint8Array([116, 119, 111]), root);
		assert.notEqual(path.dirname(first), path.dirname(second));
		assert.equal(fs.readFileSync(first, 'utf8'), 'one');
		assert.equal(fs.readFileSync(second, 'utf8'), 'two');
	});

	it('removes the partial job when a write fails', async () => {
		const before = fs.readdirSync(root);
		await assert.rejects(writeTempFile('missing/file.txt', 'text', root), { code: 'ENOENT' });
		assert.deepEqual(fs.readdirSync(root), before);
	});

	it('neither writes nor sweeps through a linked temporary root', async () => {
		const target = path.join(root, 'other');
		const link = path.join(root, 'link');
		fs.mkdirSync(target);
		fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
		await assert.rejects(writeTempFile('copy.txt', 'text', link), /symbolic link/);
		await assert.rejects(removeStaleTempFiles(link), /symbolic link/);
		assert.deepEqual(fs.readdirSync(target), []);
	});

	it('keeps unrelated job-prefixed directories and files', async () => {
		const other = path.join(root, 'job-unrelated');
		const file = path.join(root, 'job-123456');
		fs.mkdirSync(other);
		fs.writeFileSync(file, 'keep');
		const old = new Date(0);
		fs.utimesSync(other, old, old);
		fs.utimesSync(file, old, old);
		await removeStaleTempFiles(root);
		assert.ok(fs.existsSync(other));
		assert.ok(fs.existsSync(file));
	});

	it('removes jobs older than a day', async () => {
		const old = await writeTempFile('old.html', 'x', root);
		const fresh = await writeTempFile('fresh.html', 'y', root);
		const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
		fs.utimesSync(path.dirname(old), twoDaysAgo, twoDaysAgo);
		fs.writeFileSync(path.join(root, 'not-a-job.txt'), 'keep');
		fs.utimesSync(path.join(root, 'not-a-job.txt'), twoDaysAgo, twoDaysAgo);

		assert.equal(await removeStaleTempFiles(root), 1);
		assert.equal(fs.existsSync(old), false);
		assert.equal(fs.existsSync(fresh), true);
		assert.equal(fs.existsSync(path.join(root, 'not-a-job.txt')), true);
	});

	it('copes with a missing folder', async () => {
		assert.equal(await removeStaleTempFiles(path.join(root, 'missing')), 0);
	});
});
