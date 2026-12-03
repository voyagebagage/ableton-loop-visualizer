import { batch } from "solid-js";
import { createWSClient, type PinAuth, type WSClient } from "./ws-client";
import { setPosition, clearPositions } from "./position-buffer";
import { transport } from "../stores/transport-store";
import {
	setTrackCount,
	setTrack,
	setClip,
	initTracks,
	initClips,
	session,
} from "../stores/session-store";
import type { ClipData, OSCMessage } from "../types";

const BULK_FIELDS: Record<string, (value: string | number) => Partial<ClipData>> = {
	"/live/track/get/clips/name": (value) => ({ name: value as string }),
	"/live/track/get/clips/length": (value) => ({ length: value as number }),
	"/live/track/get/clips/color": (value) => ({ color: value as number }),
};
const BULK_FALLBACK_MS = 2000;
const tracksWithNames = new Set<number>();
let bulkFallbackTimer: ReturnType<typeof setTimeout> | null = null;

let client: WSClient | null = null;
const activePositionListeners = new Set<string>();
let slotResyncTimer: ReturnType<typeof setInterval> | null = null;

const SLOT_RESYNC_INTERVAL = 1500;

export function connectToAbleton(wsUrl: string, auth: PinAuth) {
	if (client) disconnectFromAbleton();
	client = createWSClient(wsUrl, auth);
	client.onMessage(enqueue);
	client.connect();
}

export function disconnectFromAbleton() {
	if (client) {
		client.disconnect();
		client = null;
	}
	if (slotResyncTimer) {
		clearInterval(slotResyncTimer);
		slotResyncTimer = null;
	}
	if (bulkFallbackTimer) {
		clearTimeout(bulkFallbackTimer);
		bulkFallbackTimer = null;
	}
	pending = []; // replies from the closed connection must not start new queries
	transport.setConnected(false);
	clearPositions();
	activePositionListeners.clear();
}

// Loading a big set is thousands of replies; applying them one by one re-ran
// the grid after each. Queue them and apply each burst in one store batch.
let pending: OSCMessage[] = [];
let flushScheduled = false;

function enqueue(msg: OSCMessage) {
	pending.push(msg);
	if (flushScheduled) return;
	flushScheduled = true;
	setTimeout(flush, 0);
}

function flush() {
	flushScheduled = false;
	const messages = pending;
	pending = [];
	batch(() => {
		for (const msg of messages) handleMessage(msg);
	});
}

// AbletonOSC's playing_slot_index listener doesn't reliably fire when a clip
// stops (loop boundary, scene change with launch quantization). Without this
// poll, the ring stays frozen at the last position because we never learn the
// slot went back to -1.
function startSlotResync() {
	if (slotResyncTimer) return;
	slotResyncTimer = setInterval(() => {
		for (const track of session.tracks) {
			sendOSC("/live/track/get/playing_slot_index", track.index);
		}
	}, SLOT_RESYNC_INTERVAL);
}

export function sendOSC(address: string, ...args: (number | string)[]) {
	client?.send(address, args);
}

function handleMessage(msg: OSCMessage) {
	const { address, args } = msg;

	if (address === "/bridge/status") {
		const isConnected = args[0] === "connected";
		transport.setConnected(isConnected);
		if (isConnected) {
			queryInitialState();
			subscribeSongListeners();
		}
		return;
	}

	if (address === "/live/song/get/tempo") {
		transport.setTempo(args[0] as number);
		return;
	}
	if (address === "/live/song/get/is_playing") {
		transport.setIsPlaying(args[0] === 1);
		return;
	}
	if (address === "/live/song/get/beat") {
		transport.setBeat(args[0] as number);
		return;
	}

	if (address === "/live/song/get/num_tracks") {
		const numTracks = args[0] as number;
		setTrackCount(numTracks, session.numScenes);
		initTracks(numTracks);
		queryTrackData(numTracks);
		subscribeTrackListeners(numTracks);
		startSlotResync();
		return;
	}
	if (address === "/live/song/get/num_scenes") {
		const numScenes = args[0] as number;
		setTrackCount(session.numTracks, numScenes);
		if (session.numTracks > 0) {
			initClips(session.numTracks, numScenes);
			queryClipData(session.numTracks, numScenes);
		}
		return;
	}

	if (address === "/live/track/get/name" && args.length >= 2) {
		setTrack(args[0] as number, { name: args[1] as string });
		return;
	}
	if (address === "/live/track/get/color" && args.length >= 2) {
		setTrack(args[0] as number, { color: args[1] as number });
		return;
	}
	if (address === "/live/track/get/playing_slot_index" && args.length >= 2) {
		const trackIndex = args[0] as number;
		const newSlot = args[1] as number;
		const oldSlot = session.tracks[trackIndex]?.playingSlotIndex ?? -1;

		setTrack(trackIndex, { playingSlotIndex: newSlot });

		// Both the one-shot /get and the /start_listen initial value fire this
		// handler. Skip the unsub/resub churn when the slot hasn't actually
		// changed — repeating stop_listen/start_listen on AbletonOSC over UDP
		// races and occasionally leaves the position listener disabled.
		if (oldSlot === newSlot) {
			if (newSlot >= 0) subscribeClipPosition(trackIndex, newSlot);
			return;
		}

		if (oldSlot >= 0) {
			unsubscribeClipPosition(trackIndex, oldSlot);
		}
		if (newSlot >= 0) {
			subscribeClipPosition(trackIndex, newSlot);
			queryClipMetadata(trackIndex, newSlot);
		}
		return;
	}

	if (address === "/live/clip/get/name" && args.length >= 3) {
		setClip(args[0] as number, args[1] as number, { name: args[2] as string });
		return;
	}
	if (address === "/live/clip/get/color" && args.length >= 3) {
		setClip(args[0] as number, args[1] as number, { color: args[2] as number });
		return;
	}
	if (address === "/live/clip/get/length" && args.length >= 3) {
		setClip(args[0] as number, args[1] as number, { length: args[2] as number });
		return;
	}
	if (address === "/live/clip/get/loop_start" && args.length >= 3) {
		setClip(args[0] as number, args[1] as number, { loopStart: args[2] as number });
		return;
	}
	if (address === "/live/clip/get/loop_end" && args.length >= 3) {
		setClip(args[0] as number, args[1] as number, { loopEnd: args[2] as number });
		return;
	}
	if (address === "/live/clip/get/is_audio_clip" && args.length >= 3) {
		setClip(args[0] as number, args[1] as number, { isAudio: args[2] === 1 });
		return;
	}
	if (address === "/live/clip/get/is_midi_clip" && args.length >= 3) {
		setClip(args[0] as number, args[1] as number, { isMidi: args[2] === 1 });
		return;
	}

	const toClip = BULK_FIELDS[address];
	if (toClip && args.length >= 1) {
		const trackIndex = args[0] as number;
		const isName = address.endsWith("/name");
		if (isName) tracksWithNames.add(trackIndex);
		args.slice(1).forEach((value, sceneIndex) => {
			if (value === null) {
				// Empty slot: forget a clip that was deleted since the last load.
				setClip(trackIndex, sceneIndex, { name: "", length: 0, loopStart: 0, loopEnd: 0 });
				return;
			}
			setClip(trackIndex, sceneIndex, toClip(value));
			// Only real clips need their loop span; name comes once per clip.
			if (isName) {
				sendOSC("/live/clip/get/loop_start", trackIndex, sceneIndex);
				sendOSC("/live/clip/get/loop_end", trackIndex, sceneIndex);
				sendOSC("/live/clip/get/is_audio_clip", trackIndex, sceneIndex);
			}
		});
		return;
	}

	if (address === "/live/clip/get/playing_position" && args.length >= 3) {
		setPosition(args[0] as number, args[1] as number, args[2] as number);
		return;
	}
}

