<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import { stageView, type Ball, type StageView, type VersionId } from '$lib/eval/gate-view';
	import type { EvalGateSummary } from '$lib/types/eval-gate';

	type Props = {
		summary: EvalGateSummary;
		version?: VersionId;
		selectedId?: string | null;
		// Absent on the homepage: the balls are not buttons and there is no version switch.
		onselect?: (id: string) => void;
	};

	let { summary, version = $bindable('candidate'), selectedId = null, onselect }: Props = $props();

	const VERSIONS = [
		{ id: 'live', name: 'Live now' },
		{ id: 'candidate', name: 'Candidate' }
	] as const;
	// Below this width the stage takes the phone grid of 7 columns.
	const WIDE_PX = 720;
	// Where in its fall a ball reaches the gate.
	const IMPACT: Record<Ball['fate'], number> = { pass: 0.5, stuck: 0.45, bounce: 0.36 };
	const FALL = 'cubic-bezier(0.5, 0, 0.9, 0.6)';
	const RISE = 'cubic-bezier(0.1, 0.6, 0.4, 1)';

	let width = $state(0);
	const columns = $derived(width && width < WIDE_PX ? 7 : 17);
	const view = $derived(stageView(summary, version, columns));
	// The pitch and ball diameter that `stageView` lays out by.
	const grid = $derived(columns > 7 ? { pitch: 62, size: 42 } : { pitch: 46, size: 34 });

	let inView = $state(false);
	// The view whose fall has ended. Another version or grid is a new view, which falls again.
	let landed = $state.raw<StageView>();
	const dropped = $derived(inView || prefersReducedMotion.current);
	const done = $derived(prefersReducedMotion.current || landed === view);
	const passed = $derived(view.rules.every(({ held }) => held));
	const toneClass = $derived(passed ? 'text-brand-primary' : 'text-orange-400');

	$effect(() => {
		if (!inView || prefersReducedMotion.current) return;
		const falling = view;
		const timer = setTimeout(() => (landed = falling), falling.totalMs);
		return () => clearTimeout(timer);
	});

	// The first fall waits until the visitor can see the gate.
	function startInView(gate: HTMLElement) {
		const observer = new IntersectionObserver(([entry]) => {
			if (!entry.isIntersecting) return;
			observer.disconnect();
			inView = true;
		});
		observer.observe(gate);
		return () => observer.disconnect();
	}

	const impactMs = ({ delayMs, fallMs, fate }: Ball) => delayMs + fallMs * IMPACT[fate];
	const columnX = (column: number) => `${((column + 0.5) / columns) * 100}%`;

	function path({ fate, fromY, hitY, toY }: Ball): Keyframe[] {
		const at = (y: number, offset?: number, easing?: string) => ({
			transform: `translateY(${y}px)`,
			offset,
			easing
		});
		if (fate === 'pass') {
			return [at(fromY, 0, FALL), at(hitY, IMPACT.pass, 'cubic-bezier(0.2, 0.6, 0.3, 1)'), at(toY)];
		}
		if (fate === 'bounce') {
			return [
				at(fromY, 0, FALL),
				at(hitY, IMPACT.bounce, RISE),
				at(hitY - grid.pitch * 1.5, 0.58, FALL),
				at(toY, 0.78, RISE),
				at(toY - grid.pitch * 0.35, 0.88, FALL),
				at(toY)
			];
		}
		// A stuck ball presses into the gate, then settles.
		return [
			at(fromY, 0, FALL),
			at(view.gateY + 9, IMPACT.stuck),
			at(toY - 7, 0.6),
			at(toY + 5, 0.74),
			at(toY - 2, 0.87),
			at(toY)
		];
	}

	function fall(ball: Ball) {
		return (node: HTMLElement) => {
			if (!inView || prefersReducedMotion.current) return;
			const move = node.animate(path(ball), {
				duration: ball.fallMs,
				delay: ball.delayMs,
				fill: 'backwards'
			});
			// The ball takes its colours when it reaches the gate.
			const wait = node.querySelector('.paint')!.animate({ opacity: [0, 0] }, impactMs(ball));
			return () => {
				move.cancel();
				wait.cancel();
			};
		};
	}

	function ping(ball: Ball) {
		return (node: HTMLElement) => {
			if (!inView || prefersReducedMotion.current) return;
			const glow = node.animate(
				[
					{ opacity: 0, scale: 0.4 },
					{ opacity: 0.9, scale: 1, offset: 0.15 },
					{ opacity: 0, scale: 2 }
				],
				{ duration: 650, delay: impactMs(ball) }
			);
			return () => glow.cancel();
		};
	}

	let stage = $state<HTMLElement>();
	// One ball is in the tab order, and the arrow keys reach the others.
	let focusedId = $state<string | null>(null);
	const tabId = $derived(focusedId ?? selectedId ?? view.balls[0]?.id);

	function move(event: KeyboardEvent, index: number) {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const steps: Record<string, number> = {
			ArrowRight: 1,
			ArrowLeft: -1,
			ArrowDown: columns,
			ArrowUp: -columns
		};
		const step = steps[event.key];
		if (!step) return;
		event.preventDefault();
		stage?.querySelectorAll('button')[index + step]?.focus();
	}

	function choose(id: VersionId) {
		version = id;
		inView = true;
	}
