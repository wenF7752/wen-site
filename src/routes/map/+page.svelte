<script lang="ts">
	import PassageReader from '$lib/components/map/PassageReader.svelte';
	import SearchRanks from '$lib/components/map/SearchRanks.svelte';
	import SkyStage from '$lib/components/map/SkyStage.svelte';
	import UploadDialog from '$lib/components/map/UploadDialog.svelte';
	import mapFile from '$lib/data/star-map.json';
	import { footerText, searchView } from '$lib/map/sky-view';
	import { StarMap } from '$lib/map/star-map.svelte';
	import { QUESTION_MAX_CHARS, type SkyId, type StarMapFile } from '$lib/types/star-map';

	// TypeScript reads the JSON points as `number[]`. The data spec checks the file against the schema.
	const map = new StarMap(mapFile as unknown as StarMapFile);

	const scene = $derived(map.scene);
	const sky = $derived(scene.sky);
	const search = $derived(scene.search);
	const together = $derived(scene.beside !== null);
	const view = $derived(searchView(scene));
	const prompt = $derived(sky.id === 'wen' ? 'Ask about Wen' : 'Ask this document');
	// Any action that replaces the picture drops an upload, after its daily amount is booked. So the
	// controls that do so wait until it ends. `aria-disabled` keeps the focus where it is.
	const uploading = $derived(map.busy === 'document');
	const status = $derived(
		map.notice || (uploading ? 'Making the sky…' : map.busy ? 'Searching…' : '')
	);

	// The field shows the question of the search on screen, or what the visitor typed since. Only the
	// handlers write it, so that an answer or a sample that arrives leaves typed text alone.
	let question = $state(map.scene.search?.question ?? '');
	let lower = $state<HTMLElement>();
	// Holds the height of the lower part while a sample has no stars. Without it the page scrollbar can
	// leave and return, and the new width of the sky then ends the play before it shows.
	let lowerHeight = $state(0);

	let picker = $state<HTMLInputElement>();
	let pasting = $state(false);
	let pasted = $state('');
	let dragDepth = $state(0); // the pointer enters and leaves every element on its way

	// After an action, the field takes the question of a new picture, unless the visitor typed in
	// between. A failed question changes nothing, so its text stays for a retry.
	async function follow(action: () => unknown) {
		const typed = question;
		const { sky, search } = map.scene;
		await action();
		const now = map.scene;
		if (question !== typed || (now.sky === sky && now.search === search)) return;
		question = now.search?.question ?? '';
	}

	function open(id: SkyId) {
		if (uploading) return;
		lowerHeight = lower?.offsetHeight ?? 0;
		// Emptied at the click, so that what is typed while a sample loads outlives its stars.
		if (id !== sky.id) question = '';
		follow(() => map.open(id));
	}

	function take(source: File | string) {
		if (!uploading) map.choose(source);
	}

	function pickFile(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		// Without this, the same file cannot be chosen twice.
		event.currentTarget.value = '';
		if (file) take(file);
	}

	// Dragged text stays with the browser, so that it can be dropped into a field.
	const holdsFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;

	function drag(event: DragEvent) {
		if (!holdsFiles(event)) return;
		// Without this the browser opens a dropped file instead.
		event.preventDefault();
		if (event.type === 'dragenter') dragDepth++;
	}

	function drop(event: DragEvent) {
		if (!holdsFiles(event)) return;
		event.preventDefault();
		dragDepth = 0;
		const file = event.dataTransfer?.files[0];
		if (file) take(file);
	}

	function ask(event: SubmitEvent) {
		event.preventDefault();
		if (!uploading) follow(() => map.ask(question));
	}

	function enter(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) {
		if (event.key !== 'Enter' || event.isComposing) return;
		event.preventDefault();
		event.currentTarget.form?.requestSubmit();
	}

	function confirm() {
		pasting = false;
		follow(() => map.confirm());
	}
</script>

<svelte:head>
	<title>Star map | Wen Fang</title>
	<meta
		name="description"
		content="Watch keyword search and vector search look for the same answer on a star map of Wen Fang's work, or drop your own file and see its passages become stars."
	/>
	<link rel="canonical" href="https://wenfang.dev/map" />
