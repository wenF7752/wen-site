<script lang="ts">
	import type { VersionId } from '$lib/eval/gate-view';
	import type {
		EvalAnswer,
		EvalGateAnswers,
		EvalGateSummary,
		RejectCause
	} from '$lib/types/eval-gate';
	import type { Verdict } from '$lib/types/match';

	type Props = { summary: EvalGateSummary; answers: EvalGateAnswers; selectedId: string };

	let { summary, answers, selectedId }: Props = $props();

	const VERSIONS: VersionId[] = ['live', 'candidate'];
	// The words the judge is given for each verdict.
	const MEANINGS: Record<Verdict, string> = {
		holds: 'job or project work shows it',
		thin: 'only a list or a small project shows it',
		breaks: 'nothing shows it'
	};
	const REJECTIONS: Record<RejectCause, string> = {
		'not-found': 'the knowledge base does not hold this text',
		'too-short': 'it is real text, but under 4 words or 20 characters, too short to prove anything',
		'wrong-source': 'it is real text, but not in the excerpt the model named'
	};

	const index = $derived(summary.questions.findIndex(({ id }) => id === selectedId));
	const question = $derived(summary.questions[index]);

	// Null until the visitor picks a run. The page remounts this component for another question.
	let picked = $state<Record<VersionId, number | null>>({ live: null, candidate: null });

	const isRight = ({ verdict }: EvalAnswer) => verdict === question.expected;
	const firstWrong = (runs: EvalAnswer[]) =>
		Math.max(
			0,
			runs.findIndex((answer) => !isRight(answer))
		);
</script>

<div class="@container">
	<h2 class="text-[clamp(26px,3.4vw,42px)] leading-[1.12] tracking-[-0.02em] text-balance">
		{question.label}
	</h2>
	<p class="mt-2.5 mb-8 text-fg-secondary">
		Right answer: <span class="font-mono text-[15px] font-medium">{question.expected}</span>,
		{MEANINGS[question.expected]}.
	</p>

	<div class="grid gap-9 @min-[45rem]:grid-cols-2 @min-[45rem]:gap-14">
		{#each VERSIONS as version (version)}
			{@const { model, right } = summary.versions[version]}
			{@const runs = answers[selectedId][version]}
			{@const run = picked[version] ?? firstWrong(runs)}
			{@const answer = runs[run]}
			<div class="min-w-0 break-words">
				<h3 class="mb-2.5 text-base">{model}, right in {right[index]} of {summary.runs}</h3>
				<div class="mb-3.5 -ml-3 flex flex-wrap gap-1" role="group" aria-label="{model} runs">
					{#each runs as result, i (i)}
						<button
							type="button"
							class="grid h-11 w-11 cursor-pointer place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-brand-sky"
							aria-pressed={i === run}
							aria-label="Run {i + 1}: {result.verdict ?? 'no verdict'}, {isRight(result)
								? 'right'
								: 'wrong'}"
							onclick={() => (picked[version] = i)}
						>
							<!-- The colour carries the result, so forced colours must not replace it. -->
							<span
								class={[
									'h-[18px] w-[18px] rounded-full forced-color-adjust-none',
									isRight(result) ? 'bg-brand-primary' : 'bg-orange-400',
									i === run &&
										'outline-2 outline-offset-4 outline-surface-50 forced-colors:outline-[CanvasText]'
								]}
							></span>
						</button>
					{/each}
				</div>

				<p
					class="font-mono text-[15px] font-medium {isRight(answer)
						? 'text-brand-primary'
						: 'text-orange-400'}"
				>
					{answer.verdict ?? 'no verdict'}
				</p>
				{#if answer.quote}
					<blockquote class="my-2 text-[19px] leading-[1.45] text-pretty text-surface-50">
						<q>{answer.quote}</q>
					</blockquote>
				{:else if answer.rejected}
					<blockquote class="my-2 text-[19px] leading-[1.45] text-pretty text-fg-secondary">
						<q>{answer.rejected.quote}</q>
					</blockquote>
					<p class="mb-2 text-surface-50">
						The code did not accept this quote: {REJECTIONS[answer.rejected.cause]}.
					</p>
				{:else}
					<p class="my-2 text-[19px] leading-[1.45] text-surface-50">No quote given.</p>
				{/if}
				<p class="text-fg-secondary">{answer.reason}</p>
			</div>
		{/each}
	</div>
</div>