</script>

{#snippet dot(ball: Ball)}
	<span class="dot relative block h-full w-full rounded-full bg-fg-secondary">
		<span
			class="paint absolute inset-0 rounded-full"
			style:--share="{ball.rightShare * 100}%"
			style:opacity={dropped ? 1 : 0}
		></span>
	</span>
{/snippet}

<div class="@container">
	<div class="flex flex-wrap items-end justify-between gap-7">
		<div class="min-w-0">
			<p class="mb-2.5 text-[19px] text-balance text-surface-50">
				Can a model at 1/{summary.priceRatio} the price replace the one behind /match?
			</p>
			<div aria-live="polite">
				<!-- The homepage passes no `onselect` and has its own h1 above this stage. -->
				<svelte:element
					this={onselect ? 'h1' : 'h2'}
					class="min-h-[1.04em] text-[clamp(48px,8vw,112px)] leading-[1.04] font-extrabold tracking-[-0.04em] transition-colors duration-400 motion-reduce:transition-none {done
						? toneClass
						: 'text-surface-50'}"
				>
					{done ? view.headline : 'Testing.'}
				</svelte:element>
				<p class="mt-3.5 min-h-[3.1em] max-w-[34em] text-[17px] text-pretty text-fg-secondary">
					{done ? view.reason : ''}
				</p>
			</div>
		</div>

		{#if onselect}
			<div
				class="relative grid w-full grid-cols-2 rounded-[14px] bg-white/5 p-1 @min-[45rem]:w-auto"
				role="group"
				aria-label="Version"
			>
				<span
					class="absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-[10px] bg-white/10 transition-[translate] duration-350 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none {version ===
					'candidate'
						? 'translate-x-full'
						: ''}"
					aria-hidden="true"
				></span>
				{#each VERSIONS as { id, name } (id)}
					<button
						type="button"
						class="relative min-h-14 cursor-pointer rounded-[10px] px-3 py-1.5 text-left leading-[1.3] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-sky @min-[45rem]:px-5 forced-colors:aria-pressed:underline {version ===
						id
							? 'text-surface-50'
							: 'text-surface-400'}"
						aria-pressed={version === id}
						onclick={() => choose(id)}
					>
						{name}
						<span class="block font-mono text-[13px] font-normal">
							{summary.versions[id].model}{#if id === 'candidate'}<span
									class="hidden @min-[45rem]:inline">, 1/{summary.priceRatio} price</span
								>{/if}
						</span>
					</button>
				{/each}
			</div>
		{/if}
	</div>

	<!-- The gate and its light reach into the 24px side padding of the page, and stop there. -->
	<div class="-mx-6 mt-9 mb-7 overflow-x-clip px-6">
		<div
			bind:this={stage}
			bind:clientWidth={width}
			class="relative"
			style:height="{view.height}px"
			style:--d="{grid.size}px"
			style:--p="{grid.pitch}px"
			role="group"
			aria-label="{summary.questions.length} test questions"
		>
			<div
				class="gate pointer-events-none absolute -inset-x-6 h-0.5"
				class:open={done && passed}
				class:shut={done && !passed}
				style:top="{view.gateY - 1}px"
				aria-hidden="true"
				{@attach startInView}
			>
				<i class="left-0"></i><i class="right-0"></i>
			</div>

			<!-- The balls and marks wait for the measured width, which picks the grid. -->
			{#if width}
				{#each view.balls as ball, i (ball.id)}
					<span
						class="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-surface-700"
						style:left={columnX(ball.column)}
						style:top="{view.gateY + 25 + (Math.floor(i / columns) + 0.5) * grid.pitch}px"
						aria-hidden="true"
					></span>
				{/each}

				{#each view.balls as ball, i (ball.id)}
					{#if onselect}
						<button
							type="button"
							class="ball cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-brand-sky"
							style:z-index={ball.fate === 'stuck' ? 2 : null}
							style:left={columnX(ball.column)}
							style:transform="translateY({dropped ? ball.toY : ball.fromY}px)"
							aria-label={ball.label}
							aria-pressed={ball.id === selectedId}
							tabindex={ball.id === tabId ? 0 : -1}
							onclick={() => onselect(ball.id)}
							onfocus={() => (focusedId = ball.id)}
							onkeydown={(event) => move(event, i)}
							{@attach fall(ball)}
						>
							{@render dot(ball)}
						</button>
					{:else}
						<span
							class="ball"
							style:z-index={ball.fate === 'stuck' ? 2 : null}
							style:left={columnX(ball.column)}
							style:transform="translateY({dropped ? ball.toY : ball.fromY}px)"
							role="img"
							aria-label={ball.label}
							{@attach fall(ball)}
						>
							{@render dot(ball)}
						</span>
					{/if}
				{/each}

				{#each view.balls as ball (ball.id)}
					<span
						class="ping pointer-events-none absolute h-5 w-(--p) -translate-x-1/2 -translate-y-1/2 rounded-full opacity-0 {ball.fate ===
						'pass'
							? 'text-brand-primary'
							: 'text-orange-400'}"
						style:left={columnX(ball.column)}
						style:top="{view.gateY}px"
						aria-hidden="true"
						{@attach ping(ball)}
					></span>
				{/each}
			{/if}
		</div>
	</div>

	{#if onselect}
		<ul class="grid gap-4 @min-[45rem]:grid-cols-3 @min-[45rem]:gap-7">
			{#each view.rules as { id, text, value, held } (id)}
				<li class="leading-[1.35] font-medium text-surface-50">
					{text}
					<span
						class="mt-1 block text-[15px] {done
							? held
								? 'text-brand-primary'
								: 'text-orange-400'
							: 'text-surface-400'}"
					>
						{done ? value : 'Testing'}
					</span>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.ball {
		position: absolute;
		top: 0;
		width: var(--d);
		height: var(--d);
		margin: calc(var(--d) / -2) 0 0 calc(var(--d) / -2);
		border-radius: 50%;
	}

	/* The colours carry the result, so forced colours must not replace them. */
	.dot,
	.gate i {
		forced-color-adjust: none;
	}

	.dot {
		transition:
			box-shadow 0.25s,
			scale 0.25s;
	}

	button.ball:hover .dot {
		scale: 1.1;
	}

	.ball[aria-pressed='true'] .dot {
		box-shadow:
			0 0 0 4px var(--color-surface-950),
			0 0 0 6px var(--color-surface-50);
	}

	/* The share of right runs is emerald and the rest is orange. */
	.paint {
		background:
			radial-gradient(circle at 35% 28%, #ffffff73, transparent 46%),
			conic-gradient(var(--color-brand-primary) 0 var(--share), var(--color-orange-400) 0);
	}

	.ping {
		background: radial-gradient(closest-side, currentColor, transparent);
	}

	.gate i {
		position: absolute;
		top: 0;
		width: 50%;
		height: 100%;
		background: var(--color-fg-secondary);
		box-shadow: 0 0 18px #b6c0d480;
		transition:
			width 0.9s cubic-bezier(0.16, 1, 0.3, 1),
			height 0.4s,
			background 0.4s,
			box-shadow 0.4s;
	}

	.gate.open i {
		width: 4%;
		background: var(--color-brand-primary);
		box-shadow: 0 0 24px var(--color-brand-primary);
	}

	.gate.shut i {
		height: 5px;
		background: var(--color-orange-400);
		box-shadow: 0 0 34px var(--color-orange-400);
	}

	@media (prefers-reduced-motion: reduce) {
		.dot,
		.gate i {
			transition: none;
		}
	}
</style>
