<script lang="ts">
	import { tick } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import type { EmailFlow } from '$lib/chat/email-flow.svelte';
	import { isBodyValid } from '$lib/email/contact';
	import { BODY_MAX_CHARS, type EmailStageName } from '$lib/types/email';
	import ContactFields, { CONTROL } from '../email/ContactFields.svelte';

	type Props = { flow: EmailFlow };

	let { flow }: Props = $props();

	const uid = $props.id();

	const STAGES: [EmailStageName, string][] = [
		['validate-contact', 'Check your details'],
		['draft-snapshot', 'Check the message length'],
		['safety-check', 'Check the message text'],
		['resend-call', 'Hand it to the mail service'],
		['delivered', 'Accepted for delivery']
	];
	const MARKS = { pending: '·', running: '…', done: '✓', failed: '✕' };

	const drafting = $derived(flow.step === 'drafting');
	const sending = $derived(flow.step === 'sending');
	const stages = $derived(
		STAGES.map(([name, label]) => ({
			name,
			label,
			status: flow.stages.find((stage) => stage.name === name)?.status ?? ('pending' as const)
		}))
	);
	const bodyInvalid = $derived(flow.notice !== '' && !isBodyValid(flow.body));

	let tried = $state(false);
	let fields = $state<ContactFields>();

	// A step can take away the button that had the focus. A focus that is somewhere else stays there.
	// The step itself takes it and not a text box, which would open the keyboard of a phone.
	const takeFocus: Attachment<HTMLElement> = (node) => {
		if (document.activeElement === document.body) node.focus();
	};

	// The card goes away with its button, so the thread takes the focus first.
	function cancel(event: MouseEvent & { currentTarget: HTMLElement }) {
		if (!sending) event.currentTarget.closest<HTMLElement>('[role="region"]')?.focus();
		flow.cancel();
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		tried = true;
		// The errors are drawn first, so that the focused field is read with its message.
		await tick();
		if (!fields?.focusInvalid()) flow.submit();
	}
</script>

<section data-email-card aria-label="Email to Wen" class="space-y-4 border-y border-white/10 py-4">
	{#if flow.step !== 'sent'}
		<p class="text-[15px]">Write to Wen here. Nothing is sent until you approve it.</p>
	{/if}

	{#if flow.step === 'form' || drafting}
		<form data-testid="contact-form" tabindex="-1" novalidate onsubmit={submit} {@attach takeFocus}>
			<ContactFields
				bind:this={fields}
				bind:contact={flow.contact}
				showErrors={tried}
				readonly={drafting}
			/>
			<div class="mt-4 flex flex-wrap gap-3">
				<!-- aria-disabled keeps the focus on the button while the draft is written. -->
				<button
					type="submit"
					data-testid="contact-submit"
					class="btn btn-primary"
					aria-disabled={drafting}
				>
					{drafting ? 'Writing a draft...' : 'Write a draft'}
				</button>
				<button type="button" class="btn btn-outline" onclick={cancel}>Cancel</button>
			</div>
		</form>
	{:else if flow.step === 'review' || sending}
		<div data-testid="email-preview-card" tabindex="-1" {@attach takeFocus}>
			<div class="mb-3 text-[15px] wrap-break-word">
				{#if flow.subject}
					<p class="text-surface-50">{flow.subject}</p>
				{/if}
				<p class="text-surface-400">From {flow.contact.name} ({flow.contact.email})</p>
			</div>
			<label for="{uid}-body" class="mb-1.5 block text-sm text-surface-50">Message</label>
			<textarea
				id="{uid}-body"
				data-testid="email-body-edit"
				class="{CONTROL} resize-y leading-relaxed"
				rows="10"
				maxlength={BODY_MAX_CHARS}
				readonly={sending}
				aria-invalid={bodyInvalid}
				aria-describedby={flow.notice ? `${uid}-notice` : undefined}
				bind:value={flow.body}
			></textarea>
			<div class="mt-3 flex flex-wrap gap-3">
				<button
					type="button"
					data-testid="email-action-send"
					class="btn btn-primary"
					aria-disabled={sending}
					onclick={() => flow.send()}
				>
					{sending ? 'Sending...' : 'Send email'}
				</button>
				<button
					type="button"
					data-testid="email-action-edit"
					class="btn btn-outline"
					aria-disabled={sending}
					onclick={() => flow.edit()}
				>
					Edit details
				</button>
				<button
					type="button"
					data-testid="email-action-cancel"
					class="btn btn-outline"
					aria-disabled={sending}
					onclick={cancel}
				>
					Cancel
				</button>
			</div>
		</div>
	{:else if flow.step === 'sent'}
		<p
			data-testid="email-sent"
			role="alert"
			tabindex="-1"
			class="text-surface-50"
			{@attach takeFocus}
		>
			{flow.sentNote || 'Your email is on its way to Wen.'}
		</p>
	{/if}

	{#if flow.notice}
		<p
			id="{uid}-notice"
			data-testid="email-notice"
			role="alert"
			class="text-[15px] text-orange-400"
		>
			{flow.notice}
		</p>
	{/if}

	{#if flow.stages.length}
		<ul data-testid="email-stage-list" class="text-[13px] text-surface-400">
			{#each stages as stage (stage.name)}
				<li class="flex gap-2" class:text-orange-400={stage.status === 'failed'}>
					<span aria-hidden="true" class="w-4 font-mono">{MARKS[stage.status]}</span>
					{stage.label}
					<span class="sr-only">: {stage.status}</span>
				</li>
			{/each}
		</ul>
	{/if}
</section>
