<script lang="ts">
	import { NO_QUOTE, timeline, type RowState, type RunView } from '$lib/match/run-view';

	type Props = { view: RunView; selectedId: string | null };

	let { view, selectedId }: Props = $props();

	const STATES: Record<RowState, { word: string; text: string; bar: string }> = {
		waiting: { word: 'waiting', text: 'text-fg-secondary', bar: 'bg-surface-400' },
		holds: { word: 'holds', text: 'text-brand-primary', bar: 'bg-brand-primary' },
		thin: { word: 'thin', text: 'text-brand-sky', bar: 'bg-brand-sky' },
		breaks: { word: 'breaks', text: 'text-orange-400', bar: 'bg-orange-400' },
		unchecked: { word: 'not checked', text: 'text-surface-400', bar: 'bg-surface-600' }
	};

	const selected = $derived(view.rows.find((row) => row.id === selectedId));
	const done = $derived(view.status === 'done');
	const lines = $derived(done ? timeline(view) : []);
	const totalMs = $derived(Math.max(view.elapsedMs, 1));

	function percent(ms: number): number {
		return (ms / totalMs) * 100;
	}

	function barLeft(startMs: number): string {
		return `min(${percent(startMs)}%, 100% - 2px)`;
	}

	function barWidth(startMs: number, endMs: number | null): string {
		return `${percent((endMs ?? view.elapsedMs) - startMs)}%`;
	}
</script>

<div class="@container">
	<!-- Narrow screens show the quote under its row, so a run that is not done has nothing here. -->
	<div
		class={[
			'grid grid-cols-1 gap-12 border-white/[0.08] @min-[56rem]:grid-cols-2',
			done && 'border-t pt-9',
			!done && selected && '@min-[56rem]:border-t @min-[56rem]:pt-9'
		]}
	>
		<div class="hidden min-w-0 break-words @min-[56rem]:block" aria-live="polite">
			{#if selected}
				<section>
					<h2 class="mb-3.5 text-[22px] leading-snug md:text-[22px]">{selected.label}</h2>
					{#if selected.quote}
						<blockquote class="mb-4 text-[19px] leading-normal {STATES[selected.state].text}">
							{selected.quote}
						</blockquote>
					{:else}
						<p class="mb-4 text-[19px] leading-normal {STATES[selected.state].text}">
							{NO_QUOTE[selected.state]}
						</p>
					{/if}
					{#if selected.reason}
						<p class="mb-1.5 text-[15px] leading-normal text-fg-secondary">{selected.reason}</p>
					{/if}
					{#if selected.searches.length > 0}
						<p class="font-mono text-[13px] leading-relaxed text-surface-400">
							Searched: {selected.searches.join(', ')}
						</p>
					{/if}
				</section>
			{/if}
		</div>

		{#if done}
			<section
				class="min-w-0 transition-[opacity,translate] duration-[400ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none starting:translate-y-2 starting:opacity-0"
			>
				<h2 class="mb-3.5 text-[22px] leading-snug md:text-[22px]">What the agent did</h2>
				<ol class="font-mono text-[13px]">
					{#each lines as line (line.id)}
						<li
							class="grid min-h-[26px] grid-cols-[minmax(0,172px)_minmax(0,1fr)_44px] items-center gap-3 text-surface-200 @min-[56rem]:grid-cols-[minmax(0,280px)_minmax(0,1fr)_44px]"
						>
							<span class="min-w-0">
								<span class="block truncate" title={line.label}>{line.label}</span>
								<span class="sr-only">
									{line.state === 'waiting' ? '' : `(${STATES[line.state].word})`}
									{line.retries.length > 0 ? 'searched again' : ''}
								</span>
							</span>
							<span class="relative h-2 overflow-hidden" aria-hidden="true">
								<span
									class="absolute top-0 h-2 min-w-0.5 rounded-sm {STATES[line.state].bar}"
									style:left={barLeft(line.startMs)}
									style:width={barWidth(line.startMs, line.endMs)}
								></span>
								{#each line.retries as retry (retry)}
									<span
										class="absolute top-0 h-2 min-w-0.5 rounded-sm bg-white/60"
										style:left={barLeft(retry.startMs)}
										style:width={barWidth(retry.startMs, retry.endMs)}
									></span>
								{/each}
							</span>
							<span class="text-right">
								{line.endMs === null ? '' : `${((line.endMs - line.startMs) / 1000).toFixed(1)}s`}
							</span>
						</li>
					{/each}
				</ol>
			</section>
		{/if}
	</div>
</div>
