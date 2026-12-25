<script lang="ts">
	import { onMount } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { reveal } from '$lib/actions/reveal';
	import MatchStage from '$lib/components/match/MatchStage.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import demo from '$lib/data/match-demo.ndjson?raw';
	import { applyEvent, emptyRun, replayDemo } from '$lib/match/run-view';
	// The recorded sample is a run on this posting.
	import demoPosting from '../../../../evals/demo-jd.json';

	// The preview draws the recorded run only, so the homepage never asks the server for one.
	let view = $state.raw(emptyRun());
	// The replay on the stage. A newer replay, or leaving the page, stops it.
	let shown = new AbortController();
	let started = false;

	async function replay() {
		started = true;
		shown.abort();
		shown = new AbortController();
		const { signal } = shown;
		view = emptyRun();
		for await (const event of replayDemo(demo, prefersReducedMotion.current)) {
			if (signal.aborted) return;
			view = applyEvent(view, event);
		}
	}

	// Starts the first replay when the visitor reaches the marker.
	function startInView(marker: HTMLElement) {
		const observer = new IntersectionObserver(([entry]) => {
			if (!entry.isIntersecting) return;
			observer.disconnect();
			if (!started) replay();
		});
		observer.observe(marker);
		return () => observer.disconnect();
	}

	onMount(() => {
		// With reduced motion there is nothing to watch, so the final state is there at once.
		if (prefersReducedMotion.current) replay();
		return () => shown.abort();
	});
</script>

<section id="match" class="relative py-24 md:py-32" aria-label="Job description match">
	<!-- The marker is 35% down, which also works on a screen too short to show that much at once. -->
	<div class="absolute top-[35%] h-px w-px" aria-hidden="true" {@attach startInView}></div>
	<div class="reveal mx-auto max-w-7xl px-6 motion-reduce:transition-none" use:reveal>
		<div class="mb-8 flex flex-wrap items-center justify-between gap-4">
			<p class="font-mono text-sm tracking-wider text-brand-primary">
				Recorded run, waits shortened
			</p>
			<div class="flex flex-wrap gap-3">
				<Button href="/match">Try it with your job description</Button>
				<Button variant="outline" type="button" onclick={replay}>Replay</Button>
			</div>
		</div>

		<!-- The height keeps the sections below from jumping far when the rows arrive. -->
		<div class="min-h-[45rem]">
			<MatchStage {view} posting={demoPosting.jd} />
		</div>
	</div>
</section>
