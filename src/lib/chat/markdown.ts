// Reads the few Markdown forms of an answer as data. A template draws the data, so model output is
// always text and never markup. Forms that are not read here stay as typed.

export interface Inline {
	kind: 'text' | 'bold' | 'code';
	text: string;
}

export type Block =
	| { kind: 'paragraph'; lines: Inline[][] }
	| { kind: 'list'; ordered: boolean; items: Inline[][] };

// Bold text cannot hold "**", so an attempt to match ends at the next one and a long text stays fast.
const CLOSED = /`([^`]+)`|\*\*(?!\s)((?:(?!\*\*).)+?)(?<!\s)\*\*/g;
// An answer may still be streaming, so a marker that is open at the end of the text counts as
// closed there and does not show.
const OPEN_AT_END = /`([^`]+)(?:`|$)|(?<!`)`$|\*\*(?!\s)((?:(?!\*\*).)*?)(?:(?<!\s)\*\*|\*?$)/g;

const HEADING = /^#{1,6}\s+(.*)$/;
const ITEM = /^\s*(?:[-*]|(\d+)\.)\s+(.*)$/;

function parseInline(line: string, marks: RegExp, plain: 'text' | 'bold' = 'text'): Inline[] {
	const pieces: Inline[] = [];
	const add = (kind: Inline['kind'], text: string | undefined) => {
		if (text) pieces.push({ kind, text });
	};
	let end = 0;
	for (const match of line.matchAll(marks)) {
		const [marked, code, bold] = match;
		add(plain, line.slice(end, match.index));
		add('code', code);
		// Code inside bold text is still code.
		if (bold) pieces.push(...parseInline(bold, CLOSED, 'bold'));
		end = match.index + marked.length;
	}
	add(plain, line.slice(end));
	return pieces;
}

export function parseMarkdown(source: string): Block[] {
	const lines = source.trimEnd().split('\n');
	const blocks: Block[] = [];
	// The lines of the paragraph that the next plain line joins.
	let paragraph: Inline[][] | null = null;

	for (const [index, raw] of lines.entries()) {
		const line = raw.trimEnd();
		if (!line) {
			paragraph = null;
			continue;
		}
		const marks = index === lines.length - 1 ? OPEN_AT_END : CLOSED;

		const heading = HEADING.exec(line);
		if (heading) {
			blocks.push({ kind: 'paragraph', lines: [parseInline(heading[1], marks, 'bold')] });
			paragraph = null;
			continue;
		}

		const item = ITEM.exec(line);
		if (item) {
			const [, number, content] = item;
			const ordered = number !== undefined;
			const previous = blocks.at(-1);
			const list = previous?.kind === 'list' && previous.ordered === ordered ? previous : null;
			// A block holds no start number, so a numbered list must start at 1 to show true numbers.
			if (list || !ordered || number === '1') {
				if (list) list.items.push(parseInline(content, marks));
				else blocks.push({ kind: 'list', ordered, items: [parseInline(content, marks)] });
				paragraph = null;
				continue;
			}
		}

		if (!paragraph) {
			paragraph = [];
			blocks.push({ kind: 'paragraph', lines: paragraph });
		}
		paragraph.push(parseInline(line, marks));
	}
	return blocks;
}
