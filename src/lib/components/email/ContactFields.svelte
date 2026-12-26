<script module lang="ts">
	// The message box under the fields has the same look.
	export const CONTROL =
		'w-full rounded-[10px] border border-surface-600 bg-surface-950 px-3.5 py-2.5 text-base text-surface-50 focus:border-brand-primary focus:outline-2 focus:outline-offset-2 focus:outline-brand-primary aria-invalid:border-orange-400';
</script>

<script lang="ts">
	import { invalidContactFields, trimmed } from '$lib/email/contact';
	import { CONTACT_LIMITS, type ContactField, type EmailContact } from '$lib/types/email';

	type Props = {
		contact: EmailContact;
		labels?: Partial<Record<ContactField, string>>;
		hints?: Partial<Record<ContactField, string>>;
		showErrors: boolean;
		readonly?: boolean;
	};

	let {
		contact = $bindable(),
		labels = {},
		hints = {},
		showErrors,
		readonly = false
	}: Props = $props();

	const uid = $props.id();

	const FIELDS = [
		{
			key: 'name',
			label: 'Your name',
			hint: 'Enter your name.',
			type: 'text',
			autocomplete: 'name'
		},
		{
			key: 'email',
			label: 'Your email',
			hint: 'Enter a valid email address.',
			type: 'email',
			autocomplete: 'email'
		},
		{
			key: 'company',
			label: 'Company or role',
			hint: 'Enter your company or role.',
			type: 'text',
			autocomplete: 'organization'
		},
		{
			key: 'intent',
			label: 'Reason',
			hint: 'Enter the reason.',
			type: 'text',
			autocomplete: 'off'
		}
	] as const;

	const invalid = $derived(showErrors ? invalidContactFields(trimmed(contact)) : []);

	// Takes the focus to the first wrong field. The answer does not depend on showErrors.
	export function focusInvalid(): boolean {
		const [first] = invalidContactFields(trimmed(contact));
		if (first) document.getElementById(`${uid}-${first}`)?.focus();
		return first !== undefined;
	}
</script>

<div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
	{#each FIELDS as field (field.key)}
		<div class="min-w-0">
			<label for="{uid}-{field.key}" class="mb-1.5 block text-sm text-surface-50">
				{labels[field.key] ?? field.label}
			</label>
			<input
				id="{uid}-{field.key}"
				data-testid="contact-{field.key}"
				class={CONTROL}
				type={field.type}
				autocomplete={field.autocomplete}
				maxlength={CONTACT_LIMITS[field.key]}
				required
				{readonly}
				aria-invalid={invalid.includes(field.key)}
				aria-describedby={invalid.includes(field.key) ? `${uid}-${field.key}-error` : undefined}
				value={contact[field.key]}
				oninput={(event) => (contact[field.key] = event.currentTarget.value)}
			/>
			{#if invalid.includes(field.key)}
				<p id="{uid}-{field.key}-error" class="mt-1.5 text-sm text-orange-400">
					{hints[field.key] ?? field.hint}
				</p>
			{/if}
		</div>
	{/each}
</div>
