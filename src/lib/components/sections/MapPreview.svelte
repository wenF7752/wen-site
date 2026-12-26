<script lang="ts">
	import Button from '$lib/components/ui/Button.svelte';
	import LazyStage from '$lib/components/ui/LazyStage.svelte';
</script>

<section id="map" class="border-t border-white/10 py-28 md:py-40" aria-label="Star map">
	<div class="mx-auto mb-12 flex max-w-7xl flex-wrap items-end justify-between gap-6 px-6 md:px-14">
		<div>
			<h2 class="max-w-[20em] text-balance">Watch two searches look for the answer.</h2>
			<p class="mt-4 text-[15px] text-surface-400">
				One recorded question, searched by keyword and by vector
			</p>
		</div>
		<Button href="/map">Ask your own question</Button>
	</div>

	<!-- From 55rem on, the height of the sky follows the height of the screen. -->
	<LazyStage
		load={() => import('$lib/components/map/MapDemo.svelte')}
		class="min-h-[51rem] min-[40rem]:min-h-[48rem] min-[55rem]:min-h-[calc(clamp(380px,min(54vh,100vh-480px),600px)+16rem)] min-[64rem]:min-h-[calc(clamp(380px,min(54vh,100vh-480px),600px)+12rem)]"
	/>
</section>
