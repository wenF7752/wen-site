<script lang="ts">
	import GateDetail from '$lib/components/eval/GateDetail.svelte';
	import GateStage from '$lib/components/eval/GateStage.svelte';
	import answersFile from '$lib/data/eval-gate-answers.json';
	import summaryFile from '$lib/data/eval-gate.json';
	import type { EvalGateAnswers, EvalGateSummary } from '$lib/types/eval-gate';

	// TypeScript reads the JSON strings as `string`. The data spec checks both files against the schemas.
	const summary = summaryFile as EvalGateSummary;
	const answers = answersFile as EvalGateAnswers;

	// The page opens on a question that the candidate gets wrong, if there is one.
	const missed = summary.versions.candidate.right.findIndex((right) => right < summary.runs);
	let selectedId = $state(summary.questions[Math.max(0, missed)].id);
</script>

<svelte:head>
	<title>Eval gate | Wen Fang</title>
	<meta
		name="description"
		content="A recorded evaluation that decides whether a cheaper model may replace the one behind Wen Fang's job description matcher, with every answer."
	/>
	<link rel="canonical" href="https://wenfang.dev/eval" />
</svelte:head>

<div class="eval">
	<div class="mx-auto max-w-7xl px-6 pt-14 pb-16 md:px-14">
		<GateStage {summary} {selectedId} onselect={(id) => (selectedId = id)} />

		<section class="mt-18" aria-live="polite">
			{#key selectedId}
				<GateDetail {summary} {answers} {selectedId} />
			{/key}
		</section>

		<footer class="mt-18 max-w-[62em] text-sm text-surface-400">
			{summary.questions.length} questions, {summary.runs} runs each, recorded once on
			{summary.recordedOn}. A small set with labels we wrote ourselves, so it can catch a bad change
			but cannot prove a good one. The rules were fixed before the candidate ran.
		</footer>
	</div>
</div>

<style>
	.eval {
		background:
			radial-gradient(
				ellipse 70% 50% at 12% 30%,
				color-mix(in srgb, var(--color-brand-primary) 10%, transparent),
				transparent 65%
			),
			radial-gradient(
				ellipse 60% 50% at 88% 45%,
				color-mix(in srgb, var(--color-brand-accent) 10%, transparent),
				transparent 65%
			);
	}
</style>
