<script lang="ts">
	import { reveal } from '$lib/actions/reveal';
	import SearchRanks from '$lib/components/map/SearchRanks.svelte';
	import SkyStage from '$lib/components/map/SkyStage.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	// Wen's recording only. The samples and the vector files stay out of the homepage bundle.
	import mapFile from '$lib/data/star-map.json';
	import { searchView, starId, type Phase, type Scene } from '$lib/map/sky-view';
	import type { StarMapFile } from '$lib/types/star-map';

	// TypeScript reads the JSON points as `number[]`. The data spec checks the file against the schema.
	const { wen } = mapFile as unknown as StarMapFile;
	const search = wen.searches[0];
	const scene: Scene = {
		sky: wen,
		search,
		beside: null,
		mode: 'merged',
		selectedId: starId(wen.id, search.cited ?? search.hits[0].star)
	};
	const view = searchView(scene);

	let phase = $state<Phase>('asked'); // the stage moves it forward
</script>

<section id="map" class="relative py-24 md:py-32" aria-label="Star map">
	<div class="reveal motion-reduce:transition-none" use:reveal>
		<div class="mx-auto max-w-7xl px-6">
			<h2
				class="text-[clamp(26px,4.6vw,60px)] leading-[1.1] font-extrabold tracking-[-0.035em] text-balance text-surface-50"
			>
				{search.question}
			</h2>
		</div>
		<SkyStage {scene} bind:phase />
		<div class="mx-auto max-w-7xl px-6">
			<SearchRanks {view} {phase} mode={scene.mode} />
			<div class="mt-9">
				<Button href="/map">Ask your own question</Button>
			</div>
		</div>
	</div>
</section>
