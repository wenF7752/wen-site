// Turns a file or a pasted text into the passages that become stars. The browser and the recorder
// both run it, so it uses nothing that only one of them has.

import { DOCUMENT_MAX_PASSAGES, PASSAGE_MAX_CHARS } from '$lib/types/star-map';

export type ReadFailure = 'empty' | 'unreadable' | 'no-pdf-text' | 'format' | 'too-big';
export type ReadResult =
	| { ok: true; passages: string[]; total: number }
	| { ok: false; reason: ReadFailure };

const MERGE_CHARS = 620;
const FILE_MAX_BYTES = 20 * 1024 * 1024;
// The match is what a passage drops: a bullet sign goes, the number of a numbered item stays.
const BULLET = /^(?:[-*+]\s+|[•‣◦▪●]\s*|(?=\d{1,2}[.)]\s))/;

const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });
const words = new Intl.Segmenter(undefined, { granularity: 'word' });

interface Block {
	text: string;
	bullet: boolean;
}

// A block is a paragraph or a bullet. Its wrapped lines are joined, because a line end inside it
// is not a sentence end.
function readBlocks(text: string): Block[] {
	const blocks: Block[] = [];
	let open: Block | null = null;
	for (const line of text.split(/\r\n?|\n/).map((raw) => raw.trim())) {
		const mark = BULLET.exec(line);
		if (!line) open = null;
		else if (mark || !open) {
			open = { text: line.slice(mark?.[0].length ?? 0), bullet: mark !== null };
			blocks.push(open);
		} else open.text = open.text ? `${open.text} ${line}` : line;
	}
	return blocks.filter((block) => block.text);
}

function cutAtSpaces(text: string): string[] {
	const parts: string[] = [];
	let rest = text;
	while (rest.length > PASSAGE_MAX_CHARS) {
		let at = rest.lastIndexOf(' ', PASSAGE_MAX_CHARS);
		if (at <= 0) {
			at = PASSAGE_MAX_CHARS;
			// A cut between the two halves of a surrogate pair would break the character.
			if (rest.codePointAt(at - 1)! > 0xffff) at -= 1;
		}
		parts.push(rest.slice(0, at));
		rest = rest.slice(at);
	}
	return [...parts, rest];
}

// A paragraph merges with its neighbours up to MERGE_CHARS, and a longer one is cut at sentence
// ends. With `bulletsAlone` a bullet shares its passage with nothing.
function pack(blocks: Block[], bulletsAlone: boolean): string[] {
	const passages: string[] = [];
	let current = '';
	const close = () => {
		if (current.trim()) passages.push(current.trim());
		current = '';
	};
	for (const { text, bullet } of blocks) {
		const alone = bullet && bulletsAlone;
		if (alone) close();
		const pieces =
			text.length <= MERGE_CHARS
				? [text]
				: [...sentences.segment(text)].flatMap(({ segment }) => cutAtSpaces(segment));
		for (const piece of pieces) {
			if ((current + piece).trimEnd().length > MERGE_CHARS) close();
			current += piece;
		}
		current += '\n';
		if (alone) close();
	}
	close();
	return passages;
}

export function splitPassages(text: string): { passages: string[]; total: number } {
	const blocks = readBlocks(text);
	let passages = pack(blocks, true);
	// Merged bullets keep more of a long list below the limit.
	if (passages.length > DOCUMENT_MAX_PASSAGES) passages = pack(blocks, false);
	return { passages: passages.slice(0, DOCUMENT_MAX_PASSAGES), total: passages.length };
}

export function readText(text: string): ReadResult {
	const { passages, total } = splitPassages(text);
	return total ? { ok: true, passages, total } : { ok: false, reason: 'empty' };
}

// UTF-16 is known by its byte order mark, and anything else has to be UTF-8. The decoder is fatal,
// because broken characters would become stars and be sent for embedding.
async function decodeText(file: File): Promise<string> {
	const bytes = new Uint8Array(await file.arrayBuffer());
	const mark = (bytes[0] << 8) | bytes[1];
	const encoding = mark === 0xfffe ? 'utf-16le' : mark === 0xfeff ? 'utf-16be' : 'utf-8';
	return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

export async function readFile(file: File): Promise<ReadResult> {
	// The size is checked before the read, so that a huge file cannot freeze the tab.
	if (file.size > FILE_MAX_BYTES) return { ok: false, reason: 'too-big' };
	if (/\.(txt|md|markdown)$/i.test(file.name)) {
		// Rejects for a file that is gone from the disk and for bytes that do not decode.
		const text = await decodeText(file).catch(() => null);
		return text === null ? { ok: false, reason: 'unreadable' } : readText(text);
	}
	if (!/\.pdf$/i.test(file.name)) return { ok: false, reason: 'format' };
	try {
		// Imported here because the import itself throws in a browser that is too old for it.
		const { extractText } = await import('unpdf');
		const { text } = await extractText(new Uint8Array(await file.arrayBuffer()));
		const read = readText(text.join('\n\n'));
		return read.ok ? read : { ok: false, reason: 'no-pdf-text' };
	} catch {
		return { ok: false, reason: 'no-pdf-text' };
	}
}

// The first six words, for a star label. The segmenter also finds words in text without spaces.
export function passageTitle(text: string): string {
	const flat = text
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^#{1,6}\s+/, '');
	const sixth = [...words.segment(flat)].filter((part) => part.isWordLike)[5];
	return sixth ? flat.slice(0, sixth.index + sixth.segment.length) : flat;
}
