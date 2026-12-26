// What a log may print of an error. A message of a provider or a database can quote the text of
// a visitor.

import { APICallError } from 'ai';

// An error whose message is built from safe parts only, so the log may print it.
export class LogSafeError extends Error {
	override name = 'LogSafeError';
}

// A provider error inside a stream is a plain object. Only a code of this shape is a fixed word.
const ERROR_CODE = /^[a-z_]{1,64}$/;

function streamErrorCode(err: unknown): string {
	const { error } = Object(err) as { error?: { code?: unknown } };
	const code = error?.code;
	return typeof code === 'string' && ERROR_CODE.test(code) ? code : 'unknown';
}

// The message of a LogSafeError. Of any other error its name, and its HTTP status when it has one.
// Of a value that is no Error its provider code.
export function safeReason(err: unknown): string {
	if (err instanceof LogSafeError) return err.message;
	if (!(err instanceof Error)) return streamErrorCode(err);
	const status = APICallError.isInstance(err) ? err.statusCode : undefined;
	return status === undefined ? err.name : `${err.name} ${status}`;
}
