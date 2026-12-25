<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import { fade } from 'svelte/transition';
	import {
		headline,
		NO_QUOTE,
		type RowState,
		type RowView,
		type RunView
	} from '$lib/match/run-view';

	type Props = {
		view: RunView;
		selectedId?: string | null;
		onselect?: (id: string) => void;
		// The text the agent reads, shown until the requirements arrive.
		posting?: string;
		// The visitor's own run is on the stage, so the invitation to paste one is gone.
		live?: boolean;
	};

	let { view, selectedId = null, onselect, posting, live = false }: Props = $props();

	const COLORS: Record<RowState, string> = {
		waiting: 'text-surface-400',
		holds: 'text-brand-primary',
		thin: 'text-brand-sky',
		breaks: 'text-orange-400',
		unchecked: 'text-surface-400'
	};
	const WORDS: Record<RowState, string> = {
		waiting: '',
		holds: 'holds',
		thin: 'thin',
		breaks: 'breaks',
		unchecked: 'not checked'
	};
	const ROW_HEIGHT = 60;
	const NODE_HEIGHT = 80;
	const NAVBAR_HEIGHT = 80;
	const POSTING_CHARS = 2400;

	// The page replaces a refused or failed run at once, so only `done` closes the stage.
	const open = $derived(view.status !== 'done');
	const counts = $derived(headline(view));
	const untested = $derived(view.rows.filter((row) => row.state === 'waiting').length);

	const announcement = $derived.by(() => {
		if (!open) return counts.map(({ text }) => text).join(' ');
		const total = view.rows.length;
		if (total === 0) return 'Reading the posting';
		return `${total} ${total === 1 ? 'requirement' : 'requirements'} found, testing each`;
	});

	// What the agent does right now, by requirement id.
	const activity = $derived.by(() => {
		const words: Record<string, 'checking' | 'retrying'> = {};
		for (const { requirementId, kind, endMs } of view.steps) {
			if (!requirementId || endMs !== null) continue;
			if (kind === 'retry') words[requirementId] = 'retrying';
			else if (kind === 'judge') words[requirementId] ??= 'checking';
		}
		return words;
	});

	function fadeFor(duration: number) {
		return { duration: prefersReducedMotion.current ? 0 : duration };
	}

	let heading = $state<HTMLElement>();

	// The headline tells how the run goes, so the focus and the view follow it.
	export function focusHeading() {
		if (!heading) return;
		heading.focus({ preventScroll: true });
		const { top } = heading.getBoundingClientRect();
		if (top >= NAVBAR_HEIGHT) return;
		window.scrollTo({
			top: window.scrollY + top - NAVBAR_HEIGHT - 16,
			behavior: prefersReducedMotion.current ? 'instant' : 'smooth'
		});
	}

	// The threads start and end at the measured boxes, because labels wrap differently per width.
	let rowHeights = $state<number[]>([]);
	let nodeHeights = $state<number[]>([]);
	let width = $state(0);

	function centre(heights: number[], index: number, fallback: number) {
		let top = 0;
		for (let i = 0; i < index; i++) top += heights[i] ?? fallback;
		return top + (heights[index] ?? fallback) / 2;
	}

	// A filament reaches out from each requirement the agent works on.
	const filaments = $derived(
		view.rows.flatMap((row, index) =>
			row.state === 'waiting' && activity[row.id]
				? [{ id: row.id, index, y: centre(rowHeights, index, ROW_HEIGHT) }]
				: []
		)
	);

	type Thread = { row: RowView; path: string; fray: string | null };

	const threads = $derived(
		view.rows.flatMap((row, index): Thread[] => {
			const y = centre(rowHeights, index, ROW_HEIGHT);
			const w = width;

			if (row.state === 'breaks') {
				const path = `M0 ${y} C ${w * 0.16} ${y} ${w * 0.28} ${y - 6} ${w * 0.4} ${y + 12}`;
				const fray = `M${w * 0.44} ${y + 18} C ${w * 0.52} ${y + 28} ${w * 0.6} ${y + 40} ${w * 0.7} ${y + 44}`;
				return [{ row, path, fray }];
			}
			if (!row.evidenceTitle) return [];

			// Threads that share a node fan out, so each one stays visible.
			const sharing = view.rows.filter((other) => other.evidenceTitle === row.evidenceTitle);
			const offset =
				(sharing.indexOf(row) - (sharing.length - 1) / 2) * Math.min(12, 60 / sharing.length);
			const node = view.evidenceTitles.indexOf(row.evidenceTitle);
			const end = centre(nodeHeights, node, NODE_HEIGHT) + offset;
			const path = `M0 ${y} C ${w / 2} ${y} ${w / 2} ${end} ${w} ${end}`;
			return [{ row, path, fray: null }];
		})
	);

	const selected = $derived(view.rows.find((row) => row.id === selectedId));
