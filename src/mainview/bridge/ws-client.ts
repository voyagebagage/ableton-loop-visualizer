import { parseMessage } from "./message-parser";
import type { OSCMessage } from "../types";

export type MessageHandler = (msg: OSCMessage) => void;

export interface WSClient {
	connect: () => void;
	disconnect: () => void;
	send: (address: string, args: (number | string)[]) => void;
	onMessage: (handler: MessageHandler) => void;
	offMessage: (handler: MessageHandler) => void;
}

export interface PinAuth {
	pin: () => string;
	askPin: () => boolean;
}

const RECONNECT_DELAY = 2000;
const LOCKOUT_RETRY_DELAY = 61_000; // the bridge's lockout is 60s

export function createWSClient(url: string, auth: PinAuth): WSClient {
	let ws: WebSocket | null = null;
	let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	let shouldReconnect = false;
	const handlers = new Set<MessageHandler>();

	function connect() {
		shouldReconnect = true;
		openSocket();
	}

	function disconnect() {
		shouldReconnect = false;
		if (reconnectTimer) {
			clearTimeout(reconnectTimer);
			reconnectTimer = null;
		}
		if (ws) {
			ws.close();
			ws = null;
		}
	}

	function openSocket() {
		if (ws?.readyState === WebSocket.OPEN) return;

		ws = new WebSocket(`${url}/?pin=${encodeURIComponent(auth.pin())}`);

		ws.onmessage = (event) => {
			const msg = parseMessage(event.data);
			if (msg) {
				for (const handler of handlers) {
					handler(msg);
				}
			}
		};

		ws.onclose = (event) => {
			if (!shouldReconnect) return;
			// 4429: locked out, so wait it out instead of prompting in a loop.
			if (event.code === 4429) {
				reconnectTimer = setTimeout(openSocket, LOCKOUT_RETRY_DELAY);
				return;
			}
			// 4401: missing or wrong PIN, so ask rather than retry into a lockout.
			if (event.code === 4401 && !auth.askPin()) {
				shouldReconnect = false;
				return;
			}
			reconnectTimer = setTimeout(openSocket, RECONNECT_DELAY);
		};

		ws.onerror = () => {
			ws?.close();
		};
	}

	function send(address: string, args: (number | string)[]) {
		if (ws?.readyState === WebSocket.OPEN) {
			ws.send(JSON.stringify({ address, args }));
		}
	}

	function onMessage(handler: MessageHandler) {
		handlers.add(handler);
	}

	function offMessage(handler: MessageHandler) {
		handlers.delete(handler);
	}

	return { connect, disconnect, send, onMessage, offMessage };
}
