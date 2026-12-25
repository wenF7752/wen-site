<script lang="ts">
	import { flushSync, onMount, tick } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import MatchDetail from '$lib/components/match/MatchDetail.svelte';
	import MatchEmail from '$lib/components/match/MatchEmail.svelte';
	import MatchStage from '$lib/components/match/MatchStage.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import demo from '$lib/data/match-demo.ndjson?raw';
	import {
		applyEvent,
		closeCutRun,
		emptyRun,
		readRun,
		replayDemo,
		type RunView
	} from '$lib/match/run-view';
	import {
		JD_MAX_CHARS,
		JD_MIN_CHARS,
		type FallbackReason,
		type MatchErrorBody,
		type MatchEvent
	} from '$lib/types/match';
	// The recorded sample is a run on this posting.
	import demoPosting from '../../../evals/demo-jd.json';

	// `request` is a failure that the server did not name.
	type Notice = FallbackReason | 'request';

	const FALLBACKS: Record<Notice, string> = {
		budget: "Live runs are busy, or today's budget has run out. Try again in a minute.",
		ai: 'The AI service failed, so your run could not finish.',
		database: 'The database did not answer, so your run could not finish.',
		request: 'Your run did not finish. Check your network and try again.'
	};
	const NOT_A_JD = 'This does not look like a job description. Paste the full posting.';
	// The server closes a run within 60 s, so a request that is still open after this is lost.
	const REQUEST_LIMIT_MS = 65_000;

	const uid = $props.id();

	let view = $state.raw(emptyRun());
	// The stage draws the recorded sample unless a live run is on it.
	let live = $state(false);
	let fallback = $state<Notice | null>(null);
	let picked = $state<string | null>(null);
	let open = $state(false);
	let jd = $state('');
	let sending = $state(false);
	let failure = $state('');
	let textarea: HTMLTextAreaElement;
	let stage: ReturnType<typeof MatchStage>;
	// The visitor's own text, which the stage shows while the agent reads it.
	let posting = $state<string>();
	// Whole seconds since the click, while a live run is open.
	let seconds = $state<number | null>(null);
	let clock: ReturnType<typeof setInterval> | undefined;
	// The latest finished live run. Its email panel stays mounted during a newer run, so a refused
	// input does not lose what the visitor typed into the draft.
	let emailView = $state.raw<RunView | null>(null);

	const selectedId = $derived(
		picked ?? (view.status === 'done' ? (view.rows[0]?.id ?? null) : null)
	);
	const untested = $derived(view.rows.filter((row) => row.state === 'waiting').length);
	const elapsed = $derived(seconds === null ? '' : `, ${seconds} s`);
	const remaining = $derived(seconds !== null && untested > 0 ? `, ${untested} left` : '');

	// The run on the stage. A newer run, or leaving the page, stops it.
	let shown = new AbortController();
	// The latest request. Leaving the page ends it, and the server may still finish the run.
	let request = new AbortController();

	function takeStage(isLive: boolean): AbortSignal {
		shown.abort();
		shown = new AbortController();
		live = isLive;
		view = emptyRun();
		picked = null;
		posting = undefined;
		return shown.signal;
	}

	function startClock() {
		const start = Date.now();
		seconds = 0;
		clock = setInterval(() => (seconds = Math.floor((Date.now() - start) / 1000)), 250);
	}

	function stopClock() {
		clearInterval(clock);
		seconds = null;
	}

	async function draw(events: AsyncIterable<MatchEvent>, signal: AbortSignal) {
		for await (const event of events) {
			if (signal.aborted) return;
			view = applyEvent(view, event);
		}
	}

	function playDemo() {
		draw(replayDemo(demo, prefersReducedMotion.current), takeStage(false));
	}

	function playFallback(reason: Notice) {
		fallback = reason;
		playDemo();
	}

	async function showFailure(message: string) {
		failure = message;
		open = true;
		await tick();
		// The message describes the field, so a screen reader reads it with the focus.
		textarea.focus();
	}

	// The route refuses these lengths with the same messages.
	function lengthError(length: number): string {
		if (length < JD_MIN_CHARS) {
			return `The job description needs at least ${JD_MIN_CHARS} characters.`;
		}
		if (length > JD_MAX_CHARS) {
			return `The job description can have at most ${JD_MAX_CHARS} characters.`;
		}
		return '';
	}

	// A refused input has no run, so a finished run comes back as it was.
	async function refuse(
		message: string,
		earlier: {
			view: RunView;
			live: boolean;
			picked: string | null;
			fallback: Notice | null;
		} | null
	) {
		if (earlier) {
			takeStage(earlier.live);
			({ view, picked, fallback } = earlier);
		} else {
			fallback = null;
			playDemo();
		}
		await showFailure(message);
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (sending) return;
		const text = jd.trim();
		const invalid = lengthError(text.length);
		if (invalid) {
			await showFailure(invalid);
			return;
		}

		const earlier = view.status === 'done' ? { view, live, picked, fallback } : null;
		// The stage answers the click, before the server does.
		sending = true;
		failure = '';
		fallback = null;
		open = false;
		const signal = takeStage(true);
		posting = text;
		startClock();
		// Closing the form moves the headline, so the page updates before the focus moves.
		flushSync();
		stage.focusHeading();

		// Not `AbortSignal.any`, which older Safari lacks.
		request = new AbortController();
		const limit = setTimeout(() => request.abort(), REQUEST_LIMIT_MS);

		try {
			const response = await fetch('/api/match', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ jd }),
				signal: request.signal
			});
			if (response.status === 400 || response.status === 429) {
				const { error }: MatchErrorBody = await response.json();
				await refuse(error, earlier);
				return;
			}
			if (!response.ok) throw new Error('The match route failed.');
			await draw(readRun(response), signal);
			if (view.status === 'rejected') await refuse(NOT_A_JD, earlier);
			else if (view.fallbackReason) playFallback(view.fallbackReason);
			else emailView = view;
		} catch (error) {
			// Only leaving the page takes the stage from an open run.
			if (signal.aborted) return;
			// The page ends a request at its time limit itself, so that is a warning.
			if (request.signal.aborted) console.warn('The run passed its time limit.', error);
			else console.error(error);
			const kept = closeCutRun(view);
			if (kept) view = emailView = kept;
			else playFallback('request');
		} finally {
			clearTimeout(limit);
			stopClock();
			sending = false;
		}
	}

	onMount(() => {
		playDemo();
		return () => {
			request.abort();
			shown.abort();
			stopClock();
		};
	});
