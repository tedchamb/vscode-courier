import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extensionForLanguage, imageMimeType, isKnownBinary, isOpenableLocally, remoteLabel, sanitizeFileName, suggestFileName } from '../../files';

describe('suggestFileName', () => {
	it('uses the last segment of the path', () => {
		assert.equal(suggestFileName('/workspaces/repo/src/app.ts'), 'app.ts');
	});

	it('keeps real file names that have no extension', () => {
		assert.equal(suggestFileName('/workspaces/repo/Dockerfile'), 'Dockerfile');
		assert.equal(suggestFileName('/home/codespace/.bashrc'), '.bashrc');
	});

	it('adds an extension for the language to nameless documents', () => {
		assert.equal(suggestFileName('Untitled-1', { addExtension: true, languageId: 'python' }), 'Untitled-1.py');
		assert.equal(suggestFileName('Untitled-2', { addExtension: true, languageId: 'not-a-language' }), 'Untitled-2.txt');
		assert.equal(suggestFileName('Untitled-3', { addExtension: true }), 'Untitled-3.txt');
	});

	it('does not add a second extension', () => {
		assert.equal(suggestFileName('notes.md', { addExtension: true, languageId: 'markdown' }), 'notes.md');
	});

	it('falls back to a generic name', () => {
		assert.equal(suggestFileName('/', { addExtension: true }), 'document.txt');
		assert.equal(suggestFileName('/'), 'document');
	});

	it('handles Windows separators', () => {
		assert.equal(suggestFileName('C:\\work\\report.csv'), 'report.csv');
	});
});

describe('sanitizeFileName', () => {
	it('replaces characters that Windows does not allow', () => {
		assert.equal(sanitizeFileName('a<b>c:d"e|f?g*h'), 'a_b_c_d_e_f_g_h');
		assert.equal(sanitizeFileName('tab\there'), 'tab_here');
	});

	it('drops trailing dots and spaces', () => {
		assert.equal(sanitizeFileName('report. . '), 'report');
	});

	it('renames reserved Windows device names', () => {
		assert.equal(sanitizeFileName('con.txt'), '_con.txt');
		assert.equal(sanitizeFileName('LPT1'), '_LPT1');
		assert.equal(sanitizeFileName('console.txt'), 'console.txt');
	});

	it('never returns an empty name', () => {
		assert.equal(sanitizeFileName('..'), 'document');
		assert.equal(sanitizeFileName('   '), 'document');
	});

	it('shortens very long names but keeps the extension', () => {
		const name = sanitizeFileName(`${'x'.repeat(300)}.json`);
		assert.equal(name.length, 200);
		assert.ok(name.endsWith('.json'));
	});
});

describe('extensionForLanguage', () => {
	it('knows common languages and ignores inherited object keys', () => {
		assert.equal(extensionForLanguage('typescriptreact'), '.tsx');
		assert.equal(extensionForLanguage('shellscript'), '.sh');
		assert.equal(extensionForLanguage('constructor'), '.txt');
	});
});

describe('imageMimeType', () => {
	it('recognizes images browsers can show, in any case', () => {
		assert.equal(imageMimeType('a.png'), 'image/png');
		assert.equal(imageMimeType('PHOTO.JPG'), 'image/jpeg');
		assert.equal(imageMimeType('logo.svg'), 'image/svg+xml');
	});

	it('ignores everything else', () => {
		assert.equal(imageMimeType('scan.tiff'), undefined);
		assert.equal(imageMimeType('app.ts'), undefined);
		assert.equal(imageMimeType('toString'), undefined);
	});
});

describe('isKnownBinary', () => {
	it('flags binary formats but not text', () => {
		assert.equal(isKnownBinary('report.pdf'), true);
		assert.equal(isKnownBinary('archive.tar.gz'), true);
		assert.equal(isKnownBinary('logo.svg'), false);
		assert.equal(isKnownBinary('app.ts'), false);
	});
});

describe('isOpenableLocally', () => {
	it('allows documents, images and media', () => {
		for (const name of ['report.pdf', 'photo.PNG', 'notes.txt', 'data.csv', 'coverage.html', 'talk.mp4', 'slides.pptx']) {
			assert.equal(isOpenableLocally(name), true, name);
		}
	});

	it('refuses anything that could run code', () => {
		for (const name of ['install.sh', 'run.command', 'tool.exe', 'script.js', 'setup.py', 'macro.docm', 'link.lnk', 'app.jar', 'Makefile', '.env']) {
			assert.equal(isOpenableLocally(name), false, name);
		}
	});
});

describe('remoteLabel', () => {
	it('names the common remotes', () => {
		assert.equal(remoteLabel('codespaces+fuzzy-guacamole-5g4x'), 'Codespace fuzzy-guacamole-5g4x');
		assert.equal(remoteLabel('ssh-remote+build-box'), 'SSH build-box');
		assert.equal(remoteLabel('wsl+Ubuntu'), 'WSL Ubuntu');
		assert.equal(remoteLabel('tunnel+desk'), 'Tunnel desk');
		assert.equal(remoteLabel('dev-container+7b22686f737450617468223a222f55736572732f74227d'), 'Dev Container');
	});

	it('leaves out hex-encoded details', () => {
		assert.equal(remoteLabel('ssh-remote+7b22686f73744e616d65223a2262227d'), 'SSH');
	});

	it('falls back to the remote kind', () => {
		assert.equal(remoteLabel('k8s-container+pod'), 'k8s-container');
		assert.equal(remoteLabel('codespaces'), 'Codespace');
	});
});
