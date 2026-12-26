<script module lang="ts">
	// True once the page has loaded. Only a field that starts before that can hold a text that was
	// typed before the scripts ran.
	let loaded = false;
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate } from '$app/navigation';

	type Props = {
		value: string;
		label: string;
		placeholder: string;
		maxlength: number;
		submitLabel: string;
		size: 'display' | 'compact';
		onsubmit: (text: string) => void;
		disabled?: boolean;
		onstop?: () => void; // while present and the box is empty, the button is "Stop"
	};

	let {
		value = $bindable(),
		label,
		placeholder,
		maxlength,
		submitLabel,
		size,
		onsubmit,
		disabled = false,
		onstop
	}: Props = $props();

	const stop = $derived(value.trim() ? undefined : onstop);

	function submit() {
		if (!disabled) onsubmit(value);
	}

	function enter(event: KeyboardEvent) {
		// Enter also confirms the text of an input method.
		if (event.key !== 'Enter' || event.isComposing) return;
		if (event.shiftKey && size === 'compact') return;
		event.preventDefault();
		submit();
	}

	// Before the scripts run, Enter only adds a line break. So a text that ends in one while the page
	// loads was sent. In a field that is drawn later, it is unsent text.
	onMount(() => {
		if (loaded || !value.endsWith('\n')) return;
		value = value.trimEnd();
		submit();
	});

	// SvelteKit calls this after the first fields of the page have mounted.
	afterNavigate(() => {
		loaded = true;
	});

	function press(event: MouseEvent) {
		if (!stop) submit();
		// The second click of a double click on "Send" lands on "Stop". A key press counts no clicks.
		else if (event.detail < 2) stop();
	}
</script>

<!-- No form and no submit button: the browser must not send, and lose, text before the scripts run. -->
<div class="flex items-end gap-4 border-b border-white/15 focus-within:border-brand-primary">
	<div class="field {size}" class:long={size === 'display' && value.length > 42} data-value={value}>
		<textarea
			rows="1"
			aria-label={label}
			{maxlength}
			autocomplete="off"
			{placeholder}
			bind:value
			onkeydown={enter}
		></textarea>
	</div>
	<button
		type="button"
		class="grid flex-none place-items-center rounded-full bg-surface-50 text-surface-950 transition-transform hover:scale-108 active:scale-94 motion-reduce:transition-none {size ===
		'display'
			? 'mb-3 size-13'
			: 'mb-px size-11'}"
		aria-label={stop ? 'Stop' : submitLabel}
		aria-disabled={disabled}
		onclick={press}
	>
		<svg
			width="22"
			height="22"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2.6"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			{#if stop}
				<rect x="6" y="6" width="12" height="12" fill="currentColor" />
			{:else}
				<path d="M12 19V5M5 12l7-7 7 7" />
			{/if}
		</svg>
	</button>
</div>

<style>
	button {
		cursor: pointer;
	}

	button:focus-visible {
		outline: 2px solid var(--color-brand-primary);
		outline-offset: 3px;
	}

	button[aria-disabled='true'] {
		cursor: default;
		opacity: 0.4;
	}

	/* The hidden copy of the text gives the field its height. */
	.field {
		display: grid;
		flex: 1;
		min-width: 0;
		color: var(--color-surface-50);
		overflow-wrap: anywhere;
	}

	.field.display {
		font-size: clamp(28px, 4vw, 54px);
		font-weight: 800;
		line-height: 1.12;
		letter-spacing: -0.035em;
	}

	/* The cap keeps a long draft from pushing what is above the field out of its window. */
	.field.compact {
		max-height: 142px;
		overflow-y: auto;
		font-size: 16px;
		line-height: 1.5;
	}

	.field::after,
	.field textarea {
		grid-area: 1 / 1;
		min-width: 0;
		padding: 10px 0 12px;
	}

	.field::after {
		content: attr(data-value) ' ';
		visibility: hidden;
		white-space: pre-wrap;
	}

	.field textarea {
		overflow: hidden;
		resize: none;
		/* Forced colours paint it, and elsewhere the line under the field marks the focus. */
		outline: 2px solid transparent;
	}

	.field textarea::placeholder {
		color: var(--color-surface-400);
	}

	@media (min-width: 768px) {
		.field.long {
			font-size: clamp(26px, 3.1vw, 42px);
		}
	}
</style>
