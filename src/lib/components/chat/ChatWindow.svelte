<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { getChat } from '$lib/chat/chat.svelte';
	import { CHAT_QUESTION_MAX_CHARS } from '$lib/types/chat';
	import QuestionField from '../ui/QuestionField.svelte';

	const chat = getChat();
	const uid = $props.id();

	const busy = $derived((chat.conversation?.status ?? 'idle') !== 'idle');

	const ICON_BUTTON =
		'grid size-11 cursor-pointer place-items-center rounded-[10px] text-surface-400 transition-colors hover:text-brand-primary motion-reduce:transition-none';

	let popover: HTMLDivElement;
	let field: HTMLDivElement;
	let retryBlocked = $state(false);

	const focusBox = () => field.querySelector('textarea')?.focus();

	// The browser may have opened the window before the scripts ran, and then no toggle event follows.
	onMount(() => {
		if ('popover' in popover && popover.matches(':popover-open')) focusBox();
	});

	async function email() {
		chat.openEmail();
		await tick();
		// The card may be above the questions that came after it.
		popover.querySelector('[data-email-card]')?.scrollIntoView({ block: 'nearest' });
	}

	function ask(question: string) {
		chat.submit(question);
		// The button that asked goes away with the next render.
		focusBox();
	}

	function retry() {
		if (chat.retry()) return;
		retryBlocked = true;
		// The button goes away with the next render.
		focusBox();
	}
</script>

{#snippet icon(paths: string, size = 20)}
	<svg
		width={size}
		height={size}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d={paths} />
	</svg>
{/snippet}

<button
	type="button"
	popovertarget="chat"
	aria-label="Open chat"
	class="fixed right-6 bottom-6 z-40 grid size-14 cursor-pointer place-items-center rounded-full bg-brand-primary text-surface-950 transition-colors hover:bg-brand-primary/85 motion-reduce:transition-none"
>
	{@render icon('M7.9 20A9 9 0 1 0 4 16.1L2 22Z', 24)}
</button>

<div
	bind:this={popover}
	id="chat"
	popover
	role="dialog"
	aria-labelledby="{uid}-title"
	class="window"
	{@attach chat.window}
	ontoggle={(event) => event.newState === 'open' && focusBox()}
>
	<header class="flex flex-none items-center gap-1 border-b border-white/10 py-2.5 pr-2.5 pl-5">
		<h2 id="{uid}-title" class="mr-auto text-[17px] tracking-normal">Ask about Wen</h2>
		<button
			type="button"
			class={ICON_BUTTON}
			aria-label="Email Wen"
			title="Email Wen"
			onclick={email}
		>
			{@render icon(
				'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM22 7l-9 5.7a2 2 0 0 1-2 0L2 7'
			)}
		</button>
		<button
			type="button"
			class={ICON_BUTTON}
			aria-label="New chat"
			title="New chat"
			onclick={() => chat.clear()}
		>
			{@render icon('M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2ZM12 7v6M9 10h6')}
		</button>
		<button
			type="button"
			class={ICON_BUTTON}
			popovertarget="chat"
			popovertargetaction="hide"
			aria-label="Close chat"
			title="Close chat"
		>
			{@render icon('M18 6 6 18M6 6l12 12')}
		</button>
	</header>

	{#if chat.conversation}
		<!-- Chat has loaded this module already, so it is here at once. -->
		{#await import('./ChatThread.svelte') then { default: ChatThread }}
			<ChatThread conversation={chat.conversation} onsource={() => chat.close()} onask={ask} />
		{/await}
	{:else}
		<div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-base">
			{#if chat.waiting}
				<p
					class="ml-auto w-fit max-w-[85%] rounded-[10px] bg-white/6 px-3.5 py-2 wrap-break-word whitespace-pre-wrap text-surface-50"
				>
					{chat.waiting}
				</p>
			{/if}
			{#if chat.failed}
				<p role="alert" class="text-orange-400">
					{retryBlocked
						? 'Copy your question and reload the page yourself.'
						: 'The chat could not load. Try again reloads this page.'}
				</p>
				{#if !retryBlocked}
					<button type="button" class="btn btn-outline" onclick={retry}>Try again</button>
				{/if}
			{:else if chat.waiting}
				<p
					data-busy="true"
					aria-hidden="true"
					class="animate-pulse text-2xl leading-none text-surface-400 motion-reduce:animate-none"
				>
					•••
				</p>
			{/if}
		</div>
	{/if}

	<p aria-live="polite" class="sr-only">{chat.conversation?.announcement}</p>

	<div bind:this={field} class="flex-none px-5 pt-2 pb-4">
		<QuestionField
			bind:value={chat.text}
			label="Ask about Wen's work"
			placeholder="Ask about Wen's work"
			maxlength={CHAT_QUESTION_MAX_CHARS}
			submitLabel="Send message"
			size="compact"
			onsubmit={() => chat.submit()}
			onstop={busy ? () => chat.conversation?.stop() : undefined}
		/>
	</div>
</div>

<style>
	.window {
		inset: auto 24px 24px auto;
		width: 440px;
		height: min(680px, 100dvh - 48px);
		margin: 0;
		padding: 0;
		overflow: hidden;
		border: 1px solid rgb(255 255 255 / 10%);
		border-radius: 20px;
		background: var(--color-surface-900);
		color: var(--color-fg-secondary);
	}

	/* A display on the closed popover would show it. */
	.window:popover-open {
		display: flex;
		flex-direction: column;
	}

	@media (max-width: 639px) {
		.window {
			inset: 0;
			width: 100%;
			height: 100dvh;
			max-width: 100%;
			max-height: 100%;
			border: 0;
			border-radius: 0;
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.window:popover-open {
			transition:
				opacity 180ms,
				translate 180ms;
		}

		@starting-style {
			.window:popover-open {
				opacity: 0;
				translate: 0 8px;
			}
		}
	}
</style>
