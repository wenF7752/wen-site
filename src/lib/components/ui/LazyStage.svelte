<script lang="ts">
	import type { Component } from 'svelte';

	type Props = {
		load: () => Promise<{ default: Component }>;
		class: string; // the height per width, so that nothing below moves
	};

	let { load, class: className }: Props = $props();

	let Stage = $state.raw<Component>();
	let failed = $state(false);

	// Loads shortly before the box is on screen.
	function near(box: HTMLElement) {
		const observer = new IntersectionObserver(
			([entry]) => {
				if (!entry.isIntersecting) return;
				observer.disconnect();
				load().then(
					(module) => (Stage = module.default),
					(err) => {
						console.warn('[preview] failed to load', err);
						failed = true;
					}
				);
			},
			{ rootMargin: '200px 0px' }
		);
		observer.observe(box);
		return () => observer.disconnect();
	}
</script>

<div class={className} {@attach near}>
	{#if Stage}
		<Stage />
	{:else if failed}
		<p role="alert" class="mx-auto max-w-7xl px-6 text-orange-400 md:px-14">
			This preview could not load.
		</p>
	{/if}
</div>
