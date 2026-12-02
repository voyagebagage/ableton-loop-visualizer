import { timingSafeEqual } from "node:crypto";

const MAX_FAILURES = 5;
const LOCKOUT_MS = 60_000;

export type PinResult = "ok" | "missing" | "wrong" | "locked";

export function createPin(): string {
	const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
	return String(n).padStart(6, "0");
}

// Per-IP lockout so a 6-digit PIN can't be brute-forced from the LAN.
// ponytail: failures map never shrinks; fine for a home network's handful of IPs.
export function createPinGate(pin: string, now = Date.now) {
	const failures = new Map<string, { count: number; until: number }>();

	return function check(ip: string, attempt: string | null): PinResult {
		const entry = failures.get(ip) ?? { count: 0, until: 0 };
		if (entry.until > now()) return "locked";
		if (!attempt) return "missing";
		const given = Buffer.from(attempt);
		const expected = Buffer.from(pin);
		const ok =
			given.length === expected.length && timingSafeEqual(given, expected);
		if (ok) {
			failures.delete(ip);
			return "ok";
		}
		entry.count = entry.until ? 1 : entry.count + 1; // expired lockout starts fresh
		entry.until = entry.count >= MAX_FAILURES ? now() + LOCKOUT_MS : 0;
		failures.set(ip, entry);
		return "wrong";
	};
}
