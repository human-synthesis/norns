/**
 * What may go back to the browser after a failed validation. A refused form is
 * shown again with what was typed, but a password must not come back with it,
 * and neither must the validator's own copy of the input.
 */

/** @typedef {import('./validate.js').Issue} Issue */

const PARTS = ['password', 'passwd', 'passphrase', 'passcode', 'secret', 'token', 'credential', 'apikey', 'privatekey', 'accesskey', 'cardnumber', 'cvv'];
const WORDS = new Set(['pwd', 'pass', 'otp', 'totp', 'pin', 'cvc']);

/** Whether a field of this name holds something that is never shown again. */
export function isSecretName(name) {
	const words = String(name)
		.replace(/([a-z\d])([A-Z])/g, '$1 $2')
		.toLowerCase()
		.split(/[^a-z]+/)
		.filter(Boolean);
	const joined = words.join('');
	return words.some((w) => WORDS.has(w)) || PARTS.some((p) => joined.includes(p));
}

const isFile = (v) => typeof Blob !== 'undefined' && v instanceof Blob;

/**
 * The input to show again: without files and without secret fields.
 *
 * @param {any} raw
 * @param {boolean | string[]} [echo] `false`: nothing; a list: only these fields, whatever their name
 */
export function echoValues(raw, echo) {
	if (echo === false) return {};
	if (Array.isArray(echo)) {
		return Object.fromEntries(echo.filter((k) => raw && Object.hasOwn(raw, k) && !isFile(raw[k])).map((k) => [k, raw[k]]));
	}
	return clean(raw);
}

function clean(value) {
	if (Array.isArray(value)) return value.filter((v) => !isFile(v)).map(clean);
	if (!value || typeof value !== 'object' || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) return value;
	return Object.fromEntries(
		Object.entries(value)
			.filter(([k, v]) => !isFile(v) && !isSecretName(k))
			.map(([k, v]) => [k, clean(v)])
	);
}

/**
 * Validation issues without the input that schema libraries attach to them
 * (Valibot puts the whole object into every path item). A message about a
 * secret field does not quote its value.
 *
 * @param {any[]} issues
 * @returns {Issue[]}
 */
export function publicIssues(issues) {
	return issues.map((issue) => {
		const keys = (issue.path ?? []).map((p) => (p !== null && typeof p === 'object' ? p.key : p));
		let message = String(issue.message ?? 'Invalid');
		if (typeof issue.input === 'string' && issue.input && keys.some(isSecretName)) {
			message = message.replaceAll(JSON.stringify(issue.input), 'the given value').replaceAll(`"${issue.input}"`, 'the given value');
		}
		return {
			kind: issue.kind ?? 'validation',
			...(issue.type === undefined ? {} : { type: issue.type }),
			message,
			...(issue.path ? { path: keys.map((key) => ({ key })) } : {})
		};
	});
}
