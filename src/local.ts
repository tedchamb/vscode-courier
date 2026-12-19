/**
 * Things that happen on this computer rather than through VS Code: temporary
 * files, opening files with local apps and revealing them in the file manager.
 */
import { spawn } from 'child_process';
import { existsSync, promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { UserError } from './errors';

/** Print pages and copies opened in local apps go here. */
export const TEMP_ROOT = path.join(os.tmpdir(), 'vscode-courier');

/** Browsers and viewers keep reading a file for a while after it is opened, so temporary files live for a day. */
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

async function checkTempRoot(root: string): Promise<void> {
	if (!(await fs.lstat(root)).isDirectory()) {
		throw new Error(`Courier needs a temporary directory, not a file or symbolic link: ${root}`);
	}
}

/** Writes a file into its own new folder (so names never clash) and returns its path. */
export async function writeTempFile(name: string, data: Uint8Array | string, root = TEMP_ROOT): Promise<string> {
	await fs.mkdir(root, { recursive: true });
	await checkTempRoot(root);
	const folder = await fs.mkdtemp(path.join(root, 'job-'));
	const file = path.join(folder, name);
	try {
		await fs.writeFile(file, data);
	} catch (error) {
		try {
			await fs.rm(folder, { recursive: true, force: true });
		} catch (cleanupError) {
			throw new AggregateError([error, cleanupError], `Could not write or clean up ${file}: ${error}`);
		}
		throw error;
	}
	return file;
}

/** Deletes temporary files older than a day. Returns how many jobs were removed. */
export async function removeStaleTempFiles(root = TEMP_ROOT, now = Date.now(), warn: (message: string) => void = console.warn): Promise<number> {
	let entries;
	try {
		await checkTempRoot(root);
		entries = await fs.opendir(root);
	} catch (error) {
		if (isMissing(error)) {
			return 0;
		}
		throw error;
	}
	let removed = 0;
	for await (const entry of entries) {
		if (!entry.isDirectory() || !/^job-[a-zA-Z0-9]{6}$/.test(entry.name)) {
			continue;
		}
		const folder = path.join(root, entry.name);
		try {
			const stat = await fs.lstat(folder);
			if (stat.isDirectory() && now - stat.mtimeMs > STALE_AFTER_MS) {
				await fs.rm(folder, { recursive: true, force: true });
				removed++;
			}
		} catch (error) {
			// Another window may have removed the same job.
			if (!isMissing(error)) {
				warn(`Could not remove temporary job ${folder}: ${error}`);
			}
		}
	}
	return removed;
}

function isMissing(error: unknown): boolean {
	return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export function expandHome(folder: string, home = os.homedir()): string {
	if (folder === '~') {
		return home;
	}
	if (folder.startsWith('~/') || folder.startsWith('~\\')) {
		return path.join(home, folder.slice(2));
	}
	return folder;
}

/** Shortens paths under the home folder to `~/...` for messages (not on Windows, where `~` means nothing). */
export function tildify(file: string, home = os.homedir(), platform: NodeJS.Platform = process.platform): string {
	if (platform === 'win32' || !home) {
		return file;
	}
	if (file === home) {
		return '~';
	}
	return file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file;
}

export function defaultDownloadFolder(): string {
	const downloads = path.join(os.homedir(), 'Downloads');
	return existsSync(downloads) ? downloads : os.homedir();
}

/** A command that hands a file to the operating system. */
export interface LaunchSpec {
	command: string;
	args: string[];
	/** Extra environment variables, used to pass paths to PowerShell without quoting. */
	env?: Record<string, string>;
	/** Start the process in the background instead of waiting for it (it may be the app itself). */
	detached?: boolean;
	/** The command reports failure even when it worked (Windows Explorer does). */
	ignoreExitCode?: boolean;
}

/** Opens a file with its default app, or with `app` (an application name on macOS, a command or path elsewhere). */
export function openSpec(file: string, app?: string, platform: NodeJS.Platform = process.platform): LaunchSpec {
	switch (platform) {
		case 'darwin':
			return { command: 'open', args: app ? ['-a', app, file] : [file] };
		case 'win32':
			return app
				? {
						command: 'powershell.exe',
						// [char]34 is a double quote: literal quotes do not survive the trip through the Windows command line.
						args: ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:COURIER_APP -ArgumentList ([char]34 + $env:COURIER_FILE + [char]34)'],
						env: { COURIER_APP: app, COURIER_FILE: file },
					}
				: {
						command: 'powershell.exe',
						args: ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:COURIER_FILE'],
						env: { COURIER_FILE: file },
					};
		default:
			return { command: app || 'xdg-open', args: [file], detached: true };
	}
}

/** Shows a file in the file manager (selected, where the platform supports that). */
export function revealSpec(file: string, platform: NodeJS.Platform = process.platform): LaunchSpec {
	switch (platform) {
		case 'darwin':
			return { command: 'open', args: ['-R', file] };
		case 'win32':
			return { command: 'explorer.exe', args: [`/select,${file}`], ignoreExitCode: true };
		default:
			return { command: 'xdg-open', args: [path.dirname(file)], detached: true };
	}
}

export function revealLabel(platform: NodeJS.Platform = process.platform): string {
	switch (platform) {
		case 'darwin':
			return 'Reveal in Finder';
		case 'win32':
			return 'Reveal in File Explorer';
		default:
			return 'Open Containing Folder';
	}
}

const MAX_DIAGNOSTIC_CHARS = 8192;

export function launch(spec: LaunchSpec, timeoutMs = 30_000): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn(spec.command, spec.args, {
			env: spec.env ? { ...process.env, ...spec.env } : process.env,
			detached: spec.detached,
			stdio: spec.detached ? 'ignore' : ['ignore', 'ignore', 'pipe'],
			windowsHide: true,
		});
		if (spec.detached) {
			child.once('error', reject);
			child.once('spawn', () => {
				child.unref();
				resolve();
			});
			return;
		}
		let stderr = '';
		let truncated = false;
		child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
			const room = MAX_DIAGNOSTIC_CHARS - stderr.length;
			stderr += chunk.slice(0, room);
			truncated ||= chunk.length > room;
		});
		const finish = (code: number | null) => {
			clearTimeout(timer);
			if (code === 0 || spec.ignoreExitCode) {
				resolve();
			} else {
				const detail = stderr.trim() || `${spec.command} exited with code ${code}`;
				reject(new Error(truncated ? `${detail} [output truncated]` : detail));
			}
		};
		const timer = setTimeout(() => {
			// A descendant may have inherited stderr and delayed close after the helper exited.
			if (child.exitCode !== null || child.signalCode !== null) {
				finish(child.exitCode);
				child.stderr?.destroy();
				return;
			}
			// A failed kill can emit an error synchronously. Don't let that trigger a second launch.
			reject(new UserError(`${spec.command} did not respond in time. Check whether the file was opened or revealed before trying again.`));
			// Explorer can become the desktop shell. Stop waiting, but never terminate it.
			if (!spec.ignoreExitCode) {
				child.kill();
			}
			child.stderr?.destroy();
			child.unref();
		}, timeoutMs);
		child.once('error', error => {
			clearTimeout(timer);
			reject(error);
		});
		child.once('close', finish);
	});
}
