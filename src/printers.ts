/**
 * Finding this computer's printers and sending jobs to them: CUPS (`lpstat`
 * and `lp`) on macOS and Linux, PowerShell on Windows.
 */
import { execFile } from 'child_process';
import { UserError } from './errors';

export interface Printer {
	/** The name the system addresses the printer by (CUPS queue or Windows printer name). */
	name: string;
	/** A friendlier name, when the system has one. */
	description?: string;
	isDefault: boolean;
}

interface RunResult {
	stdout: string;
	stderr: string;
}

type RunError = NodeJS.ErrnoException & Partial<RunResult>;

const WINDOWS_LIST_PRINTERS =
	"$ErrorActionPreference = 'Stop'; ConvertTo-Json -Compress -InputObject @(Get-CimInstance -ClassName Win32_Printer | Select-Object Name, Default)";
// The file and printer come in through the environment so no quoting is needed.
const WINDOWS_PRINT_TEXT =
	"$ErrorActionPreference = 'Stop'; Get-Content -LiteralPath $env:COURIER_FILE -Encoding UTF8 | Out-Printer -Name $env:COURIER_PRINTER";

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<RunResult> {
	return new Promise((resolve, reject) => {
		execFile(command, args, { env, encoding: 'utf8', windowsHide: true, timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
			if (error) {
				reject(Object.assign(error, { stdout, stderr }));
			} else {
				resolve({ stdout, stderr });
			}
		});
	});
}

/** CUPS messages are localized; ask for the untranslated ones so they can be parsed. */
function cupsEnvironment(): NodeJS.ProcessEnv {
	return { ...process.env, LC_ALL: 'C', LANG: 'C' };
}

function powershell(script: string, env: Record<string, string> = {}): Promise<RunResult> {
	return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { ...process.env, ...env });
}

function failure(command: string, error: unknown): Error {
	const runError = error as RunError;
	if (runError.code === 'ENOENT') {
		return new UserError(
			process.platform === 'win32'
				? 'Could not run Windows PowerShell (powershell.exe), which Courier uses to print.'
				: `Could not find the \`${command}\` command. Courier prints through CUPS; install it, or use "Courier: Print…" instead.`,
		);
	}
	if (command === 'lpstat') {
		// stdout can contain a partial listing, not a diagnostic.
		const detail = (runError.stderr?.trim() || runError.message).slice(0, 512);
		return new UserError(`Could not list printers. Check the local printing service or use "Courier: Print…" instead. (${detail})`);
	}
	const detail = (runError.stderr || runError.stdout || runError.message || '').trim();
	return new Error(`${command} failed: ${detail}`);
}

/** Parses `lpstat -l -p -d` with LC_ALL=C. The default can appear after the queue listing. */
export function parseLpstatPrinters(output: string): Printer[] {
	const defaultName = parseLpstatDefault(output);
	const printers: Printer[] = [];
	let current: Printer | undefined;
	for (const line of output.split(/\r?\n/)) {
		const header = /^printer (\S+)/.exec(line);
		if (header) {
			current = { name: header[1], isDefault: header[1] === defaultName };
			printers.push(current);
			continue;
		}
		const description = /^\s+Description:\s*(.*)$/.exec(line);
		if (description && current && description[1].trim()) {
			current.description = description[1].trim();
		}
	}
	return printers;
}

/** Parses `lpstat -d` (with LC_ALL=C). */
export function parseLpstatDefault(output: string): string | undefined {
	return /^system default destination:\s*(\S+)/m.exec(output)?.[1];
}

/** Parses the JSON list the Windows printer script prints. */
export function parseWindowsPrinters(output: string): Printer[] {
	const trimmed = output.trim();
	if (!trimmed) {
		return [];
	}
	const parsed: unknown = JSON.parse(trimmed);
	const entries: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
	const printers: Printer[] = [];
	for (const entry of entries) {
		if (entry && typeof entry === 'object' && typeof (entry as { Name?: unknown }).Name === 'string') {
			const { Name, Default } = entry as { Name: string; Default?: unknown };
			printers.push({ name: Name, isDefault: Default === true });
		}
	}
	return printers;
}

export function printerLabel(printer: Printer): string {
	return printer.description || printer.name;
}

/** The printer used last comes first, then the default printer, then the rest by name. */
export function sortPrinters(printers: readonly Printer[], lastUsed?: string): Printer[] {
	const rank = (printer: Printer) => (printer.name === lastUsed ? 0 : printer.isDefault ? 1 : 2);
	return [...printers].sort((a, b) => rank(a) - rank(b) || printerLabel(a).localeCompare(printerLabel(b)));
}

/** Arguments for `lp`. Every option is passed with its own `-o`. */
export function lpArguments(printer: string, title: string, options: readonly string[], file: string): string[] {
	const args = ['-d', printer, '-t', title];
	for (const option of options) {
		if (option.trim()) {
			args.push('-o', option.trim());
		}
	}
	args.push(file);
	return args;
}

/** The job id from `lp` output such as `request id is Office-42 (1 file(s))`. */
export function parseLpJobId(output: string): string | undefined {
	return /request id is (\S+)/.exec(output)?.[1];
}

/** The printers set up on this computer. */
export async function listPrinters(): Promise<Printer[]> {
	if (process.platform === 'win32') {
		try {
			return parseWindowsPrinters((await powershell(WINDOWS_LIST_PRINTERS)).stdout);
		} catch (error) {
			throw failure('powershell.exe', error);
		}
	}
	let listing: string;
	try {
		listing = (await run('lpstat', ['-l', '-p', '-d'], cupsEnvironment())).stdout;
	} catch (error) {
		const { stdout = '', stderr = '', code } = error as RunError;
		// CUPS can return nonzero for an empty list or an unset default.
		const empty = /^(?:lpstat:\s*)?no (?:destinations added|printers(?: added)?|system default destination)\.?$/i;
		const diagnostic = stderr.trim();
		const expected = diagnostic
			? diagnostic.split(/\r?\n/).every(line => !line.trim() || empty.test(line.trim()))
			: empty.test(stdout.trim()) || (/^printer /m.test(stdout) && /^no system default destination\.?$/im.test(stdout));
		if (typeof code !== 'number' || !expected) {
			throw failure('lpstat', error);
		}
		listing = stdout;
	}
	return parseLpstatPrinters(listing);
}

/**
 * Sends a file to a printer. On macOS and Linux, CUPS prints text, PDF and
 * common image files; on Windows only text is supported. Returns the job id
 * when the system reports one. The file can be deleted once this resolves:
 * `lp` and `Out-Printer` hand its contents to the print spooler before they exit.
 */
export async function submitPrintJob(file: string, printer: string, title: string, cupsOptions: readonly string[]): Promise<string | undefined> {
	if (process.platform === 'win32') {
		try {
			await powershell(WINDOWS_PRINT_TEXT, { COURIER_FILE: file, COURIER_PRINTER: printer });
			return undefined;
		} catch (error) {
			throw failure('powershell.exe', error);
		}
	}
	try {
		return parseLpJobId((await run('lp', lpArguments(printer, title, cupsOptions, file), cupsEnvironment())).stdout);
	} catch (error) {
		throw failure('lp', error);
	}
}
