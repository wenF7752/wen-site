<script lang="ts">
	import type { Mode, Phase, SearchView } from '$lib/map/sky-view';

	type Props = {
		view: SearchView;
		phase: Phase;
		mode: Mode;
		onmode?: (mode: Mode) => void; // absent on the homepage: the numbers are not buttons
	};

	let { view, phase, mode, onmode }: Props = $props();

	const SEARCHES: { id: Mode; name: string; tint: string }[] = [
		{ id: 'keyword', name: 'Keyword', tint: 'text-orange-400' },
		{ id: 'vector', name: 'Vector', tint: 'text-brand-sky' },
		{ id: 'merged', name: 'Merged', tint: 'text-surface-50' }
	];

	// A rank shows once the stage has reached its search.
	const reached = $derived({
		keyword: phase !== 'asked',
		vector: phase === 'vector' || phase === 'settled',
		merged: phase === 'settled'
	});

	// The sentence of a search reads the ranks, so it waits for all three. A sky without ranks has
	// nothing to wait for.
	const sentence = $derived(view.ranks && !reached.merged ? '' : view.sentence);
	const parts = $derived(sentence.split('/match checks'));

	const suffix = (n: number) =>
		n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
</script>

{#snippet number(id: Mode, name: string, rank: number | null)}
	<span class="block font-semibold">{name}</span>
	<b>
		{#if !reached[id]}–{:else if rank === null}None{:else}{rank}<sup>{suffix(rank)}</sup>{/if}
	</b>
{/snippet}

<div class="ranks" class:alone={!view.ranks}>
	{#if view.ranks}
		<div class="numbers" role="group" aria-label="Ranks of the selected passage">
			{#each SEARCHES as { id, name, tint } (id)}
				{#if onmode}
					<button
						type="button"
						class="rank {tint}"
						class:on={mode === id}
						aria-pressed={mode === id}
						onclick={() => onmode(id)}
					>
						{@render number(id, name, view.ranks[id])}
					</button>
				{:else}
					<div class="rank {tint}" class:on={mode === id}>
						{@render number(id, name, view.ranks[id])}
					</div>
				{/if}
			{/each}
		</div>
	{/if}
	<p class="say" aria-live="polite">
		{parts[0]}{#if parts.length > 1}<a href="/match" class="underline">/match</a>
			checks{parts[1]}{/if}
	</p>
</div>

<style>
	.ranks {
		display: flex;
		align-items: flex-end;
		gap: 8px 56px;
	}

	.numbers {
		display: flex;
		gap: 56px;
	}

	.rank {
		min-height: 44px;
		text-align: left;
		opacity: 0.62;
		transition: opacity 0.25s;
	}

	button.rank {
		cursor: pointer;
	}

	button.rank:hover,
	.rank.on {
		opacity: 1;
	}

	button.rank:focus-visible {
		outline: 2px solid var(--color-brand-sky);
		outline-offset: 3px;
	}

	.rank::after {
		content: '';
		display: block;
		height: 3px;
		margin-top: 10px;
		border-radius: 3px;
		background: currentColor;
		scale: 0 1;
		transform-origin: left;
		transition: scale 0.4s cubic-bezier(0.16, 1, 0.3, 1);
	}

	.rank.on::after {
		scale: 1 1;
	}

	b {
		display: block;
		min-width: 2.3em;
		color: var(--color-surface-50);
		font-size: clamp(44px, 6.6vw, 92px);
		font-weight: 800;
		line-height: 1;
		letter-spacing: -0.05em;
		font-variant-numeric: tabular-nums;
	}

	sup {
		position: relative;
		top: -1.15em;
		vertical-align: baseline;
		font-size: 0.36em;
		letter-spacing: -0.02em;
	}

	.say {
		flex: 1;
		min-width: 0;
		max-width: 22em;
		min-height: 2.8em;
		margin-bottom: 12px;
		color: var(--color-surface-50);
		font-size: 19px;
		line-height: 1.4;
		text-wrap: pretty;
	}

	.alone .say {
		max-width: 44em;
		min-height: 0;
	}

	/* Below this width the sentence has no room next to the numbers. */
	@media (max-width: 1023px) {
		.ranks {
			flex-direction: column;
			align-items: stretch;
		}

		.numbers {
			display: grid;
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: 12px;
		}

		.say {
			flex: none;
			order: -1;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.rank,
		.rank::after {
			transition: none;
		}
	}
</style>
