<script lang="ts">
	import { reveal } from '$lib/actions/reveal';
	import GateStage from '$lib/components/eval/GateStage.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	// The summary only. The answers file stays out of the homepage bundle.
	import summaryFile from '$lib/data/eval-gate.json';
	import type { EvalGateSummary } from '$lib/types/eval-gate';

	// TypeScript reads the JSON strings as `string`. The data spec checks the file against its schema.
	const summary = summaryFile as EvalGateSummary;
</script>

<section id="eval" class="relative py-24 md:py-32" aria-label="Eval gate">
	<!-- The side padding is the room the gate reaches into. -->
	<div class="reveal mx-auto max-w-7xl px-6 motion-reduce:transition-none" use:reveal>
		<GateStage {summary} />
		<Button href="/eval">See every answer</Button>
	</div>
</section>
