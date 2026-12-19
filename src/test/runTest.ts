import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
	const extensionDevelopmentPath = process.env.COURIER_TEST_EXTENSION_PATH || path.resolve(__dirname, '../..');
	const extensionTestsPath = path.resolve(__dirname, 'suite', 'index');
	// VS Code creates a Unix socket inside its user data directory, and macOS
	// limits socket paths to ~104 bytes, so keep that directory short instead of
	// using the default under the (possibly deeply nested) extension folder.
	const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'courier-vscode-'));
	// Keep the test instance quiet. Turning off the AI features also stops VS Code 1.149+
	// from starting its agent host, which otherwise keeps VS Code from exiting after the tests.
	fs.mkdirSync(path.join(userDataDir, 'User'));
	fs.writeFileSync(
		path.join(userDataDir, 'User', 'settings.json'),
		JSON.stringify({ 'chat.disableAIFeatures': true, 'workbench.startupEditor': 'none', 'telemetry.telemetryLevel': 'off' }, null, '\t'),
	);
	try {
		await runTests({
			extensionDevelopmentPath,
			extensionTestsPath,
			// VSCODE_TEST_VERSION picks the VS Code to test against ('stable', 'insiders' or a version such as '1.100.0').
			version: process.env.VSCODE_TEST_VERSION || 'stable',
			launchArgs: [`--user-data-dir=${userDataDir}`, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes'],
		});
	} finally {
		// On Windows, VS Code's processes can keep log files in here open for a moment after
		// the tests finish, so retry while they shut down. A leftover temporary folder is not
		// a test failure, so give up with a warning rather than failing the run.
		try {
			fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
		} catch (error) {
			console.warn(`Could not remove ${userDataDir}: ${error}`);
		}
	}
}

main().catch(error => {
	console.error('Failed to run tests:', error);
	process.exit(1);
});
