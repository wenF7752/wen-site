<script lang="ts">
	import { parseMarkdown, type Inline } from '$lib/chat/markdown';

	interface Props {
		text: string;
	}

	let { text }: Props = $props();

	const blocks = $derived(parseMarkdown(text));
</script>

{#snippet inline(pieces: Inline[])}
	{#each pieces as piece, i (i)}
		{#if piece.kind === 'bold'}
			<strong class="font-semibold text-surface-50">{piece.text}</strong>
		{:else if piece.kind === 'code'}
			<code class="rounded bg-white/10 px-1 text-[0.9em]">{piece.text}</code>
		{:else}
			{piece.text}
		{/if}
	{/each}
{/snippet}

<div class="space-y-3 wrap-break-word">
	{#each blocks as block, i (i)}
		{#if block.kind === 'paragraph'}
			<p>
				{#each block.lines as line, j (j)}
					{#if j > 0}<br />{/if}{@render inline(line)}
				{/each}
			</p>
		{:else}
			<svelte:element
				this={block.ordered ? 'ol' : 'ul'}
				class="space-y-1 pl-5 {block.ordered ? 'list-decimal' : 'list-disc'}"
			>
				{#each block.items as item, j (j)}
					<li>{@render inline(item)}</li>
				{/each}
			</svelte:element>
		{/if}
	{/each}
</div>
