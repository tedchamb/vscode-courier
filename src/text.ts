/** Plain-text helpers for printing. */

export interface LinePosition {
	line: number;
	character: number;
}

/**
 * The whole lines (0-based, inclusive) a selection covers. A selection that
 * ends at the very start of a line, which is what dragging down to the next
 * line gives you, does not include that line.
 */
export function selectedLines(start: LinePosition, end: LinePosition): { first: number; last: number } {
	const last = end.character === 0 && end.line > start.line ? end.line - 1 : end.line;
	return { first: start.line, last };
}

export function normalizeNewlines(text: string): string {
	return text.replace(/\r\n?/g, '\n');
}

/** Replaces tabs with spaces up to the next tab stop, the way an editor shows them. */
export function expandTabs(text: string, tabSize: number): string {
	if (!text.includes('\t')) {
		return text;
	}
	const size = Math.max(1, Math.floor(tabSize) || 1);
	return text
		.split('\n')
		.map(line => {
			if (!line.includes('\t')) {
				return line;
			}
			let result = '';
			let column = 0;
			for (const char of line) {
				if (char === '\t') {
					const spaces = size - (column % size);
					result += ' '.repeat(spaces);
					column += spaces;
				} else {
					result += char;
					column += 1;
				}
			}
			return result;
		})
		.join('\n');
}

/** Prefixes every line with its right-aligned line number. */
export function numberLines(text: string, firstLine = 1): string {
	const lines = text.split('\n');
	const trailingNewline = lines.length > 1 && lines[lines.length - 1] === '';
	if (trailingNewline) {
		lines.pop();
	}
	const width = String(firstLine + lines.length - 1).length;
	const numbered = lines.map((line, index) => `${String(firstLine + index).padStart(width)}  ${line}`);
	return numbered.join('\n') + (trailingNewline ? '\n' : '');
}
