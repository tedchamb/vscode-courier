import * as vscode from 'vscode';
import { Courier } from './courier';

export function activate(context: vscode.ExtensionContext): void {
	context.subscriptions.push(new Courier(context));
}

export function deactivate(): void {
	// Everything is disposed through context.subscriptions.
}
