<script lang="ts">
	import { untrack } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import {
		labelSpot,
		nextStar,
		skyView,
		type Phase,
		type Ray,
		type Scene,
		type StarView
	} from '$lib/map/sky-view';

	type Props = {
		scene: Scene;
		phase?: Phase;
		// Absent on the homepage: the stars are not buttons, and the play waits until the sky is seen.
		onselect?: (id: string) => void;
	};

	let { scene, phase = $bindable('asked'), onselect }: Props = $props();

	// When keyword rays, vector rays and numbers follow the comet, in ms.
	const KEYWORD_AT = 620;
	const VECTOR_AT = 1240;
	const SEARCH_MS = 2240;
	const JOIN_MS = 2650;
	const DRAW: Keyframe[] = [{ strokeDasharray: '0 1' }, { strokeDasharray: '1 0' }];

	const uid = $props.id();
	let box = $state<HTMLElement>();
	let width = $state(0);
	let height = $state(0);
	let labelWidth = $state(0);
	let inView = $state(false);

	const view = $derived(width ? skyView(scene, width, height) : null);
	const keywordOn = $derived(phase !== 'asked');
	const vectorOn = $derived(phase === 'vector' || phase === 'settled');
	const settled = $derived(phase === 'settled');
	const tabId = $derived((view?.stars.find((star) => star.selected) ?? view?.stars[0])?.id);
	const named = $derived(settled ? view?.stars.find((star) => star.selected) : undefined);
	const spot = $derived(named && labelSpot(view!.stars, named.id, labelWidth, width));
	const rankByRay = $derived(
		new Map(view?.rays.map((ray) => [`${ray.search}-${ray.id}`, ray.rank]))
	);

	// What is on the sky. A pick or a mode switch changes none of these, so it starts no new play.
	const sky = $derived(scene.sky);
	const search = $derived(scene.search);
	const beside = $derived(scene.beside);
	const picture = $derived({ sky, search, beside });

	type Play = { of: typeof picture; kind: 'search' | 'join' | 'read'; steps: [number, Phase][] };
	let playing = $state.raw<Play | null>(null);
	// Every animation hangs on this: a settled phase or another picture cancels them all.
	const flying = $derived(!settled && playing?.of === picture ? playing : null);

	function readTiming(count: number) {
		const lag = Math.min(26, 900 / count);
		const pathAt = 1250 + count * lag * 0.5;
		const pathMs = Math.min(3200, 600 + count * 50);
		return { lag, pathAt, pathMs };
	}

	function plan(of: typeof picture): Play | null {
		const { sky, search, beside } = of;
		// A sample that still loads has no stars yet.
		if (!sky.stars.length) return null;
		if (beside) return { of, kind: 'join', steps: [[JOIN_MS, 'settled']] };
		if (search) {
			const steps: Play['steps'] = [
				[KEYWORD_AT, 'keyword'],
				[VECTOR_AT, 'vector'],
				[SEARCH_MS, 'settled']
			];
			return { of, kind: 'search', steps };
		}
		const { pathAt, pathMs } = readTiming(sky.stars.length);
		return { of, kind: 'read', steps: [[pathAt + pathMs, 'settled']] };
	}

	// Plain, so that the effect below does not depend on what it saw last.
	let last: { of?: typeof picture; phase?: Phase; width?: number } = {};

	// A new picture starts a play unless it arrives settled. A return to 'asked' replays the same one.
	$effect(() => {
		const of = picture;
		const now = phase;
		const measured = width;
		if (prefersReducedMotion.current) {
			last = { of, phase: 'settled', width: measured };
			phase = 'settled';
			return;
		}
		if (!measured || !(onselect || inView)) return;
		const fresh = of !== last.of || (now === 'asked' && last.phase !== 'asked');
		const resized = measured !== last.width;
		last = { of, phase: now, width: measured };
		if (fresh) {
			untrack(() => {
				playing = now === 'settled' ? null : plan(of);
				if (playing) phase = last.phase = 'asked';
			});
		} else if (resized) phase = 'settled';
	});

	$effect(() => {
		const timers = playing?.steps.map(([ms, next]) =>
			setTimeout(() => {
				// A pick settles the sky before the play ends.
				if (phase !== 'settled') phase = next;
			}, ms)
		);
		return () => timers?.forEach(clearTimeout);
	});

	function startInView(node: HTMLElement) {
		const observer = new IntersectionObserver(
			([entry]) => {
				if (!entry.isIntersecting) return;
				observer.disconnect();
				inView = true;
			},
			{ threshold: 0.4 }
		);
		observer.observe(node);
		return () => observer.disconnect();
	}

	function run(node: Element, ...list: [Keyframe[], KeyframeAnimationOptions][]) {
		const animations = list.map(([frames, timing]) => node.animate(frames, timing));
		return () => animations.forEach((animation) => animation.cancel());
	}

	function comet(node: Element) {
		if (flying?.kind !== 'search' || !view?.target) return;
		const [x, y] = view.target;
		// It comes from above, from the far side of where it lands.
		const fromX = width * (x > width / 2 ? 0.12 : 0.88);
		const fromY = -150;
		const turn = `rotate(${Math.atan2(y - fromY, x - fromX)}rad)`;
		return run(node, [
			[
				{ transform: `translate(${fromX}px, ${fromY}px) ${turn}`, opacity: 0 },
				{ opacity: 1, offset: 0.12 },
				{ transform: `translate(${x}px, ${y}px) ${turn}`, opacity: 1 }
			],
			{ duration: KEYWORD_AT, easing: 'cubic-bezier(0.5, 0, 0.85, 0.6)' }
		]);
	}

	function flare(node: Element) {
		if (flying?.kind !== 'search') return;
		return run(node, [
			[
				{ scale: 7, opacity: 0.9 },
				{ scale: 1, opacity: 1 }
			],
			{ duration: 500, delay: KEYWORD_AT, easing: 'ease-out' }
		]);
	}

	const rayDelay = (search: Ray['search'], rank: number) =>
		(search === 'keyword' ? KEYWORD_AT : VECTOR_AT) + rank * 42;

	function shoot({ search, rank }: Ray) {
		return (node: Element) => {
			if (flying?.kind !== 'search') return;
			return run(node, [
				DRAW,
				{
					duration: 380,
					delay: rayDelay(search, rank),
					fill: 'backwards',
					easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)'
				}
			]);
		};
	}

	// A star flares as the ray of this search reaches it.
	function pulse(id: string, search: Ray['search']) {
		return (node: Element) => {
			const rank = rankByRay.get(`${search}-${id}`);
			if (flying?.kind !== 'search' || !rank) return;
			return run(node, [
				[{ opacity: 0, scale: 0.2 }, { offset: 0.6, scale: 1.35 }, {}],
				{
					duration: 560,
					delay: rayDelay(search, rank) + 180,
					fill: 'backwards',
					easing: 'ease-out'
				}
			]);
		};
	}

	function arrive({ from, mine }: StarView, index: number) {
		return (node: Element) => {
			const start = `translate(${from[0]}px, ${from[1]}px)`;
			if (flying?.kind === 'read') {
				const { lag } = readTiming(sky.stars.length);
				return run(node, [
					[{ opacity: 0 }, { opacity: 1 }],
					{ duration: 200, delay: 1380 + index * lag, fill: 'backwards' }
				]);
			}
			if (flying?.kind !== 'join') return;
			if (!mine) {
				return run(node, [
					[{ transform: start, opacity: 0.2 }, {}],
					{ duration: 1300, easing: 'cubic-bezier(0.4, 0, 0.12, 1)', fill: 'backwards' }
				]);
			}
			// The document stars come after Wen's, and set off one after another.
			const order = index - (view!.stars.length - sky.stars.length) + 1;
			return run(node, [
				[{ transform: start }, {}],
				{
					duration: 1500,
					delay: order * Math.min(18, 500 / sky.stars.length),
					easing: 'cubic-bezier(0.6, 0, 0.12, 1)',
					fill: 'backwards'
				}
			]);
		};
	}

	function fade(node: Element) {
		if (!flying || flying.kind === 'search') return;
		const count = sky.stars.length;
		const join = flying.kind === 'join';
		return run(node, [
			[{ opacity: 0 }, {}],
			{
				duration: join ? 600 : 700,
				delay: join ? 900 : 1500 + count * readTiming(count).lag * 0.6,
				fill: 'backwards'
			}
		]);
	}

	// The light draws the reading order once the lines of text are stars.
	function trace(node: Element) {
		if (flying?.kind !== 'read') return;
		const { pathAt, pathMs } = readTiming(sky.stars.length);
		return run(node, [
			[
				{ strokeDasharray: '0 1', opacity: 0 },
				{ opacity: 1, offset: 0.02 },
				{ strokeDasharray: '1 0' }
			],
			{
				duration: pathMs,
				delay: pathAt,
				fill: 'backwards',
				easing: 'cubic-bezier(0.45, 0, 0.3, 1)'
			}
		]);
	}

	function tie(index: number) {
		return (node: Element) => {
			if (flying?.kind !== 'join') return;
			const lag = Math.min(35, 600 / view!.threads.length);
			return run(node, [
				DRAW,
				{ duration: 600, delay: 1450 + index * lag, fill: 'backwards', easing: 'ease-out' }
			]);
		};
	}

	// A document opens as a page of text lines, and each line shrinks into its star.
	const bars = $derived.by(() => {
		if (flying?.kind !== 'read' || !view) return [];
		const count = sky.stars.length;
		const full = Math.min(300, width * 0.8);
		const gap = Math.min(9, (height - 20) / count);
		const longest = Math.max(...sky.stars.map(({ text }) => text.length));
		return view.stars.map(({ id, at }, i) => ({
			id,
			at,
			width: full * (0.45 + (0.55 * sky.stars[i].text.length) / longest),
			left: (width - full) / 2,
			top: (height - gap * count) / 2 + i * gap
		}));
	});

	function fold(bar: (typeof bars)[number], index: number) {
		return (node: Element) => {
			const { lag } = readTiming(sky.stars.length);
			const page = `translate(${bar.left}px, ${bar.top}px)`;
			const dot = `translate(${bar.at[0] - 3}px, ${bar.at[1] - 1.5}px) scale(${6 / bar.width}, 1.6)`;
			return run(
				node,
				[
					[
						{ transform: `${page} scale(0, 1)`, opacity: 0 },
						{ transform: `${page} scale(1, 1)`, opacity: 0.9 }
					],
					{ duration: 320, delay: index * 8, fill: 'both', easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
				],
				[
					[
						{ transform: `${page} scale(1, 1)`, opacity: 0.9 },
						{ transform: dot, opacity: 0.9, offset: 0.96 },
						{ transform: dot, opacity: 0 }
					],
					{
						duration: 760,
						delay: 700 + index * lag,
						fill: 'forwards',
						easing: 'cubic-bezier(0.6, 0, 0.2, 1)'
					}
				]
			);
		};
	}

	function rayOpacity({ search, rank, kept }: Ray) {
		if (!(search === 'keyword' ? keywordOn : vectorOn)) return 0;
		if (!settled) return 0.75 - 0.05 * rank;
		return kept ? 0.8 : 0.07;
	}

	function move(event: KeyboardEvent, id: string) {
		const arrow = event.key.startsWith('Arrow');
		const step = event.key === 'PageDown' || event.key === 'PageUp';
		if (event.altKey || event.ctrlKey || event.metaKey || !(arrow || step)) return;
		const next = nextStar(view!.stars, id, event.key);
		// At the first and the last star, PageUp and PageDown still scroll the page.
		if (arrow || next) event.preventDefault();
		if (!next) return;
		onselect?.(next);
		box?.querySelector<HTMLElement>(`[data-id="${next}"]`)?.focus();
	}
</script>

{#snippet light(star: StarView)}
	{@const keyword = keywordOn ? star.keywordGlow : 0}
	{@const vector = vectorOn ? star.vectorGlow : 0}
	{@const lit = Math.max(keyword, vector)}
	<span
		class="halo keyword"
		style:opacity={star.mine ? star.pull : keyword ** 1.4}
		style:scale={0.35 + (star.mine ? star.pull : keyword) * 0.75}
		{@attach pulse(star.id, 'keyword')}
	></span>
	<span
		class="halo vector"
		style:opacity={vector ** 1.4}
		style:scale={0.35 + vector * 0.75}
		{@attach pulse(star.id, 'vector')}
	></span>
	<span
		class="core"
		class:both={keyword && vector}
		class:by-keyword={keyword && !vector}
		class:by-vector={vector && !keyword}
		style:opacity={lit ? 1 : null}
		style:scale={lit ? 1 + lit * 0.9 : null}
	></span>
	<span class="num">{star.badge}</span>
{/snippet}

<div class="sky" {@attach startInView}>
	<div class="frame">
		<div
			class="box"
			bind:this={box}
			bind:clientWidth={width}
			bind:clientHeight={height}
			role="group"
			aria-label="Passages"
			aria-describedby={onselect ? `${uid}-keys` : undefined}
		>
			{#if onselect}
				<span id="{uid}-keys" hidden>
					Arrow keys move to the nearest passage that way. Page Down and Page Up step through every
					passage.
				</span>
			{/if}
			{#if view}
				<svg class="lines" aria-hidden="true">
					<defs>
						<linearGradient id="{uid}-path" gradientUnits="userSpaceOnUse" x2={width} y2={height}>
							<stop stop-color="#34d399" />
							<stop offset="0.5" stop-color="#38bdf8" />
							<stop offset="1" stop-color="#f8fafc" />
						</linearGradient>
					</defs>
					{#each view.near as d, i (i)}
						<path class="near" {d} {@attach fade} />
					{/each}
					{#if view.path}
						<path
							class="path"
							d={view.path}
							pathLength="1"
							stroke="url(#{uid}-path)"
							{@attach trace}
						/>
					{/if}
					{#each view.rays as ray (`${ray.search}-${ray.id}`)}
						<path
							class="ray {ray.search}"
							d={ray.d}
							pathLength="1"
							style:opacity={rayOpacity(ray)}
							{@attach shoot(ray)}
						/>
					{/each}
					{#each view.threads as thread, i (`${thread.id}-${i}`)}
						<path
							class="thread"
							d={thread.d}
							pathLength="1"
							style:opacity={(thread.active ? 0.95 : 0.3) * (0.25 + 0.75 * thread.pull)}
							{@attach tie(i)}
						/>
					{/each}
				</svg>

				{#if view.target}
					<!-- `translate`, so that the flare scales the dot where it lies. -->
					<div
						class="seed"
						style:translate="{view.target[0]}px {view.target[1]}px"
						style:opacity={keywordOn ? 1 : 0}
						aria-hidden="true"
						{@attach flare}
					></div>
				{/if}
				<div class="comet" aria-hidden="true" {@attach comet}></div>

				{#each view.stars as star, i (star.id)}
					{#if onselect}
						<button
							type="button"
							class="star"
							class:me={star.mine}
							class:lone={star.mine && star.pull < 0.08}
							class:top={settled && star.badge}
							class:sel={settled && star.selected}
							style:transform="translate({star.at[0]}px, {star.at[1]}px)"
							data-id={star.id}
							aria-label={star.label}
							aria-pressed={star.selected}
							tabindex={star.id === tabId ? 0 : -1}
							onclick={() => onselect(star.id)}
							onkeydown={(event) => move(event, star.id)}
							{@attach arrive(star, i)}
						>
							{@render light(star)}
						</button>
					{:else}
						<span
							class="star"
							class:me={star.mine}
							class:lone={star.mine && star.pull < 0.08}
							class:top={settled && star.badge}
							class:sel={settled && star.selected}
							style:transform="translate({star.at[0]}px, {star.at[1]}px)"
							role="img"
							aria-label={star.label}
							{@attach arrive(star, i)}
						>
							{@render light(star)}
						</span>
					{/if}
				{/each}

				{#each bars as bar, i (bar.id)}
					<i class="bar" style:width="{bar.width}px" aria-hidden="true" {@attach fold(bar, i)}></i>
				{/each}

				<div
					class="name"
					bind:offsetWidth={labelWidth}
					style:transform={spot ? `translate(${spot[0]}px, ${spot[1]}px)` : null}
					aria-hidden="true"
				>
					{named?.title}
				</div>
			{/if}
		</div>
	</div>
</div>

<style>
	/* The comet flies in from above, so only the sides are clipped. */
	.sky {
		--keyword: var(--color-orange-400);
		--vector: var(--color-brand-sky);
		--mine: #34d399;
		--ink: var(--color-surface-50);
		--out: cubic-bezier(0.16, 1, 0.3, 1);
		position: relative;
		container-type: inline-size;
		overflow-x: clip;
		touch-action: manipulation;
	}

	/* Covers the site backdrop, and fades into it at the top and bottom. */
	.sky::before {
		content: '';
		position: absolute;
		inset: 0;
		pointer-events: none;
		background:
			radial-gradient(ellipse 55% 60% at 30% 55%, #0e3a5a55, transparent 70%),
			radial-gradient(ellipse 45% 55% at 74% 45%, #0b4a4355, transparent 70%),
			var(--color-surface-950);
		mask-image: linear-gradient(transparent, #000 48px, #000 calc(100% - 48px), transparent);
	}

	.frame {
		position: relative;
		height: 540px;
	}

	.box {
		position: absolute;
		inset: 44px 36px;
	}

	.lines {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: visible;
		pointer-events: none;
	}

	/* The colours carry the result, so forced colours must not replace them. */
	.lines,
	.core,
	.halo,
	.num {
		forced-color-adjust: none;
	}

	.lines path {
		fill: none;
	}

	.near {
		stroke: var(--color-surface-400);
		stroke-opacity: 0.13;
	}

	.ray {
		stroke-width: 1.4;
		stroke-linecap: round;
		transition: opacity 0.35s;
	}

	.ray.keyword {
		stroke: var(--keyword);
	}

	.ray.vector {
		stroke: var(--vector);
	}

	.path {
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.thread {
		stroke: var(--mine);
		stroke-width: 1.6;
		stroke-linecap: round;
		transition: opacity 0.3s;
	}

	.star {
		position: absolute;
		top: 0;
		left: 0;
		display: grid;
		place-items: center;
		width: 38px;
		height: 38px;
		margin: -19px;
		padding: 0;
		border-radius: 50%;
	}

	.star * {
		pointer-events: none;
	}

	button.star {
		cursor: pointer;
	}

	button.star:focus-visible {
		outline: 2px solid var(--color-brand-sky);
		outline-offset: 3px;
	}

	.core,
	.halo,
	.num,
	.star.sel::after {
		grid-area: 1 / 1;
		border-radius: 50%;
	}

	.core {
		width: 7px;
		height: 7px;
		background: var(--color-surface-300);
		opacity: 0.62;
		transition:
			scale 0.5s var(--out),
			opacity 0.4s,
			background 0.3s;
	}

	button.star:hover .core {
		scale: 1.8;
		opacity: 1;
	}

	.core.by-keyword {
		background: var(--keyword);
	}

	.core.by-vector {
		background: var(--vector);
	}

	.core.both {
		background: linear-gradient(90deg, var(--keyword) 50%, var(--vector) 50%);
	}

	.halo {
		--tint: var(--keyword);
		width: 72px;
		height: 72px;
		margin: -17px;
		background: radial-gradient(
			closest-side,
			color-mix(in srgb, var(--tint) 80%, transparent),
			color-mix(in srgb, var(--tint) 18%, transparent) 45%,
			transparent
		);
		transition:
			opacity 0.45s,
			scale 0.7s var(--out);
	}

	/* The two haloes sit side by side, so that both colours show on one star. */
	.halo.keyword {
		translate: -7px 0;
	}

	.halo.vector {
		--tint: var(--vector);
		translate: 7px 0;
	}

	.num {
		width: 30px;
		height: 30px;
		background: var(--ink);
		color: var(--color-surface-950);
		font: 600 15px/30px var(--font-mono);
		text-align: center;
		opacity: 0;
		scale: 0.2;
		transition:
			scale 0.5s var(--out),
			opacity 0.2s;
	}

	.star.top {
		z-index: 3;
	}

	.star.top .num {
		opacity: 1;
		scale: 1;
	}

	.star.top .core {
		opacity: 0 !important;
	}

	.star.sel {
		z-index: 4;
	}

	.star.sel::after {
		content: '';
		width: 42px;
		height: 42px;
		border: 2px solid var(--ink);
	}

	.star.sel:not(.top)::after {
		width: 26px;
		height: 26px;
		border-style: dashed;
	}

	.star.me .core {
		background: var(--mine);
		opacity: 1;
		scale: 1.5;
	}

	.star.me.lone .core {
		opacity: 0.55;
		scale: 1.1;
	}

	.star.me .halo.keyword {
		--tint: var(--mine);
		translate: 0 0;
	}

	.seed,
	.comet,
	.bar,
	.name {
		position: absolute;
		top: 0;
		left: 0;
		pointer-events: none;
	}

	.seed {
		width: 8px;
		height: 8px;
		margin: -4px;
		border-radius: 50%;
		background: #fff;
		box-shadow: 0 0 14px 4px #ffffff80;
	}

	.comet {
		z-index: 6;
		width: 10px;
		height: 10px;
		margin: -5px;
		opacity: 0;
	}

	.comet::before {
		content: '';
		position: absolute;
		top: 3px;
		right: 4px;
		width: 110px;
		height: 4px;
		border-radius: 4px;
		background: linear-gradient(90deg, transparent, #e0f2fe);
	}

	.comet::after {
		content: '';
		position: absolute;
		inset: -13px;
		background: radial-gradient(closest-side, #fff 22%, #bae6fd88 40%, transparent);
	}

	.bar {
		height: 3px;
		border-radius: 3px;
		background: var(--ink);
		opacity: 0;
		transform-origin: 0 0;
	}

	/* A narrow sky has no room for a name next to a star. */
	.name {
		display: none;
		z-index: 5;
		color: var(--ink);
		font-size: 14px;
		font-weight: 600;
		white-space: nowrap;
		text-shadow:
			0 0 8px var(--color-surface-950),
			0 0 3px var(--color-surface-950);
	}

	/* The box is then 760px or wider, where `skyView` takes its wide frame. */
	@container (min-width: 856px) {
		/* What the page holds above and below leaves the rank numbers on the first screen. */
		.frame {
			height: clamp(380px, min(54vh, 100vh - 480px), 600px);
		}

		.box {
			inset: 56px max(48px, calc(50cqw - 590px)) 44px;
		}

		.star {
			width: 44px;
			height: 44px;
			margin: -22px;
		}

		.halo {
			width: 92px;
			height: 92px;
			margin: -24px;
		}

		.comet::before {
			width: 190px;
		}

		.name {
			display: block;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.ray,
		.thread,
		.core,
		.halo,
		.num {
			transition: none;
		}
	}
</style>