</svelte:head>

<svelte:window
	ondragenter={drag}
	ondragover={drag}
	ondragleave={(event) => holdsFiles(event) && dragDepth && dragDepth--}
	ondrop={drop}
/>

<div class="map" class:dragging={dragDepth > 0 && !uploading}>
	<h1 class="sr-only">
		{together ? 'Two skies, one map.' : `${prompt}. Watch two searches look for the answer.`}
	</h1>

	<div class="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 px-6 pt-7 md:px-14 md:pt-11">
		<div
			class="scroller flex flex-wrap gap-x-6 max-md:-mx-6 max-md:basis-[calc(100%+3rem)] max-md:px-6"
			role="group"
			aria-label="Sky"
		>
			{#each map.skies as tab (tab.id)}
				<button
					type="button"
					class="tab max-w-60 truncate"
					aria-pressed={tab.id === sky.id}
					aria-disabled={uploading}
					onclick={() => open(tab.id)}
				>
					{tab.name}
				</button>
			{/each}
		</div>

		<div class="ml-auto flex items-center gap-5">
			<button
				type="button"
				class="quiet"
				aria-expanded={pasting}
				aria-disabled={uploading}
				onclick={() => uploading || (pasting = !pasting)}
			>
				Paste text
			</button>
			<!-- On a narrow screen it floats above the chat button. -->
			<button
				type="button"
				class="min-h-11 rounded-full bg-surface-50 px-5 font-semibold text-surface-950 max-md:fixed max-md:right-6 max-md:bottom-24 max-md:z-20 max-md:size-14 max-md:px-0 max-md:shadow-[0_10px_30px_#000a]"
				aria-label="Drop your own file"
				aria-disabled={uploading}
				onclick={() => uploading || picker?.click()}
			>
				<span class="max-md:hidden">Drop your own file</span>
				<span class="text-3xl md:hidden" aria-hidden="true">+</span>
			</button>
			<input
				bind:this={picker}
				type="file"
				accept=".txt,.md,.markdown,.pdf"
				onchange={pickFile}
				hidden
			/>
		</div>

		{#if pasting}
			<form
				class="mt-3 flex basis-full flex-col items-start gap-3"
				onsubmit={(event) => {
					event.preventDefault();
					take(pasted);
				}}
			>
				<textarea
					class="w-full rounded-xl border border-surface-700 bg-surface-900 p-4 text-surface-50 focus:border-brand-sky"
					rows="6"
					aria-label="Text to turn into stars"
					placeholder="Paste text here"
					bind:value={pasted}
					{@attach (node) => node.focus()}
				></textarea>
				<button type="submit" class="btn btn-outline" aria-disabled={uploading}>
					Use this text
				</button>
			</form>
		{/if}
	</div>

	<!-- Above the sky, which starts a little under the last row. -->
	<div class="relative z-3 mx-auto max-w-7xl px-6 pt-5 md:px-14">
		{#if together}
			<p class="headline py-2.5">{sky.name} meets Wen's work</p>
		{:else}
			<form
				class="flex items-end gap-4 border-b border-white/15 focus-within:border-brand-sky"
				onsubmit={ask}
			>
				<div class="field headline" class:long={question.length > 42} data-value={question}>
					<textarea
						rows="1"
						aria-label="Your question"
						maxlength={QUESTION_MAX_CHARS}
						autocomplete="off"
						placeholder={prompt}
						bind:value={question}
						onkeydown={enter}
					></textarea>
				</div>
				<button
					type="submit"
					class="mb-3 grid size-13 flex-none place-items-center rounded-full bg-surface-50 text-surface-950 transition-transform hover:scale-108 active:scale-94 motion-reduce:transition-none"
					aria-label="Search"
					aria-disabled={uploading}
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
						aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg
					>
				</button>
			</form>
		{/if}

		<div class="mt-2 flex flex-wrap items-center gap-x-6 text-sm">
			{#if !together}
				<div
					class="scroller flex min-w-0 flex-wrap gap-x-6 max-md:-mx-6 max-md:basis-[calc(100%+3rem)] max-md:px-6"
					role="group"
					aria-label="Example questions"
				>
					{#each sky.searches as example (example.question)}
						<button
							type="button"
							class="quiet text-left"
							aria-pressed={example === search}
							aria-disabled={uploading}
							onclick={() => uploading || follow(() => map.play(example))}
						>
							{example.question}
						</button>
					{/each}
				</div>
			{/if}
			{#if sky.id !== 'wen' && sky.stars.length}
				<button
					type="button"
					class="ml-auto min-h-11 text-base font-semibold text-[#34d399]"
					aria-disabled={uploading}
					onclick={() => uploading || follow(() => map.toggleTogether())}
				>
					{together ? 'Take them apart' : "Place it next to Wen's work"}
				</button>
			{/if}
		</div>

		<p class="text-sm {map.notice ? 'text-orange-400' : 'text-surface-400'}" role="status">
			{status}
		</p>
	</div>

	<div class="-mt-2 md:-mt-5">
		<SkyStage {scene} bind:phase={map.phase} onselect={(id) => map.pick(id)} />
	</div>

	<!-- `flow-root` keeps the margins of the children inside the height that is held. -->
	<div
		bind:this={lower}
		class="flow-root"
		style:min-height={sky.stars.length ? null : `${lowerHeight}px`}
	>
		<!-- A sample that still loads has no stars to tell about. -->
		{#if sky.stars.length}
			<div class="mx-auto max-w-7xl px-6 pb-18 md:px-14">
				<SearchRanks
					{view}
					phase={map.phase}
					mode={scene.mode}
					onmode={(mode) => map.setMode(mode)}
				/>
				<PassageReader {view} selectedId={scene.selectedId} onselect={(id) => map.pick(id)} />
				<footer class="mt-16 max-w-[64em] text-sm text-surface-400">
					{footerText(sky, map.recordedOn)}
				</footer>
			</div>
		{/if}
	</div>
</div>

<UploadDialog pending={map.pending} onconfirm={confirm} oncancel={() => map.cancel()} />

<style>
	button {
		cursor: pointer;
	}

	button:focus-visible {
		outline: 2px solid var(--color-brand-sky);
		outline-offset: 3px;
	}

	button[aria-disabled='true'] {
		cursor: default;
		opacity: 0.4;
	}

	.tab,
	.quiet {
		min-height: 44px;
	}

	.tab {
		font-weight: 600;
	}

	.tab[aria-pressed='true'],
	.tab:hover,
	.quiet[aria-pressed='true'],
	.quiet:hover {
		color: var(--color-surface-50);
	}

	.tab[aria-pressed='true'] {
		box-shadow: inset 0 -2px var(--color-surface-50);
	}

	.headline {
		color: var(--color-surface-50);
		font-size: clamp(28px, 4vw, 54px);
		font-weight: 800;
		line-height: 1.12;
		letter-spacing: -0.035em;
		overflow-wrap: anywhere;
	}

	/* The hidden copy of the text gives the field its height. */
	.field {
		display: grid;
		flex: 1;
		min-width: 0;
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
		/* Forced colours paint it, and elsewhere the line under the form marks the focus. */
		outline: 2px solid transparent;
	}

	.field textarea::placeholder {
		color: var(--color-surface-500);
	}

	/* The sky has no drag state of its own. */
	.dragging :global(.sky)::before {
		background:
			radial-gradient(ellipse 60% 70% at 50% 50%, #10b98155, transparent 72%),
			var(--color-surface-950);
	}

	.dragging :global(.star) {
		opacity: 0.25;
	}

	@media (min-width: 768px) {
		.field.long {
			font-size: clamp(26px, 3.1vw, 42px);
		}
	}

	@media (max-width: 767px) {
		.scroller {
			flex-wrap: nowrap;
			overflow-x: auto;
			scrollbar-width: none;
		}

		.scroller button {
			flex: none;
			/* The row clips anything outside a button. */
			outline-offset: -2px;
		}
	}
</style>
