import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { lpArguments, parseLpJobId, parseLpstatDefault, parseLpstatPrinters, parseWindowsPrinters, printerLabel, sortPrinters, type Printer } from '../../printers';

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
