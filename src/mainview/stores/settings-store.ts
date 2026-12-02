import { createSignal } from "solid-js";

const WS_PORT = 3001;

function detectWSUrl(): string {
	// Only trust window.location.hostname when the page was served over HTTP(S)
	// (LAN/iPad case). In Electrobun's bundled `views://` scheme the hostname
	// is the view name ("mainview"), which doesn't resolve — fall back to
	// localhost so the bridge running on the same machine is reachable.
	const isHttp =
		window.location.protocol === "http:" ||
		window.location.protocol === "https:";
	const host = isHttp ? window.location.hostname : "localhost";
	return `ws://${host}:${WS_PORT}`;
}

const [wsUrl, setWsUrl] = createSignal(detectWSUrl());

// The public web build (Cloudflare Workers) has no bridge; ?demo forces it anywhere else.
const isDemo =
	import.meta.env.VITE_DEMO === "1" ||
	new URLSearchParams(window.location.search).has("demo");

// The desktop window gets the PIN injected by the Bun process; LAN browsers ask once and remember it.
const PIN_KEY = "loopview.pin";
const desktopPin = window.loopViewPin ?? null;
let pin = desktopPin ?? readStoredPin();

function readStoredPin(): string {
	try {
		return localStorage.getItem(PIN_KEY) ?? "";
	} catch {
		return "";
	}
}

function askPin(): boolean {
	const entered = window.prompt(
		"Enter the PIN shown in Loop View on your Mac (5 wrong tries lock you out for a minute).",
	)?.trim();
	if (!entered) return false;
	pin = entered;
	try {
		localStorage.setItem(PIN_KEY, pin);
	} catch {}
	return true;
}

export const settings = {
	isDemo,
	wsUrl,
	setWsUrl,
	desktopPin,
	pin: () => pin,
	askPin,
};
