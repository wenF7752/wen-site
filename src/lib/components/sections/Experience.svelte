<script lang="ts">
	import { latestRole } from '$lib/data/experience';
</script>

<section id="experience" class="border-t border-white/10 py-28 md:py-40">
	<div class="mx-auto max-w-7xl px-6 md:px-14">
		<h2 class="mb-12">Experience</h2>

		<div class="grid gap-x-16 gap-y-8 border-t border-white/10 pt-8 lg:grid-cols-[1fr_2fr]">
			<div>
				<h3>{latestRole.title}</h3>
				<p class="mt-3 text-[15px] text-surface-400">{latestRole.period}</p>
				<p class="text-[15px] text-surface-400">{latestRole.location}</p>
			</div>

			<ol class="list-decimal pl-6 marker:text-surface-400">
				{#each latestRole.bullets as bullet (bullet)}
					<li class="border-b border-white/10 py-5 pl-2 first:pt-0">{bullet}</li>
				{/each}
			</ol>
		</div>
	</div>
</section>
