<script lang="ts">
	const links = [
		{ href: 'https://github.com/wenF7752', label: 'GitHub' },
		{ href: 'https://x.com/WenTradeFuture', label: 'X' },
		{ href: 'https://www.linkedin.com/in/wenf7752/', label: 'LinkedIn' }
	];
	const link =
		'flex min-h-11 min-w-11 items-center justify-center transition-colors hover:text-brand-primary motion-reduce:transition-none';
</script>

<!-- The room below on a narrow screen keeps the last line clear of the chat button. -->
<footer id="contact" class="border-t border-white/10 pt-10 pb-24 text-[15px] md:pb-10">
	<div
		class="mx-auto flex max-w-7xl flex-wrap items-center gap-x-5 gap-y-2 px-6 md:gap-x-8 md:px-14"
	>
		<span class="mr-auto basis-full text-lg font-bold tracking-tight text-surface-50 md:basis-auto"
			>WEN<span class="text-brand-primary">.</span></span
		>
		<a href="mailto:me@wenfang.dev" class={link}>me@wenfang.dev</a>
		{#each links as { href, label } (href)}
			<a {href} class={link} target="_blank" rel="noopener noreferrer">{label}</a>
		{/each}
		<p class="text-[13px] text-surface-400">&copy; {new Date().getFullYear()} Wen</p>
	</div>
</footer>
