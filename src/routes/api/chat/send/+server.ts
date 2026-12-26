// Sends an email that the visitor approved and streams its stages as NDJSON. A refused email is the
// result line. No model is called here, so no model can start this send.

import { json } from '@sveltejs/kit';
import { checkRate } from '$lib/server/rate-limit';
import { sendApproved } from '$lib/server/send-approved';
import type { SendEvent } from '$lib/types/email';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	const ip = getClientAddress();
	// The bucket and the limit of the chat route, so the two share one count.
	if (!checkRate('chat', ip, 10, 60_000)) {
		return json({ error: 'Too many requests. Please try again in a minute.' }, { status: 429 });
	}

	const input: unknown = await request.json().catch(() => null);
	const encoder = new TextEncoder();
	// A cancelled stream takes no more lines, while the approved email still leaves.
	let open = true;
	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			const write = (event: SendEvent) => {
				if (open) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
			};
			const result = await sendApproved(input, ip, (stage) => write({ type: 'stage', stage }));
			write({ type: 'result', result });
			if (open) controller.close();
		},
		cancel() {
			open = false;
		}
	});

	return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } });
};

export const config = {
	runtime: 'nodejs22.x',
	maxDuration: 60
};
