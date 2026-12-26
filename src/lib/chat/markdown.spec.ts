import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import MessageText from '../components/chat/MessageText.svelte';
import { parseMarkdown, type Inline } from './markdown';

const text = (value: string): Inline => ({ kind: 'text', text: value });
const bold = (value: string): Inline => ({ kind: 'bold', text: value });
const code = (value: string): Inline => ({ kind: 'code', text: value });
const paragraph = (...lines: Inline[][]) => ({ kind: 'paragraph', lines });
const list = (...items: Inline[][]) => ({ kind: 'list', ordered: false, items });
const numbered = (...items: Inline[][]) => ({ kind: 'list', ordered: true, items });

// The server renderer adds comment markers around blocks, which a reader never sees.
const draw = (source: string) =>
	render(MessageText, { props: { text: source } }).body.replace(/<!--.*?-->/g, '');

describe('parseMarkdown', () => {
	it('turns bold words and inline code into pieces without markers', () => {
		expect(parseMarkdown('Wen uses **SvelteKit** with `pgvector` daily.')).toEqual([
			paragraph([
				text('Wen uses '),
				bold('SvelteKit'),
				text(' with '),
				code('pgvector'),
				text(' daily.')
			])
		]);
	});

	it('keeps a line break inside a paragraph and splits paragraphs at a blank line', () => {
		expect(parseMarkdown('one\ntwo\n\nthree')).toEqual([
			paragraph([text('one')], [text('two')]),
			paragraph([text('three')])
		]);
	});

	it.each(['-', '*'])('reads lines that start with "%s" as a list', (marker) => {
		expect(parseMarkdown(`Skills:\n${marker} **RAG**\n${marker} agents`)).toEqual([
			paragraph([text('Skills:')]),
			list([bold('RAG')], [text('agents')])
		]);
	});

	it('reads numbered lines as one list, also with blank lines between them', () => {
		expect(parseMarkdown('1. one\n2. two\n\n3. three\nafter')).toEqual([
			numbered([text('one')], [text('two')], [text('three')]),
			paragraph([text('after')])
		]);
	});

	it('leaves a number that starts no list as typed', () => {
		expect(parseMarkdown('2024. A good year.')).toEqual([paragraph([text('2024. A good year.')])]);
	});

	it('makes a heading a bold paragraph of its own', () => {
		expect(parseMarkdown('## Work at `GCE`\ndetails')).toEqual([
			paragraph([bold('Work at '), code('GCE')]),
			paragraph([text('details')])
		]);
	});

	it('draws code inside bold as code', () => {
		expect(parseMarkdown('**the `send` tool**')).toEqual([
			paragraph([bold('the '), code('send'), bold(' tool')])
		]);
	});

	it.each([
		['**half', [bold('half')]],
		['**half*', [bold('half')]],
		['**half\n', [bold('half')]],
		['say `half', [text('say '), code('half')]],
		['say **', [text('say ')]],
		['say `', [text('say ')]]
	])('counts the open marker of %j as closed', (source, pieces) => {
		expect(parseMarkdown(source)).toEqual([paragraph(pieces)]);
	});

	it.each([
		'a * b',
		'2 * 3 * 4',
		'2 ** 3 ** 4',
		'note*',
		'```',
		'<b>x</b>',
		'[a](https://example.com)'
	])('leaves %j as typed', (source) => {
		expect(parseMarkdown(source)).toEqual([paragraph([text(source)])]);
	});

	it('leaves a marker that is open before the last line as typed', () => {
		expect(parseMarkdown('**open\nnext')).toEqual([paragraph([text('**open')], [text('next')])]);
	});

	it.each(['word **bold** `code` ', '**a ', '`', '*', '- item\n', ' '])(
		'reads 20,000 characters of %j in less than 50 ms',
		(unit) => {
			const source = unit.repeat(Math.ceil(20_000 / unit.length));
			const start = performance.now();
			parseMarkdown(source);
			expect(performance.now() - start).toBeLessThan(50);
		}
	);
});

describe('MessageText', () => {
	it('draws markup and script links from the model as text', () => {
		const html = draw('<img src=x onerror=alert(1)>\n\n- [a](javascript:alert(1))');

		expect(html).not.toMatch(/<(img|a)[\s>]/);
		expect(html).toContain('&lt;img src=x onerror=alert(1)>');
		expect(html).toContain('[a](javascript:alert(1))');
	});

	it('draws paragraphs, lists, bold and code without adding spaces', () => {
		const html = draw('A **b**, `c`.\nd\n\n- e\n\n1. f').replace(/ class="[^"]*"/g, '');

		expect(html).toContain('<p>A <strong>b</strong>, <code>c</code>.<br/>d</p>');
		expect(html).toMatch(/<ul>\s*<li>e<\/li>\s*<\/ul>/);
		expect(html).toMatch(/<ol>\s*<li>f<\/li>\s*<\/ol>/);
	});
});
