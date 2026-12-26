<script lang="ts">
	import { aiSkills, workflowSteps } from '$lib/data/ai-workflow';
	import { techGroups } from '$lib/data/tech-stack';
</script>

<section id="ai-workflow" class="border-t border-white/10 py-28 md:py-40">
	<div class="mx-auto max-w-7xl px-6 md:px-14">
		<h2 class="mb-12">How I Work with AI</h2>

		<ul class="grid gap-x-16 md:grid-cols-2">
			{#each aiSkills as skill (skill.name)}
				<li class="border-t border-white/10 py-8">
					<h3>{skill.name}</h3>
					<p class="mt-2">{skill.role}</p>
					<p class="mt-3 text-[15px] text-surface-400">{skill.details.join(' · ')}</p>
				</li>
			{/each}
		</ul>

		<ol class="mt-20 grid gap-x-10 lg:grid-cols-4">
			{#each workflowSteps as step, i (step.phase)}
				<li class="border-t border-white/10 py-8">
					<!-- The list gives a screen reader the number already. -->
					<span class="font-mono text-[13px] text-surface-400" aria-hidden="true">
						{String(i + 1).padStart(2, '0')}
					</span>
					<h3 class="mt-3">{step.phase}</h3>
					<p class="mt-2">{step.description}</p>
					<p class="mt-3 text-[15px] text-surface-400">{step.skills.join(', ')}</p>
				</li>
			{/each}
		</ol>

		<h3 class="mt-20 mb-6">Tech I use</h3>
		<dl>
			{#each techGroups as group (group.label)}
				<div class="grid gap-x-10 gap-y-1 border-t border-white/10 py-5 md:grid-cols-[8rem_1fr]">
					<dt class="font-semibold text-surface-50">{group.label}</dt>
					<dd>{group.items.join(', ')}</dd>
				</div>
			{/each}
		</dl>
	</div>
</section>
