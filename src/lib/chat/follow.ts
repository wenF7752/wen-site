// The scroll rule of the chat thread.

import type { Attachment } from 'svelte/attachments';

// Keeps the box at its end until the visitor scrolls up, and again once they scroll back down.
// The box needs one child that holds everything, because its own size does not grow with the text.
export const followEnd: Attachment<HTMLElement> = (box) => {
	let follows = true;
	let top = box.scrollTop;

	const onScroll = () => {
		const below = box.scrollHeight - box.clientHeight - box.scrollTop;
		// The first step of a smooth scroll is small, so only the very end does not count as up.
		if (box.scrollTop < top && below >= 2) follows = false;
		// Two lines of room, because the answer can grow while the visitor scrolls back down.
		else if (below < 48) follows = true;
		top = box.scrollTop;
	};

	const observer = new ResizeObserver(() => {
		if (follows) box.scrollTop = box.scrollHeight;
	});
	observer.observe(box);
	if (box.firstElementChild) observer.observe(box.firstElementChild);
	box.addEventListener('scroll', onScroll, { passive: true });

	return () => {
		observer.disconnect();
		box.removeEventListener('scroll', onScroll);
	};
};
