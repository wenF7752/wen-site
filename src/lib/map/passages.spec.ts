import { afterEach, describe, expect, it, vi } from 'vitest';
import { passageTitle, readFile, readText, splitPassages } from './passages';
import demo from '../../../evals/demo-jd.json';

// A paragraph of exactly `length` characters that is one sentence.
const paragraph = (length: number) => `${'a'.repeat(length - 1)}.`;
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

// A one-page PDF with a correct cross-reference table. An empty `text` gives a page without text.
function pdf(text: string): File {
	const stream = text && `BT /F1 12 Tf 10 100 Td (${text}) Tj ET`;
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
	];
	let body = '%PDF-1.4\n';
	const offsets = objects.map((object, i) => {
		const offset = body.length;
		body += `${i + 1} 0 obj\n${object}\nendobj\n`;
		return `${String(offset).padStart(10, '0')} 00000 n \n`;
	});
	const xref = body.length;
	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}`;
	body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
	return new File([body], 'cv.pdf');
}

describe('splitPassages', () => {
	it('merges paragraphs up to 620 characters', () => {
		const fits = splitPassages(`${paragraph(300)}\n\n${paragraph(319)}`);
		expect(fits.passages).toEqual([`${paragraph(300)}\n${paragraph(319)}`]);
		expect(splitPassages(`${paragraph(300)}\r\n\r\n${paragraph(320)}`).total).toBe(2);
	});

	it('cuts a long paragraph at sentence ends, not at line ends', () => {
		const sentences = Array.from({ length: 60 }, (_, i) => `Sentence ${i} has a few more words.`);
		const wrapped = sentences.join(' ').replace(/ few /g, ' few\n');
		const { passages } = splitPassages(wrapped);
		expect(passages.length).toBeGreaterThan(1);
		for (const passage of passages) {
			expect(passage.length).toBeLessThanOrEqual(620);
			expect(passage).toMatch(/^Sentence .*\.$/);
		}
		expect(flat(passages.join(' '))).toBe(sentences.join(' '));
	});

	it('cuts text without sentence ends below 1200 characters and loses none of it', () => {
		const prose = 'word '.repeat(700).trim();
		const spaced = splitPassages(prose).passages;
		expect(spaced.every((passage) => passage.length <= 1200)).toBe(true);
		expect(spaced.join(' ')).toBe(prose);

		const blob = 'x'.repeat(3000);
		const unbroken = splitPassages(blob).passages;
		expect(unbroken.every((passage) => passage.length <= 1200)).toBe(true);
		expect(unbroken.join('')).toBe(blob);
	});

	it('does not cut a surrogate pair in two', () => {
		const blob = `x${'😀'.repeat(1500)}`;
		const { passages } = splitPassages(blob);
		expect(passages.every((passage) => passage.length <= 1200)).toBe(true);
		expect(passages.filter((passage) => /\p{Surrogate}/u.test(passage))).toEqual([]);
		expect(passages.join('')).toBe(blob);
	});

	it('gives each bullet its own passage, with its wrapped lines', () => {
		const text =
			'Intro:\n- one that\n  wraps\n* two\nstill two\n1. three\n•four\n\nAfter the list.';
		expect(splitPassages(text).passages).toEqual([
			'Intro:',
			'one that wraps',
			'two still two',
			'1. three',
			'four',
			'After the list.'
		]);
	});

	it('merges bullets when single bullets give more than 120 passages', () => {
		const bullets = Array.from({ length: 130 }, (_, i) => `bullet ${i}`);
		const { passages, total } = splitPassages(bullets.map((bullet) => `- ${bullet}`).join('\n'));
		expect(total).toBe(passages.length);
		expect(total).toBeLessThan(10);
		expect(passages.join('\n').split('\n')).toEqual(bullets);
	});

	it('keeps the first 120 passages and counts all of them', () => {
		const text = Array.from({ length: 130 }, (_, i) => `${i} ${paragraph(400)}`).join('\n\n');
		const { passages, total } = splitPassages(text);
		expect(total).toBe(130);
		expect(passages).toHaveLength(120);
		expect(passages[119].startsWith('119 ')).toBe(true);
	});

	it('gives 10 passages for the sample posting', () => {
		expect(splitPassages(demo.jd).total).toBe(10);
	});
});

describe('readText and readFile', () => {
	afterEach(() => {
		vi.doUnmock('unpdf');
		vi.resetModules();
	});

	it('reads pasted text, TXT and Markdown', async () => {
		const read = { ok: true, passages: ['Hello there.'], total: 1 };
		expect(readText('Hello there.')).toEqual(read);
		expect(await readFile(new File(['Hello there.'], 'a.txt'))).toEqual(read);
		expect(await readFile(new File(['Hello there.'], 'A.MD'))).toEqual(read);
	});

	it.each<[string, number[]]>([
		['UTF-8 with a byte order mark', [...Buffer.from('\uFEFFRésumé', 'utf8')]],
		['UTF-16 little endian', [...Buffer.from('\uFEFFRésumé', 'utf16le')]],
		['UTF-16 big endian', [...Buffer.from('\uFEFFRésumé', 'utf16le').swap16()]]
	])('decodes %s', async (_, bytes) => {
		expect(await readFile(new File([new Uint8Array(bytes)], 'a.txt'))).toEqual({
			ok: true,
			passages: ['Résumé'],
			total: 1
		});
	});

	it('says that a text file cannot be read', async () => {
		const failed = { ok: false, reason: 'unreadable' };
		const latin1 = new File([new Uint8Array(Buffer.from('Résumé', 'latin1'))], 'a.txt');
		expect(await readFile(latin1)).toEqual(failed);
		const halfUnit = new File([new Uint8Array([0xff, 0xfe, 0x52])], 'a.md');
		expect(await readFile(halfUnit)).toEqual(failed);
		const gone = new File(['Some text.'], 'a.txt');
		gone.arrayBuffer = () => Promise.reject(new DOMException('gone', 'NotReadableError'));
		expect(await readFile(gone)).toEqual(failed);
	});

	it('gives the text of a PDF', async () => {
		expect(await readFile(pdf('Hello from a PDF.'))).toEqual({
			ok: true,
			passages: ['Hello from a PDF.'],
			total: 1
		});
	});

	it('says that a PDF has no text to read', async () => {
		const failed = { ok: false, reason: 'no-pdf-text' };
		expect(await readFile(pdf(''))).toEqual(failed);
		expect(await readFile(new File(['not a PDF'], 'broken.pdf'))).toEqual(failed);
	});

	it('gives a code when the PDF library cannot be imported', async () => {
		vi.resetModules();
		vi.doMock('unpdf', () => {
			throw new ReferenceError('Iterator is not defined');
		});
		const fresh = await import('./passages');
		expect(await fresh.readFile(pdf('Hello.'))).toEqual({ ok: false, reason: 'no-pdf-text' });
	});

	it('gives a code for an empty file and another format', async () => {
		expect(readText(' \n\n ')).toEqual({ ok: false, reason: 'empty' });
		expect(await readFile(new File([], 'a.txt'))).toEqual({ ok: false, reason: 'empty' });
		expect(await readFile(new File(['text'], 'a.docx'))).toEqual({ ok: false, reason: 'format' });
	});

	it('refuses a file above 20 MB before reading it', async () => {
		const file = new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'huge.txt');
		const read = vi.spyOn(file, 'arrayBuffer');
		expect(await readFile(file)).toEqual({ ok: false, reason: 'too-big' });
		expect(read).not.toHaveBeenCalled();
	});
});

describe('passageTitle', () => {
	it('takes the first six words', () => {
		expect(passageTitle('You have shipped a retrieval-augmented\ngeneration application.')).toBe(
			'You have shipped a retrieval-augmented'
		);
		expect(passageTitle('Three words only.')).toBe('Three words only.');
	});

	it('leaves the marks of a Markdown heading out', () => {
		expect(passageTitle('## Work history\nThree years.')).toBe('Work history Three years.');
		expect(passageTitle('#1 in the team')).toBe('#1 in the team');
	});

	it('cuts text without spaces too', () => {
		const text = '我们正在寻找一位能够独立完成检索系统开发的工程师。'.repeat(3);
		const title = passageTitle(text);
		expect(text.startsWith(title)).toBe(true);
		expect(title.length).toBeLessThan(20);
	});
});
