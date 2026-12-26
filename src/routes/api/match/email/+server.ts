// Sends a draft that the visitor approved. No model is called here, so no model can start this send.

import { json } from '@sveltejs/kit';
import { sendApproved } from '$lib/server/send-approved';
import type { SendFailure } from '$lib/types/email';
import type { RequestHandler } from './$types';

const STATUS: Record<SendFailure, number> = { invalid: 400, 'rate-limit': 429, service: 502 };

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	const input: unknown = await request.json().catch(() => null);
	const result = await sendApproved(input, getClientAddress());

	if (!result.ok) {
		return json({ ok: false, message: result.message }, { status: STATUS[result.reason] });
	}
	return json(result);
};
