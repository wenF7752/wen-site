<script lang="ts">
	const links = [
		{ href: '/#ai-workflow', label: 'AI Workflow' },
		{ href: '/#projects', label: 'Projects' },
		{ href: '/#contact', label: 'Contact' }
	];
	const link =
		'flex min-h-11 items-center text-[15px] text-fg-secondary transition-colors hover:text-brand-primary motion-reduce:transition-none';

	let menu: HTMLUListElement;
</script>

<nav class="sticky top-0 z-50 h-16 border-b border-white/10 bg-surface-950">
	<div class="mx-auto flex h-full max-w-7xl items-center justify-between px-6 md:px-14">
		<a href="/" class="flex min-h-11 items-center text-lg font-bold tracking-tight text-surface-50">
			WEN<span class="text-brand-primary">.</span>
		</a>

		<ul class="hidden gap-8 md:flex">
			{#each links as { href, label } (href)}
				<li><a {href} class={link}>{label}</a></li>
			{/each}
		</ul>

		<button
			type="button"
			class="-mr-2.5 grid size-11 cursor-pointer place-items-center rounded-[10px] text-fg-secondary md:hidden"
			popovertarget="site-menu"
			aria-label="Toggle menu"
		>
			<svg
				width="24"
				height="24"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
				aria-hidden="true"
			>
				<path d="M4 6h16M4 12h16M4 18h16" />
			</svg>
		</button>

		<!-- No display class here: it would show the closed popover. -->
		<ul
			bind:this={menu}
			id="site-menu"
			popover
			class="top-16 right-0 bottom-auto left-0 w-full border-b border-white/10 bg-surface-950 px-6 py-2 md:hidden"
		>
			{#each links as { href, label } (href)}
				<li>
					<!-- A link to a section of this page leaves the menu open unless the menu closes itself. -->
					<a {href} class={link} onclick={() => menu.hidePopover()}>{label}</a>
				</li>
			{/each}
		</ul>
	</div>
</nav>
