<script lang="ts">
	import { tick } from 'svelte';
	import QuestionField from '$lib/components/ui/QuestionField.svelte';
	import { getChat } from '$lib/chat/chat.svelte';
	import { WELCOME_QUESTIONS } from '$lib/chat/questions';
	import { CHAT_QUESTION_MAX_CHARS } from '$lib/types/chat';

	const chat = getChat();

	let question = $state('');

	// A question typed before the scripts run is sent while the page still starts, and then the
	// layout's chat window is not attached yet. So the chat gets it one step later. The box keeps a
	// text that the chat did not take.
	async function ask(text: string) {
		await tick();
		if (chat.submit(text)) question = '';
	}
</script>

<section class="mx-auto flex min-h-[calc(100svh-64px)] max-w-7xl flex-col px-6 md:px-14">
	<!-- More room below than above puts the content at the optical middle. A visitor who touches the
	     box or a suggestion will ask soon, so the chat thread is fetched then. -->
	<div
		class="my-auto pt-12 pb-[10svh]"
		role="presentation"
		onfocusin={() => chat.preload()}
		onpointerdown={() => chat.preload()}
	>
		<!-- Smaller than the display size of the site, so that wide screens hold it in two lines. -->
		<h1 class="text-[clamp(40px,6vw,84px)] text-balance">
			<span class="block">Wen Fang builds LLM products</span>
			<span class="block">end to end.</span>
		</h1>

		<div class="hero-field mt-10 max-w-4xl md:mt-14">
			<QuestionField
				bind:value={question}
				label="Ask about Wen's work"
				placeholder="Ask about Wen"
				maxlength={CHAT_QUESTION_MAX_CHARS}
				submitLabel="Send message"
				size="display"
				onsubmit={ask}
			/>
		</div>
		<noscript>
			<p class="mt-3 text-[15px] text-surface-400">
				The box needs JavaScript. Write to me@wenfang.dev instead.
			</p>
		</noscript>

		<ul class="mt-4 flex flex-wrap gap-x-8">
			{#each WELCOME_QUESTIONS as suggestion (suggestion)}
				<li>
					<button
						type="button"
						class="min-h-11 cursor-pointer text-left text-[15px] text-surface-400 transition-colors hover:text-brand-primary motion-reduce:transition-none"
						onclick={(event) => {
							// The second click of a double click would stop the first answer and ask again.
							if (event.detail < 2) chat.submit(suggestion);
						}}
					>
						{suggestion}
					</button>
				</li>
			{/each}
		</ul>
	</div>

	<p class="pb-6 text-[13px]">
		<a
			href="mailto:me@wenfang.dev"
			class="inline-flex min-h-11 items-center text-surface-400 transition-colors hover:text-brand-primary motion-reduce:transition-none"
		>
			me@wenfang.dev
		</a>
	</p>
</section>

<style>
	/* Before the scripts run, only the browser can make the box grow, so that the line break of a sent
	   question does not scroll its text out of view. */
	.hero-field :global(textarea) {
		width: 100%;
		field-sizing: content;
	}
</style>