</script>

<svelte:head>
	<title>JD match | Wen Fang</title>
	<meta
		name="description"
		content="Paste a job description and see which requirements Wen Fang's work supports, with quoted sources, and where there is no evidence."
	/>
	<link rel="canonical" href="https://wenfang.dev/match" />
</svelte:head>

<div class="match">
	<div class="mx-auto max-w-7xl px-6 pt-14 pb-16 md:px-14">
		<!-- Phones stack the label over the buttons, so a longer label does not move the headline. -->
		<div
			class="mb-8 flex flex-col items-start gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
		>
			<p class="font-mono text-sm tracking-wider text-brand-primary tabular-nums">
				{#if live}
					Your run<span aria-hidden="true">{elapsed}</span>{remaining}
				{:else}
					Recorded run, waits shortened
				{/if}
			</p>
			<!-- Invisible and not removed, so the stage does not move while a run is open. -->
			<div class={['flex flex-wrap gap-3 max-sm:*:px-4', sending && 'invisible']}>
				<Button
					type="button"
					id="{uid}-toggle"
					aria-expanded={open}
					aria-controls="{uid}-form"
					onclick={() => (open = !open)}
				>
					{live ? 'Paste another' : 'Paste a job description'}
				</Button>
				{#if !live}
					<Button variant="outline" type="button" onclick={playDemo}>Replay</Button>
				{/if}
				<Button variant="outline" href="/eval">How it is tested</Button>
			</div>
		</div>

		<form
			id="{uid}-form"
			class="mb-10 rounded-xl border border-white/10 bg-surface-900 p-6"
			hidden={!open}
			onsubmit={submit}
		>
			<label for="{uid}-jd" class="mb-2.5 block text-[15px] font-semibold text-surface-50">
				Job description
			</label>
			<textarea
				id="{uid}-jd"
				class="w-full resize-y rounded-lg border border-surface-600 bg-surface-950 px-3.5 py-3 text-base leading-normal text-surface-50 focus:border-brand-primary focus:outline-2 focus:outline-brand-primary"
				rows="6"
				placeholder="Paste the full posting here"
				aria-describedby="{uid}-error {uid}-notice"
				bind:this={textarea}
				bind:value={jd}
			></textarea>
			<p id="{uid}-error" class="mt-2 text-[15px] text-orange-400" role="alert">{failure}</p>
			<div class="mt-2 flex flex-wrap items-center gap-4">
				<Button type="submit">Match it</Button>
				<p id="{uid}-notice" class="min-w-0 flex-1 basis-72 text-sm text-surface-400">
					Your text is not stored. To analyze it, this site sends it to Moonshot, and sends search
					queries made from it to OpenAI.
				</p>
			</div>
		</form>

		<div role="status">
			{#if fallback}
				<p
					class="mb-8 rounded-lg border border-orange-400/40 bg-surface-900 px-4 py-3 text-[15px] text-surface-50"
				>
					{FALLBACKS[fallback]} What you see below is a recorded sample, not your job description.
				</p>
			{/if}
		</div>

		<MatchStage
			bind:this={stage}
			{view}
			{selectedId}
			{live}
			posting={live ? posting : demoPosting.jd}
			onselect={(id) => (picked = id)}
		/>

		<div class="mt-12">
			<MatchDetail {view} {selectedId} />
		</div>

		<!-- A draft about the sample is not the visitor's own request, so only a live run has one. -->
		{#if emailView}
			<div class="mt-10" hidden={view !== emailView}>
				{#key emailView}
					<MatchEmail view={emailView} />
				{/key}
			</div>
		{/if}
	</div>
</div>

<style>
	.match {
		background:
			radial-gradient(
				ellipse 70% 50% at 12% 30%,
				color-mix(in srgb, var(--color-brand-primary) 10%, transparent),
				transparent 65%
			),
			radial-gradient(
				ellipse 60% 50% at 88% 45%,
				color-mix(in srgb, var(--color-brand-accent) 10%, transparent),
				transparent 65%
			);
	}
</style>
