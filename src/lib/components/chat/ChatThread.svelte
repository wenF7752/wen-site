<script lang="ts">
	import { untrack } from 'svelte';
	import {
		CUT_AT_LIMIT,
		type Conversation,
		type ThreadMessage
	} from '$lib/chat/conversation.svelte';
	import { followEnd } from '$lib/chat/follow';
	import { WELCOME_QUESTIONS } from '$lib/chat/questions';
	import { CATEGORY_LABELS, SECTION_MAP, type ConfidenceLevel } from '$lib/types/chat';
	import EmailCard from './EmailCard.svelte';
	import MessageText from './MessageText.svelte';

	type Props = {
		conversation: Conversation;
		onsource: () => void;
		onask: (question: string) => void;
	};

	let { conversation, onsource, onask }: Props = $props();

	const CONFIDENCE: Record<ConfidenceLevel, string> = {
		high: 'High confidence',
		medium: 'Medium confidence',
		low: 'Low confidence'
	};
	const SUGGESTION =
		'block min-h-11 w-full cursor-pointer rounded-[10px] border border-white/10 px-3.5 py-2 text-left text-[15px] text-surface-50 transition-colors hover:border-brand-primary motion-reduce:transition-none';

	const email = $derived(conversation.email);
	const emailActive = $derived(email.isOpen);
	// The email card stays below the message that was last when the email began, and later
	// questions go below the card.
	let cardAt = $state(0);
	$effect.pre(() => {
		if (emailActive) cardAt = untrack(() => conversation.messages.length);
	});
	// A new chat leaves the card of a running send, which then stays above the new questions.
	$effect.pre(() => {
		if (cardAt > conversation.messages.length) cardAt = conversation.messages.length;
	});

	let box: HTMLDivElement;

	// A new question shows, also when the visitor had scrolled up.
	$effect(() => {
		if (conversation.messages.length) box.scrollTop = box.scrollHeight;
	});

	function retry() {
		conversation.retry();
		// The button goes away with the broken answer.
		box.focus();
	}
</script>

{#snippet turn(message: ThreadMessage)}
	{#if message.role === 'user'}
		<p
			data-testid="message-user"
			class="ml-auto w-fit max-w-[85%] rounded-[10px] bg-white/6 px-3.5 py-2 wrap-break-word whitespace-pre-wrap text-surface-50"
		>
			{message.text}
		</p>
	{:else}
		{@const last = message.id === conversation.messages.at(-1)?.id}
		{@const running = last && conversation.status !== 'idle'}
		{@const metadata = message.metadata}
		<!-- An answer that only opened the contact form draws nothing. -->
		{#if message.text || message.problem || metadata?.truncated || running}
			<div data-testid="message-assistant">
				{#if message.text}
					<MessageText text={message.text} />
				{:else if running}
					<p
						aria-hidden="true"
						class="animate-pulse text-2xl leading-none text-surface-400 motion-reduce:animate-none"
					>
						•••
					</p>
				{/if}

				{#if message.problem}
					<p class="mt-2 text-orange-400">{message.problem}</p>
					{#if last}
						<button type="button" class="btn btn-outline mt-2" onclick={retry}>Try again</button>
					{/if}
				{:else if !running}
					{#if metadata?.truncated}
						<p class="mt-2 text-orange-400">{CUT_AT_LIMIT}</p>
					{/if}
					{#if metadata && message.text}
						<p class="mt-1 flex flex-wrap items-center gap-x-3 text-[13px] text-surface-400">
							<span>{CONFIDENCE[metadata.confidence]}</span>
							{#if metadata.sources.length}<span>Sources:</span>{/if}
							{#each metadata.sources as source (source)}
								{#if SECTION_MAP[source]}
									<a
										href="/{SECTION_MAP[source]}"
										class="inline-flex min-h-11 min-w-11 items-center justify-center underline underline-offset-4 hover:text-brand-primary"
										onclick={onsource}
									>
										{CATEGORY_LABELS[source]}
									</a>
								{:else}
									<span>{CATEGORY_LABELS[source]}</span>
								{/if}
							{/each}
						</p>
						{#if last && metadata.suggestedFollowUps?.length}
							<div class="mt-2 space-y-2">
								{#each metadata.suggestedFollowUps as question (question)}
									<button type="button" class={SUGGESTION} onclick={() => onask(question)}>
										{question}
									</button>
								{/each}
							</div>
						{/if}
					{/if}
				{/if}
			</div>
		{/if}
	{/if}
{/snippet}

<!-- The tab stop lets the keyboard scroll a thread that holds nothing to focus. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	bind:this={box}
	data-testid="chat-thread"
	data-busy={conversation.status === 'idle' ? undefined : 'true'}
	role="region"
	aria-label="Conversation"
	tabindex="0"
	class="min-h-0 flex-1 overflow-y-auto overscroll-contain text-base focus-visible:-outline-offset-2"
	{@attach followEnd}
>
	<div class="space-y-4 px-5 py-4">
		{#if !conversation.messages.length && email.step === 'closed'}
			<p>Ask about Wen's experience, AI workflow, skills or projects.</p>
			<div class="space-y-2">
				{#each WELCOME_QUESTIONS as question (question)}
					<button type="button" class={SUGGESTION} onclick={() => onask(question)}>
						{question}
					</button>
				{/each}
			</div>
			<button
				type="button"
				class="min-h-11 cursor-pointer text-[15px] underline underline-offset-4 hover:text-brand-primary"
				onclick={() => email.open()}
			>
				Email Wen directly
			</button>
		{/if}

		{#each conversation.messages.slice(0, cardAt) as message (message.id)}
			{@render turn(message)}
		{/each}
		{#if email.step !== 'closed'}
			<EmailCard flow={email} />
		{/if}
		{#each conversation.messages.slice(cardAt) as message (message.id)}
			{@render turn(message)}
		{/each}
	</div>
</div>
