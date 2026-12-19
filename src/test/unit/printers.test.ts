import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { describe, it } from 'node:test';
import { listPrinters, lpArguments, parseLpJobId, parseLpstatDefault, parseLpstatPrinters, parseWindowsPrinters, printerLabel, sortPrinters, type Printer } from '../../printers';

// `LC_ALL=C lpstat -l -p` on macOS, shortened.
const LPSTAT = `printer Office_Laser is idle.  enabled since Tue Oct 27 15:44:17 2026
	Form mounted:
	Content types: any
	Printer types: unknown
	Description: Office Laser (2nd floor)
	Alerts: none
	Location:
	Connection: direct
	Interface: /private/etc/cups/ppd/Office_Laser.ppd
printer Label_Maker disabled since Wed Nov 25 09:00:00 2026 -
	reason unknown
	Form mounted:
	Description:
	Alerts: none
`;

describe('CUPS discovery', { skip: process.platform === 'win32' }, () => {
	type Complete = (error: Error | null, stdout: string, stderr: string) => void;

	it('queries printers and their default with one invocation', async t => {
		const query = t.mock.method(childProcess, 'execFile', (command: string, args: string[], _options: unknown, done: Complete) => {
			assert.equal(command, 'lpstat');
			done(null, args.includes('-d') ? `${LPSTAT}system default destination: Office_Laser\n` : LPSTAT, '');
		});
		const printers = await listPrinters();
		assert.equal(query.mock.callCount(), 1);
		assert.equal(printers.length, 2);
		assert.equal(printers[0].isDefault, true);
	});

	it('distinguishes an empty list from an unavailable scheduler', async t => {
		let diagnostic = 'lpstat: No destinations added.';
		t.mock.method(childProcess, 'execFile', (_command: string, _args: string[], _options: unknown, done: Complete) => {
			done(Object.assign(new Error(diagnostic), { code: 1 }), 'no system default destination\n', diagnostic);
		});
		assert.deepEqual(await listPrinters(), []);
		diagnostic = 'lpstat: Scheduler is not running.';
		await assert.rejects(listPrinters(), /Scheduler is not running/);
		diagnostic = 'lpstat: No destinations added.\nlpstat: Scheduler is not running.';
		await assert.rejects(listPrinters(), /Scheduler is not running/);
	});

	it('reports the cause of failed discovery without including a partial queue listing', async t => {
		t.mock.method(childProcess, 'execFile', (_command: string, _args: string[], _options: unknown, done: Complete) => {
			done(new Error('stdout maxBuffer exceeded'), LPSTAT.repeat(100), '');
		});
		await assert.rejects(listPrinters(), (error: Error) => {
			assert.match(error.message, /stdout maxBuffer exceeded/);
			assert.doesNotMatch(error.message, /Office_Laser/);
			return true;
		});
	});
});

describe('parseLpstatPrinters', () => {
	it('reads printer names and descriptions', () => {
		assert.deepEqual(parseLpstatPrinters(LPSTAT), [
			{ name: 'Office_Laser', description: 'Office Laser (2nd floor)', isDefault: false },
			{ name: 'Label_Maker', isDefault: false },
		]);
	});

	it('copes with no printers', () => {
		assert.deepEqual(parseLpstatPrinters(''), []);
	});

	it('uses the default from the same response without losing descriptions', () => {
		assert.deepEqual(parseLpstatPrinters(`${LPSTAT}system default destination: Label_Maker\n`), [
			{ name: 'Office_Laser', description: 'Office Laser (2nd floor)', isDefault: false },
			{ name: 'Label_Maker', isDefault: true },
		]);
	});

	it('keeps the queue list when no default is set', () => {
		assert.deepEqual(parseLpstatPrinters(`${LPSTAT}no system default destination\n`), parseLpstatPrinters(LPSTAT));
	});
});

describe('parseLpstatDefault', () => {
	it('reads the default destination', () => {
		assert.equal(parseLpstatDefault('system default destination: Office_Laser\n'), 'Office_Laser');
	});

	it('copes with no default', () => {
		assert.equal(parseLpstatDefault('no system default destination\n'), undefined);
	});
});

describe('parseWindowsPrinters', () => {
	it('reads a list', () => {
		assert.deepEqual(parseWindowsPrinters('[{"Name":"Microsoft Print to PDF","Default":false},{"Name":"HP LaserJet","Default":true}]\r\n'), [
			{ name: 'Microsoft Print to PDF', isDefault: false },
			{ name: 'HP LaserJet', isDefault: true },
		]);
	});

	it('reads a single printer and no printers', () => {
		assert.deepEqual(parseWindowsPrinters('{"Name":"Only","Default":true}'), [{ name: 'Only', isDefault: true }]);
		assert.deepEqual(parseWindowsPrinters('[]'), []);
		assert.deepEqual(parseWindowsPrinters(''), []);
	});

	it('skips entries without a name', () => {
		assert.deepEqual(parseWindowsPrinters('[{"Default":true},null,{"Name":"Ok"}]'), [{ name: 'Ok', isDefault: false }]);
	});
});

describe('sortPrinters', () => {
	const printers: Printer[] = [
		{ name: 'b', description: 'Zebra', isDefault: false },
		{ name: 'c', isDefault: true },
		{ name: 'a', description: 'Alpha', isDefault: false },
		{ name: 'd', description: 'Delta', isDefault: false },
	];

	it('puts the default first, then sorts by label', () => {
		assert.deepEqual(sortPrinters(printers).map(printerLabel), ['c', 'Alpha', 'Delta', 'Zebra']);
	});

	it('puts the printer used last before the default', () => {
		assert.deepEqual(sortPrinters(printers, 'd').map(printer => printer.name), ['d', 'c', 'a', 'b']);
	});

	it('does not change its input', () => {
		sortPrinters(printers);
		assert.equal(printers[0].name, 'b');
	});
});

describe('lpArguments', () => {
	it('passes each option with its own -o and the file last', () => {
		assert.deepEqual(lpArguments('Office_Laser', 'app.ts', ['cpi=12', ' ', ' lpi=7 '], '/tmp/job/app.ts.txt'), [
			'-d',
			'Office_Laser',
			'-t',
			'app.ts',
			'-o',
			'cpi=12',
			'-o',
			'lpi=7',
			'/tmp/job/app.ts.txt',
		]);
	});
});

describe('parseLpJobId', () => {
	it('reads the job id', () => {
		assert.equal(parseLpJobId('request id is Office_Laser-42 (1 file(s))\n'), 'Office_Laser-42');
		assert.equal(parseLpJobId(''), undefined);
	});
});
