// The checks of a contact and of an email before it is sent.

import { z } from 'zod/v4';
import {
	BODY_MAX_CHARS,
	BODY_MIN_CHARS,
	CONTACT_LIMITS,
	EMAIL_PATTERN,
	type EmailContact,
	type EmailSendInput
} from './email';

const contactFields = {
	name: z.string().min(1).max(CONTACT_LIMITS.name),
	email: z.email({ pattern: EMAIL_PATTERN }).max(CONTACT_LIMITS.email),
	company: z.string().min(1).max(CONTACT_LIMITS.company),
	intent: z.string().min(1).max(CONTACT_LIMITS.intent)
};

export const contactSchema: z.ZodType<EmailContact> = z.object(contactFields);

export const emailSendSchema: z.ZodType<EmailSendInput> = z.object({
	...contactFields,
	body: z
		.string()
		.trim()
		.min(BODY_MIN_CHARS)
		.max(BODY_MAX_CHARS)
		.regex(/[a-zA-Z]/)
});
