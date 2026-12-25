<script lang="ts">
	import { passageCount } from '$lib/map/sky-view';
	import type { PendingDocument } from '$lib/map/star-map.svelte';

	type Props = { pending: PendingDocument | null; onconfirm: () => void; oncancel: () => void };

	let { pending, onconfirm, oncancel }: Props = $props();

	const uid = $props.id();
	let dialog = $state<HTMLDialogElement>();

	$effect(() => {
		if (!pending) dialog?.close();
		else if (!dialog?.open) dialog?.showModal();
	});
</script>

<!-- Escape closes the dialog by itself, and `close` then reports the cancel. -->
<dialog
	bind:this={dialog}
	class="m-auto"
	aria-labelledby="{uid}-name"
	aria-describedby="{uid}-text"
	onclose={() => pending && !dialog?.open && oncancel()}
>
	{#if pending}
		<h2 id="{uid}-name">{pending.name}</h2>
		<div id="{uid}-text" class="mt-2.5 mb-6 space-y-2">
			{#if pending.total > pending.passages.length}
				<p>{pending.total} passages. The first {pending.passages.length} become stars.</p>
			{/if}
			<p>
				{passageCount(pending.passages.length)}. The text goes to OpenAI to be turned into numbers.
				This site does not store it. Leave out anything confidential.
			</p>
		</div>
		<div class="flex flex-wrap gap-3">
			<button type="button" class="bg-surface-50 text-surface-950" onclick={onconfirm}>
				Make the sky
			</button>
			<button type="button" class="text-surface-50" onclick={oncancel}>Cancel</button>
		</div>
	{/if}
</dialog>

<style>
	dialog {
		width: min(440px, calc(100vw - 40px));
		padding: 28px;
		border-radius: 22px;
		background: var(--color-surface-900);
		color: var(--color-fg-secondary);
		box-shadow: 0 30px 90px #000;
	}

	dialog::backdrop {
		background: #030712b8;
	}

	h2 {
		font-size: 26px;
		overflow-wrap: anywhere;
	}

	button {
		min-height: 48px;
		padding: 0 22px;
		border-radius: 24px;
		font-weight: 600;
		cursor: pointer;
	}

	button:focus-visible {
		outline: 2px solid var(--color-brand-sky);
		outline-offset: 3px;
	}
</style>