</script>

{#snippet content(row: RowView, index: number)}
	{@const tested = row.state === 'holds' || row.state === 'thin' || row.state === 'breaks'}
	{@const word = WORDS[row.state] || (activity[row.id] ?? '')}
	<span class="min-w-0 flex-1">
		{row.label}
		<!-- On wide screens the threads show this, so the text stays for screen readers only. Narrow
			screens reserve both lines from the start, so a verdict does not move the rows. -->
		<span class="mt-1 block h-5 truncate text-sm leading-5 text-surface-400 @min-[56rem]:sr-only">
			{tested ? (row.evidenceTitle ?? 'No evidence found') : ''}
		</span>
		<span
			class="mt-2 flex h-[3px] items-center gap-1.5 @min-[56rem]:hidden {COLORS[row.state]}"
			aria-hidden="true"
		>
			{#if tested}
				<span
					class="bar rounded-sm bg-current shadow-[0_0_10px_currentColor] {row.state === 'thin'
						? 'h-px'
						: 'h-[3px]'} {row.state === 'breaks' ? 'w-[38%]' : 'w-full'}"
				></span>
				{#if row.state === 'breaks'}
					<span class="fray w-[28%] border-t-2 border-dotted border-current opacity-70"></span>
				{/if}
			{:else if row.state === 'waiting' && activity[row.id]}
				<span class="relative h-full w-full overflow-hidden rounded-sm bg-white/[0.08]">
					<span
						class="shuttle absolute inset-y-0 left-0 w-[30%] rounded-sm bg-surface-200"
						style:--i={index}
					></span>
				</span>
			{/if}
		</span>
	</span>
	<!-- The slot has a fixed width, so a new word does not wrap the label again. -->
	<span class="w-[11ch] flex-none text-right font-mono text-[13px] {COLORS[row.state]}">
		{#key word}
			<span class="word">{word}</span>
		{/key}
	</span>
{/snippet}

<div class="@container">
	<p class="sr-only" role="status">{announcement}</p>

	<div class="mb-10">
		<!-- The homepage passes no `onselect` and has its own h1 above this stage. -->
		<svelte:element
			this={onselect ? 'h1' : 'h2'}
			bind:this={heading}
			tabindex="-1"
			class="min-h-[2.08em] rounded-sm text-[clamp(36px,5.4vw,76px)] leading-[1.04] font-extrabold tracking-[-0.03em] text-balance text-surface-50 tabular-nums focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-sky @min-[56rem]:min-h-[1.04em]"
		>
			{#if counts.length > 0}
				{#each counts as { verdict, text }, i (verdict)}
					{i > 0 ? ' ' : ''}<span class="whitespace-nowrap {COLORS[verdict]}">{text}</span>
				{/each}
			{:else if view.rows.length > 0}
				{untested} to test.
			{:else}
				Reading.
			{/if}
		</svelte:element>
		{#if !live}
			<p class="mt-[18px] max-w-[560px] text-[17px] leading-[1.55] text-pretty text-fg-secondary">
				Paste a job description. The agent looks for proof in Wen's work and shows where there is
				none.
			</p>
		{/if}
	</div>

	<!-- The posting and the graph share one cell, so the rows arrive where the text was. -->
	<div class="grid grid-cols-[minmax(0,1fr)] @min-[56rem]:min-h-[540px]">
		{#if posting && open && view.rows.length === 0}
			<div
				class="posting col-start-1 row-start-1 h-80 max-w-[68ch] overflow-hidden text-[15px] leading-[1.6] @min-[56rem]:h-[540px]"
				aria-hidden="true"
				out:fade={fadeFor(250)}
			>
				<p class="sweep max-h-full overflow-hidden break-words whitespace-pre-line">
					{posting.slice(0, POSTING_CHARS)}
				</p>
			</div>
		{/if}

		<div
			class="col-start-1 row-start-1 grid grid-cols-1 @min-[56rem]:grid-cols-[minmax(0,36fr)_minmax(0,36fr)_minmax(0,28fr)]"
		>
			<ul class="self-start" aria-label="Requirements">
				{#each view.rows as row, i (row.id)}
					{@const rowClass = `flex min-h-[60px] w-full items-center justify-between gap-4 rounded-lg px-3.5 py-2 text-left text-base leading-5 font-medium transition-colors duration-300 motion-reduce:transition-none ${row.state === 'waiting' ? 'text-surface-400' : 'text-surface-50'}`}
					<li class="enter" style:--i={i} bind:clientHeight={rowHeights[i]}>
						{#if onselect}
							<button
								type="button"
								class="{rowClass} cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-sky {row.id ===
								selectedId
									? 'bg-white/[0.06]'
									: 'hover:bg-white/[0.04]'}"
								aria-pressed={row.id === selectedId}
								onclick={() => onselect(row.id)}
							>
								{@render content(row, i)}
							</button>
							{#if row.id === selectedId}
								<!-- Narrow screens have the detail under its row, not below the stage. -->
								<div
									class="px-3.5 pt-3 pb-4 break-words transition-opacity duration-300 motion-reduce:transition-none @min-[56rem]:hidden starting:opacity-0"
								>
									{#if row.quote}
										<blockquote class="text-[17px] leading-normal {COLORS[row.state]}">
											{row.quote}
										</blockquote>
									{:else}
										<p class="text-[17px] leading-normal {COLORS[row.state]}">
											{NO_QUOTE[row.state]}
										</p>
									{/if}
									{#if row.reason}
										<p class="mt-2 text-[15px] leading-normal text-fg-secondary">{row.reason}</p>
									{/if}
								</div>
							{/if}
						{:else}
							<div class={rowClass}>
								{@render content(row, i)}
							</div>
						{/if}
					</li>
				{/each}
			</ul>

			<div class="relative hidden @min-[56rem]:block" bind:clientWidth={width} aria-hidden="true">
				<svg
					class="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
					fill="none"
				>
					{#each filaments as { id, index, y } (id)}
						{@const line = `M0 ${y} H ${width * 0.4}`}
						<g class="filament" style:--i={index} stroke-linecap="round" out:fade={fadeFor(250)}>
							<path class="stroke-surface-400" d={line} stroke-opacity="0.3" />
							<path
								class="light stroke-surface-50"
								d={line}
								pathLength="1"
								stroke-opacity="0.14"
								stroke-width="7"
							/>
							<path class="light stroke-surface-50" d={line} pathLength="1" stroke-width="1.5" />
						</g>
					{/each}
					{#each threads as { row, path, fray } (row.id)}
						{@const lit = row.id === selectedId}
						<g
							class="transition-opacity duration-300 motion-reduce:transition-none {COLORS[
								row.state
							]} {selected && !lit && row.state !== 'breaks' ? 'opacity-70' : ''}"
							stroke="currentColor"
							stroke-linecap="round"
						>
							<path
								class="draw"
								d={path}
								pathLength="1"
								stroke-opacity="0.16"
								stroke-width={lit ? 18 : 10}
							/>
							<path
								class="draw"
								d={path}
								pathLength="1"
								stroke-width={row.state === 'thin' ? 1.5 : 3}
							/>
							{#if fray}
								<path class="fray" d={fray} stroke-width="2" />
							{/if}
						</g>
					{/each}
				</svg>
			</div>

			<ul class="hidden self-start @min-[56rem]:block" aria-label="Evidence">
				{#each view.evidenceTitles as title, i (title)}
					<li
						class="node flex min-h-20 items-center px-3.5 text-[17px] font-semibold text-surface-50 transition-opacity duration-300 motion-reduce:transition-none {selected &&
						selected.evidenceTitle !== title
							? 'opacity-85'
							: ''}"
						bind:clientHeight={nodeHeights[i]}
					>
						{title}
					</li>
				{/each}
			</ul>
		</div>
	</div>
</div>

<style>
	.posting {
		mask-image: linear-gradient(to bottom, #000 70%, transparent);
	}

	/* One band of light over the text. It loops, so it cannot be read as progress. */
	.sweep {
		color: transparent;
		background:
			linear-gradient(transparent, var(--color-surface-50), transparent) no-repeat 0 -54% / 100% 35%,
			var(--color-surface-400);
		-webkit-background-clip: text;
		background-clip: text;
		animation: sweep 2.4s linear infinite;
	}

	/* The first rows wait until the posting has mostly faded. */
	.enter {
		animation: enter 0.4s cubic-bezier(0.16, 1, 0.3, 1) backwards;
		animation-delay: calc(0.2s + var(--i) * 45ms);
	}

	.word {
		display: inline-block;
		animation: appear 0.3s backwards;
	}

	.filament {
		animation: appear 0.4s backwards;
	}

	/* The negative delay puts each row at its own point of the same loop. */
	.light {
		stroke-dasharray: 0.3 1.1;
		animation: travel 1.6s linear infinite;
		animation-delay: calc(var(--i) * -0.23s);
	}

	.shuttle {
		animation: shuttle 1.6s linear infinite;
		animation-delay: calc(var(--i) * -0.23s);
	}

	.draw {
		stroke-dasharray: 1 1;
		animation: draw 0.9s cubic-bezier(0.16, 1, 0.3, 1) backwards;
	}

	.bar {
		transform-origin: left;
		animation: grow 0.9s cubic-bezier(0.16, 1, 0.3, 1) backwards;
	}

	.fray {
		stroke-dasharray: 3 13;
		animation: appear 0.3s 0.6s backwards;
	}

	path.fray {
		opacity: 0.8;
	}

	.node {
		animation: appear 0.4s 0.5s backwards;
	}

	@keyframes sweep {
		to {
			background-position:
				0 154%,
				0 0;
		}
	}

	@keyframes enter {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
	}

	@keyframes travel {
		from {
			stroke-dashoffset: 0.35;
		}
		to {
			stroke-dashoffset: -1.05;
		}
	}

	/* The percentages are of the light itself, which is 30% of its track. */
	@keyframes shuttle {
		from {
			transform: translateX(-100%);
		}
		to {
			transform: translateX(334%);
		}
	}

	@keyframes draw {
		from {
			stroke-dashoffset: 1;
		}
	}

	@keyframes grow {
		from {
			transform: scaleX(0);
		}
	}

	@keyframes appear {
		from {
			opacity: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.sweep,
		.enter,
		.word,
		.filament,
		.draw,
		.bar,
		.fray,
		.node {
			animation: none;
		}

		.sweep {
			color: var(--color-surface-400);
			background: none;
		}

		.light,
		.shuttle {
			display: none;
		}
	}

	/* Forced colours drop the background, which would leave the text transparent. */
	@media (forced-colors: active) {
		.sweep {
			color: CanvasText;
			background: none;
		}
	}
</style>
