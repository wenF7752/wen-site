<script lang="ts">
	import { projects } from '$lib/data/projects';

	const link =
		'inline-flex min-h-11 min-w-11 items-center text-surface-50 underline decoration-white/30 underline-offset-4 transition-colors hover:text-brand-primary motion-reduce:transition-none';
</script>

<section id="projects" class="border-t border-white/10 py-28 md:py-40">
	<div class="mx-auto max-w-7xl px-6 md:px-14">
		<h2 class="mb-12">My Projects</h2>

		<ul>
			{#each projects as project (project.title)}
				<li class="grid items-start gap-x-16 gap-y-8 border-t border-white/10 py-10 md:grid-cols-2">
					<div>
						<h3>{project.title}</h3>
						<p class="mt-3">{project.description}</p>
						{#if project.aiHighlight}
							<p class="mt-3">{project.aiHighlight}</p>
						{/if}
						<p class="mt-4 text-[15px] text-surface-400">{project.tags.join(', ')}</p>
						{#if project.liveUrl || project.link !== '#'}
							<div class="mt-4 flex gap-6">
								{#if project.liveUrl}
									<a href={project.liveUrl} class={link} target="_blank" rel="noopener noreferrer">
										Live site
									</a>
								{/if}
								{#if project.link !== '#'}
									<a href={project.link} class={link} target="_blank" rel="noopener noreferrer">
										Source
									</a>
								{/if}
							</div>
						{/if}
					</div>
					{#if project.previewImage}
						<img
							src={project.previewImage}
							alt="{project.title} preview"
							loading="lazy"
							class="aspect-[8/5] w-full rounded-[10px] border border-white/10 object-cover object-top"
						/>
					{/if}
				</li>
			{/each}
		</ul>
	</div>
</section>
