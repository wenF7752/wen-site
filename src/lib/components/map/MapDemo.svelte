<script lang="ts">
	import SearchRanks from '$lib/components/map/SearchRanks.svelte';
	import SkyStage from '$lib/components/map/SkyStage.svelte';
	// Wen's recording only. The samples and the vector files stay out of the homepage.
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

<div class="mx-auto max-w-7xl px-6 md:px-14">
	<p class="text-[clamp(22px,2.6vw,34px)] leading-tight font-bold text-balance text-surface-50">
		{search.question}
	</p>
</div>
<SkyStage {scene} bind:phase />
<div class="mx-auto max-w-7xl px-6 md:px-14">
	<SearchRanks {view} {phase} mode={scene.mode} />
</div>
