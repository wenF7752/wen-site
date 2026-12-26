// The browser side of emailSendSchema, without the validation library. The spec holds both to the
// same verdict.

import {
	BODY_MAX_CHARS,
	BODY_MIN_CHARS,
	CONTACT_LIMITS,
	EMAIL_PATTERN,
	type ContactField,
	type EmailContact
} from '$lib/types/email';

export type DraftField = ContactField | 'body';

export function trimmed(contact: EmailContact): EmailContact {
	return {
		name: contact.name.trim(),
		email: contact.email.trim(),
		company: contact.company.trim(),
		intent: contact.intent.trim()
	};
}

// The fields are judged as given, as the server does. A caller trims them first.
export function invalidContactFields(contact: EmailContact): ContactField[] {
	const fields: ContactField[] = ['name', 'email', 'company', 'intent'];
	return fields.filter((field) => {
		const value = contact[field];
		if (!value || value.length > CONTACT_LIMITS[field]) return true;
		return field === 'email' && !EMAIL_PATTERN.test(value);
	});
}

export function isBodyValid(body: string): boolean {
	const text = body.trim();
	return text.length >= BODY_MIN_CHARS && text.length <= BODY_MAX_CHARS && /[a-zA-Z]/.test(text);
}
