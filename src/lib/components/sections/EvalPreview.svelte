<script lang="ts">
	import Button from '$lib/components/ui/Button.svelte';
	import LazyStage from '$lib/components/ui/LazyStage.svelte';
</script>

<section id="eval" class="border-t border-white/10 py-28 md:py-40" aria-label="Eval gate">
	<div class="mx-auto mb-12 flex max-w-7xl flex-wrap items-end justify-between gap-6 px-6 md:px-14">
		<div>
			<h2 class="max-w-[20em] text-balance">A new model must pass this gate first.</h2>
			<p class="mt-4 text-[15px] text-surface-400">Recorded answers of two models</p>
		</div>
		<Button href="/eval">See every answer</Button>
	</div>

	<LazyStage
		load={() => import('$lib/components/eval/GateDemo.svelte')}
		class="min-h-[49rem] min-[40rem]:min-h-[44rem] min-[64rem]:min-h-[42rem]"
	/>
</section>
