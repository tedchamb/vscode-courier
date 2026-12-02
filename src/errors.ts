/** A problem the user can do something about. Shown as a warning, without a stack trace. */
export class UserError extends Error {
	override readonly name = 'UserError';
}

export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
