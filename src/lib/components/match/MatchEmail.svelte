<script lang="ts">
	import { tick } from 'svelte';
	import { invalidContactFields, isBodyValid, trimmed } from '$lib/email/contact';
	import { buildDraft, type RunView } from '$lib/match/run-view';
	import type { EmailContact } from '$lib/types/email';
	import ContactFields, { CONTROL } from '../email/ContactFields.svelte';
	import Button from '../ui/Button.svelte';

	type Props = { view: RunView };

	let { view }: Props = $props();

	const uid = $props.id();

	const LABELS = { company: 'Company', intent: 'Role you are hiring for' };
	const HINTS = { company: 'Enter your company.', intent: 'Enter the role.' };

	const NOT_CONFIRMED = 'The send could not be confirmed. Please try again.';
	// A little above the 60 seconds that a route may take.
	const REQUEST_LIMIT_MS = 65_000;

	let open = $state(false);
	let contact = $state<EmailContact>({ name: '', email: '', company: '', intent: '' });
	let fields = $state<ContactFields>();
	// The draft follows the name and company until the visitor edits it.
	let editedBody = $state<string | null>(null);
	const body = $derived(editedBody ?? buildDraft(view, contact));
	let status = $state<'idle' | 'sending' | 'sent'>('idle');
	let tried = $state(false);
	let failure = $state('');
	let confirmation = $state('');

	const bodyInvalid = $derived(tried && !isBodyValid(body));

	// Only the click on "Approve and send" calls this, so no email leaves without it.
	async function send() {
		if (status !== 'idle') return;
		tried = true;
		failure = '';
		const sender = trimmed(contact);
		if (invalidContactFields(sender).length || !isBodyValid(body)) {
			await tick();
			if (!fields?.focusInvalid()) document.getElementById(`${uid}-body`)?.focus();
			return;
		}
		status = 'sending';
		try {
			const response = await fetch('/api/match/email', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ ...sender, body: body.trim() }),
				signal: AbortSignal.timeout(REQUEST_LIMIT_MS)
			});
			const { message } = await response.json();
			if (response.ok) {
				status = 'sent';
				confirmation = message ?? 'Your email is on its way to Wen.';
				return;
			}
			failure = message ?? NOT_CONFIRMED;
		} catch {
			// The mail service drops a repeat of the same draft, so trying again is safe.
			failure = NOT_CONFIRMED;
		}
		status = 'idle';
	}
</script>

<section class="rounded-xl border border-white/10 bg-surface-900 p-6" aria-labelledby="{uid}-title">
	<div class="flex flex-wrap items-center justify-between gap-5">
		<div class="min-w-0 flex-1 basis-80">
			<h2 id="{uid}-title" class="text-xl md:text-xl">
				The agent stopped here. The next step is yours.
			</h2>
			<p class="mt-1.5 text-[15px] leading-normal text-fg-secondary">
				It can draft an email to Wen with these findings. Nothing is sent until you approve it.
			</p>
		</div>
		<Button
			variant="outline"
			type="button"
			aria-expanded={open}
			aria-controls="{uid}-panel"
			onclick={() => (open = !open)}
		>
			{open ? 'Close the draft' : 'Review the draft'}
		</Button>
	</div>

	<!-- No submit button: Enter in a field must not send the email. -->
	<form
		id="{uid}-panel"
		class="mt-6 border-t border-white/[0.08] pt-6"
		hidden={!open}
		novalidate
		onsubmit={(event) => event.preventDefault()}
	>
		<ContactFields
			bind:this={fields}
			bind:contact
			labels={LABELS}
			hints={HINTS}
			showErrors={tried}
			readonly={status !== 'idle'}
		/>

		<label for="{uid}-body" class="mt-4 mb-1.5 block text-sm text-surface-50">Message</label>
		<textarea
			id="{uid}-body"
			class="{CONTROL} resize-y leading-relaxed"
			rows="12"
			maxlength="4000"
			required
			readonly={status !== 'idle'}
			aria-invalid={bodyInvalid}
			aria-describedby={bodyInvalid ? `${uid}-body-error` : undefined}
			bind:value={() => body, (value) => (editedBody = value)}
		></textarea>
		{#if bodyInvalid}
			<p id="{uid}-body-error" class="mt-1.5 text-sm text-orange-400">
				Write a message of at least 20 characters, in English.
			</p>
		{/if}

		<div class="mt-4 flex flex-wrap items-center gap-4">
			<!-- aria-disabled keeps the focus on the button while the email is sent. -->
			<Button type="button" aria-disabled={status !== 'idle'} onclick={send}>
				{status === 'idle' ? 'Approve and send' : status === 'sending' ? 'Sending...' : 'Sent'}
			</Button>
			<p role="status" class="text-[15px] text-surface-50">
				{confirmation}
			</p>
			<p role="alert" class="text-[15px] text-orange-400">{failure}</p>
		</div>
	</form>
</section>
