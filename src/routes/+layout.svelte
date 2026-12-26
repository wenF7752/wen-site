<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import Navbar from '$lib/components/sections/Navbar.svelte';
	import Footer from '$lib/components/sections/Footer.svelte';
	import ChatWindow from '$lib/components/chat/ChatWindow.svelte';
	import { Chat, setChat } from '$lib/chat/chat.svelte';
	import { homepageJsonLd } from '$lib/seo/jsonld';
	import { pageHead, SITE, TWITTER_DESCRIPTION } from '$lib/seo/pages';

	let { children } = $props();

	// The layout stays on a move between pages, so the conversation does too.
	setChat(new Chat());

	const head = $derived(pageHead(page.url.pathname));
</script>

<!-- The one head of the site. A head in a page adds a second description on a move between pages. -->
<svelte:head>
	{#if head}
		<title>{head.title}</title>
		<meta name="description" content={head.description} />
		<link rel="canonical" href="{SITE}{head.path}" />

		<!-- Only the homepage has link preview data. -->
		{#if head.social}
			<meta name="author" content="Wen Fang" />

			<meta property="og:type" content="website" />
			<meta property="og:site_name" content="Wen Fang" />
			<meta property="og:url" content="{SITE}{head.path}" />
			<meta property="og:title" content={head.social.title} />
			<meta property="og:description" content={head.social.description} />
			<meta property="og:image" content="{SITE}/og-image.svg" />
			<meta property="og:image:width" content="1200" />
			<meta property="og:image:height" content="630" />
			<meta property="og:image:alt" content={head.social.imageAlt} />
			<meta property="og:locale" content="en_US" />

			<meta name="twitter:card" content="summary_large_image" />
			<meta name="twitter:site" content="@WenTradeFuture" />
			<meta name="twitter:creator" content="@WenTradeFuture" />
			<meta name="twitter:title" content={head.social.title} />
			<meta name="twitter:description" content={TWITTER_DESCRIPTION} />
			<meta name="twitter:image" content="{SITE}/og-image.svg" />

			<!-- JSON-LD is a pre-stringified static graph from $lib/seo/jsonld; never user input. -->
			<!-- eslint-disable-next-line svelte/no-at-html-tags -->
			{@html `<script type="application/ld+json">${homepageJsonLd}</` + `script>`}
		{/if}
	{/if}
</svelte:head>

<div class="flex min-h-screen flex-col">
	<Navbar />
	<main class="flex-grow">
		{@render children()}
	</main>
	<Footer />
</div>

<ChatWindow />
