<script lang="ts">
	import type { EvidenceTier } from '$lib/data/portfolio-content';
	import type { SearchView } from '$lib/map/sky-view';

	type Props = { view: SearchView; selectedId: string | null; onselect: (id: string) => void };

	let { view, selectedId, onselect }: Props = $props();

	const TIERS: Record<EvidenceTier, string> = {
		work: 'From work',
		small: 'From a personal project',
		listed: 'Listed, no project behind it here'
	};
	// A document passage has no title of its own, so a short one is its own heading.
	const SHORT_CHARS = 150;

	// The id ends in the index of the star. Without a selection the first passage shows.
	const number = $derived(Number(selectedId?.split('-')[1] ?? 0) + 1);
</script>

<div class="read">
	<ol aria-label={view.listName}>
		{#each view.list as entry (entry.id)}
			<li>
				<button
					type="button"
					class:plain={entry.badge === null}
					aria-pressed={entry.id === selectedId}
					onclick={() => onselect(entry.id)}
				>
					<i>{entry.badge}</i>
					<span>{entry.title}</span>
					{#if entry.vector !== null}
						<small>
							<span class="sr-only">keyword rank</span>
							<span class="text-orange-400">{entry.keyword ?? 'none'}</span>
							+
							<span class="sr-only">vector rank</span>
							<span class="text-brand-sky">{entry.vector}</span>
						</small>
					{/if}
				</button>
			</li>
		{/each}
	</ol>

	{#if view.passage}
		{@const { title, tier, text } = view.passage}
		<div>
			{#if tier}
				<h2>{title}</h2>
				<p class="tier">{TIERS[tier]}</p>
				<blockquote>{text}</blockquote>
			{:else if text.length < SHORT_CHARS}
				<h2>{text}</h2>
			{:else}
				<h2 class="mb-4">Passage {number}</h2>
				<blockquote>{text}</blockquote>
			{/if}

			{#if view.closest}
				<div class="mt-8 border-t border-white/10 pt-7">
					<h3>Closest: {view.closest.title}</h3>
					{#if view.closest.tier}
						<p class="tier">{TIERS[view.closest.tier]}</p>
					{/if}
					<blockquote>{view.closest.text}</blockquote>
				</div>
			{/if}
		</div>
	{/if}
</div>

<style>
	.read {
		display: grid;
		grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
		align-items: start;
		gap: 56px;
		margin-top: 56px;
		overflow-wrap: anywhere;
	}

	button {
		display: grid;
		grid-template-columns: 30px 1fr auto;
		align-items: center;
		gap: 14px;
		width: 100%;
		min-height: 56px;
		border-bottom: 1px solid #ffffff14;
		font-weight: 500;
		text-align: left;
		cursor: pointer;
	}

	button:hover,
	button[aria-pressed='true'] {
		color: var(--color-surface-50);
	}

	button:focus-visible {
		outline: 2px solid var(--color-brand-sky);
		outline-offset: 3px;
	}

	i {
		width: 30px;
		height: 30px;
		border-radius: 50%;
		background: #ffffff14;
		color: var(--color-surface-50);
		font: 600 15px/30px var(--font-mono);
		text-align: center;
	}

	button[aria-pressed='true'] i {
		background: var(--color-surface-50);
		color: var(--color-surface-950);
	}

	/* The closest passages of a document have no number, only the colour of their stars. */
	button.plain {
		grid-template-columns: 12px 1fr;
	}

	button.plain i {
		width: 12px;
		height: 12px;
		background: #34d399;
	}

	small {
		font: 400 14px var(--font-mono);
	}

	h2 {
		font-size: clamp(26px, 3.2vw, 40px);
		line-height: 1.12;
		letter-spacing: -0.02em;
	}

	h3 {
		font-size: 22px;
		line-height: 1.2;
	}

	.tier {
		margin: 6px 0 16px;
		font-size: 15px;
	}

	blockquote {
		color: var(--color-fg-secondary);
		font-size: 18px;
		line-height: 1.6;
		white-space: pre-line;
		text-wrap: pretty;
	}

	@media (max-width: 767px) {
		.read {
			grid-template-columns: minmax(0, 1fr);
			gap: 40px;
			margin-top: 40px;
		}
	}
</style>
