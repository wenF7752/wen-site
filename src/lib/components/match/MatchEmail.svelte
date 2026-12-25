<script lang="ts">
	import { tick } from 'svelte';
	import { buildDraft, type RunView } from '$lib/match/run-view';
	import { matchEmailSchema } from '$lib/types/match';
	import Button from '../ui/Button.svelte';

	type Props = { view: RunView };

	let { view }: Props = $props();

	const uid = $props.id();

	const FIELDS = [
		{ key: 'name', label: 'Your name', type: 'text', autocomplete: 'name', max: 100 },
		{ key: 'email', label: 'Your email', type: 'email', autocomplete: 'email', max: 100 },
		{ key: 'company', label: 'Company', type: 'text', autocomplete: 'organization', max: 100 },
		{ key: 'intent', label: 'Role you are hiring for', type: 'text', autocomplete: 'off', max: 500 }
	] as const;

	const HINTS: Record<string, string> = {
		name: 'Enter your name.',
		email: 'Enter a valid email address.',
		company: 'Enter your company.',
		intent: 'Enter the role.',
		body: 'Write a message of at least 20 characters, in English.'
	};

	const NOT_CONFIRMED = 'The send could not be confirmed. Please try again.';

	const CONTROL =
		'w-full rounded-lg border border-surface-600 bg-surface-950 px-3.5 py-2.5 text-base text-surface-50 focus:border-brand-primary focus:outline-2 focus:outline-brand-primary aria-invalid:border-orange-400';

	let open = $state(false);
	let contact = $state({ name: '', email: '', company: '', intent: '' });
	// The draft follows the name and company until the visitor edits it.
	let editedBody = $state<string | null>(null);
	const body = $derived(editedBody ?? buildDraft(view, contact));
	let status = $state<'idle' | 'sending' | 'sent'>('idle');
	let tried = $state(false);
	let failure = $state('');

	const request = $derived(
		matchEmailSchema.safeParse({
			name: contact.name.trim(),
			email: contact.email.trim(),
			company: contact.company.trim(),
			intent: contact.intent.trim(),
			body
		})
	);
	const invalid = $derived(
		tried ? (request.error?.issues.map((issue) => String(issue.path[0])) ?? []) : []
	);

	// Only the click on "Approve and send" calls this, so no email leaves without it.
	async function send() {
		if (status !== 'idle') return;
		tried = true;
		failure = '';
		if (!request.success) {
			await tick();
			document.getElementById(`${uid}-${String(request.error?.issues[0].path[0])}`)?.focus();
			return;
		}
		status = 'sending';
		try {
			const response = await fetch('/api/match/email', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(request.data)
			});
			if (response.ok) {
				status = 'sent';
				return;
			}
			const { message } = await response.json();
			failure = message ?? NOT_CONFIRMED;
		} catch {
			// The mail service drops a repeat of the same draft, so trying again is safe.
			failure = NOT_CONFIRMED;
		}
		status = 'idle';
	}
</script>

{#snippet hint(key: string)}
	{#if invalid.includes(key)}
		<p id="{uid}-{key}-error" class="mt-1.5 text-sm text-orange-400">{HINTS[key]}</p>
	{/if}
{/snippet}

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
		<div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
			{#each FIELDS as field (field.key)}
				<div class="min-w-0">
					<label for="{uid}-{field.key}" class="mb-1.5 block text-sm text-surface-50">
						{field.label}
					</label>
					<input
						id="{uid}-{field.key}"
						class={CONTROL}
						type={field.type}
						autocomplete={field.autocomplete}
						maxlength={field.max}
						required
						readonly={status !== 'idle'}
						aria-invalid={invalid.includes(field.key)}
						aria-describedby={invalid.includes(field.key) ? `${uid}-${field.key}-error` : undefined}
						value={contact[field.key]}
						oninput={(event) => (contact[field.key] = event.currentTarget.value)}
					/>
					{@render hint(field.key)}
				</div>
			{/each}
		</div>

		<label for="{uid}-body" class="mt-4 mb-1.5 block text-sm text-surface-50">Message</label>
		<textarea
			id="{uid}-body"
			class="{CONTROL} resize-y leading-relaxed"
			rows="12"
			maxlength="4000"
			required
			readonly={status !== 'idle'}
			aria-invalid={invalid.includes('body')}
			aria-describedby={invalid.includes('body') ? `${uid}-body-error` : undefined}
			bind:value={() => body, (value) => (editedBody = value)}
		></textarea>
		{@render hint('body')}

		<div class="mt-4 flex flex-wrap items-center gap-4">
			<!-- aria-disabled keeps the focus on the button while the email is sent. -->
			<Button type="button" aria-disabled={status !== 'idle'} onclick={send}>
				{status === 'idle' ? 'Approve and send' : status === 'sending' ? 'Sending...' : 'Sent'}
			</Button>
			<p role="status" class="text-[15px] text-surface-50">
				{status === 'sent' ? 'Your email is on its way to Wen.' : ''}
			</p>
			<p role="alert" class="text-[15px] text-orange-400">{failure}</p>
		</div>
	</form>
</section>