// --- Subscriptions ---

function subscribeSongListeners() {
	sendOSC("/live/song/start_listen/tempo");
	sendOSC("/live/song/start_listen/is_playing");
	sendOSC("/live/song/start_listen/beat");
}

function subscribeTrackListeners(numTracks: number) {
	for (let i = 0; i < numTracks; i++) {
		sendOSC("/live/track/start_listen/playing_slot_index", i);
	}
}

function subscribeClipPosition(trackIndex: number, sceneIndex: number) {
	const key = `${trackIndex}-${sceneIndex}`;
	if (activePositionListeners.has(key)) return;
	activePositionListeners.add(key);
	sendOSC("/live/clip/start_listen/playing_position", trackIndex, sceneIndex);
}

function unsubscribeClipPosition(trackIndex: number, sceneIndex: number) {
	const key = `${trackIndex}-${sceneIndex}`;
	if (!activePositionListeners.has(key)) return;
	activePositionListeners.delete(key);
	sendOSC("/live/clip/stop_listen/playing_position", trackIndex, sceneIndex);
}

// --- Queries ---

function queryInitialState() {
	sendOSC("/live/song/get/tempo");
	sendOSC("/live/song/get/is_playing");
	sendOSC("/live/song/get/num_tracks");
	sendOSC("/live/song/get/num_scenes");
}

function queryTrackData(numTracks: number) {
	for (let i = 0; i < numTracks; i++) {
		sendOSC("/live/track/get/name", i);
		sendOSC("/live/track/get/color", i);
		sendOSC("/live/track/get/playing_slot_index", i);
	}
}

// One reply per track lists every slot (nil = empty), so the whole set shows up
// at once instead of after 7 queries per slot.
function queryClipData(numTracks: number, numScenes: number) {
	tracksWithNames.clear();
	for (let t = 0; t < numTracks; t++) {
		for (const address of Object.keys(BULK_FIELDS)) sendOSC(address, t);
	}
	// A track with many long clip names can exceed macOS's ~9 KB UDP limit and
	// AbletonOSC drops the whole reply; ask those tracks slot by slot instead.
	if (bulkFallbackTimer) clearTimeout(bulkFallbackTimer);
	bulkFallbackTimer = setTimeout(() => {
		bulkFallbackTimer = null;
		for (let t = 0; t < numTracks; t++) {
			if (tracksWithNames.has(t)) continue;
			for (let s = 0; s < numScenes; s++) queryClipMetadata(t, s);
		}
	}, BULK_FALLBACK_MS);
}

function queryClipMetadata(trackIndex: number, sceneIndex: number) {
	sendOSC("/live/clip/get/name", trackIndex, sceneIndex);
	sendOSC("/live/clip/get/color", trackIndex, sceneIndex);
	sendOSC("/live/clip/get/length", trackIndex, sceneIndex);
	sendOSC("/live/clip/get/loop_start", trackIndex, sceneIndex);
	sendOSC("/live/clip/get/loop_end", trackIndex, sceneIndex);
	sendOSC("/live/clip/get/is_audio_clip", trackIndex, sceneIndex);
	sendOSC("/live/clip/get/is_midi_clip", trackIndex, sceneIndex);
}
