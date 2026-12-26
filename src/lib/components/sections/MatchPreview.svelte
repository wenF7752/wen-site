<script lang="ts">
	import Button from '$lib/components/ui/Button.svelte';
	import LazyStage from '$lib/components/ui/LazyStage.svelte';
</script>

<section
	id="match"
	class="border-t border-white/10 py-28 md:py-40"
	aria-label="Job description match"
>
	<div class="mx-auto mb-12 flex max-w-7xl flex-wrap items-end justify-between gap-6 px-6 md:px-14">
		<div>
			<h2 class="max-w-[20em] text-balance">
				An agent checks a job description against Wen's work.
			</h2>
			<p class="mt-4 text-[15px] text-surface-400">Recorded run, waits shortened</p>
		</div>
		<Button href="/match">Try it with your job description</Button>
	</div>

	<LazyStage
		load={() => import('$lib/components/match/MatchDemo.svelte')}
		class="min-h-[84rem] min-[22.5rem]:min-h-[72rem] min-[40rem]:min-h-[60rem] min-[63rem]:min-h-[52rem]"
	/>
</section>
