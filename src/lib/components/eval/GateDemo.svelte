<script lang="ts">
	import GateStage from '$lib/components/eval/GateStage.svelte';
	// The summary only. The answers file stays out of the homepage.
	import summaryFile from '$lib/data/eval-gate.json';
	import type { EvalGateSummary } from '$lib/types/eval-gate';

	// TypeScript reads the JSON strings as `string`. The data spec checks the file against its schema.
	const summary = summaryFile as EvalGateSummary;
</script>

<!-- The side padding is the room the gate reaches into. -->
<div class="mx-auto max-w-7xl px-6 md:px-14">
	<GateStage {summary} />
</div>
