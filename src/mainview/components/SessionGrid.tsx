import { onMount, onCleanup, createEffect, createMemo } from "solid-js";
import {
	startRenderLoop,
	createMockState,
	simulatePlayback,
	getPillHitRect,
	type ClipRenderData,
	type RendererState,
} from "../canvas/renderer";
import { generatePlaceholderWaveform } from "../canvas/waveform-gen";
import { session } from "../stores/session-store";
import { transport } from "../stores/transport-store";
import { positionBuffer } from "../bridge/position-buffer";
import { cycleLoopLength, toggleClip } from "../bridge/clip-commands";

export default function SessionGrid() {
	let canvasRef!: HTMLCanvasElement;
	let scrollRef!: HTMLDivElement;
	let cleanupRender: (() => void) | null = null;
	let shownState: RendererState | null = null;
	// One live state the render loop keeps reading; updates swap its clip list.
	const liveState: RendererState = { clips: [], positions: positionBuffer };
	const waveforms = new Map<string, Float32Array>();

	function waveformFor(trackIndex: number, sceneIndex: number): Float32Array {
		const key = `${trackIndex}-${sceneIndex}`;
		let waveform = waveforms.get(key);
		if (!waveform) {
			waveform = generatePlaceholderWaveform(trackIndex * 1337 + sceneIndex * 42);
			waveforms.set(key, waveform);
		}
		return waveform;
	}

	function buildLiveClips(): ClipRenderData[] {
		const clips: ClipRenderData[] = [];
		// Every existing clip, in Session order; stopped ones render dimmed so they can be tapped.
		const ordered = [...session.clips].sort(
			(a, b) => a.trackIndex - b.trackIndex || a.sceneIndex - b.sceneIndex,
		);

		for (const clip of ordered) {
			const track = session.tracks[clip.trackIndex];
			if (!track) continue;
			// Audio clips without warping report length=0 but still have valid
			// loop_start/loop_end — fall back to the effective loop span.
			// Empty slots never answer, so they stay at 0 and are skipped.
			const loopLength = clip.loopEnd - clip.loopStart || clip.length;
			if (loopLength <= 0) continue;

			clips.push({
				trackIndex: clip.trackIndex,
				sceneIndex: clip.sceneIndex,
				name: clip.name || track.name,
				color: clip.color || track.color,
				loopLength,
				loopStart: clip.loopStart,
				isAudio: clip.isAudio,
				isActive: track.playingSlotIndex === clip.sceneIndex,
				waveform: waveformFor(clip.trackIndex, clip.sceneIndex),
			});
		}

		return clips;
	}

	function handleCanvasClick(e: MouseEvent) {
		if (!transport.connected()) return;

		const rect = scrollRef.getBoundingClientRect();
		const x = e.clientX - rect.left + scrollRef.scrollLeft;
		const y = e.clientY - rect.top + scrollRef.scrollTop;

		const state = shownState;
		if (!state?.layouts) return;

		for (const [i, cell] of state.layouts.entries()) {
			const pill = getPillHitRect(cell);
			if (
				x >= pill.x &&
				x <= pill.x + pill.w &&
				y >= pill.y &&
				y <= pill.y + pill.h
			) {
				cycleLoopLength(cell.trackIndex, cell.sceneIndex);
				return;
			}
			if (Math.hypot(x - cell.cx, y - cell.cy) <= cell.outerRadius) {
				toggleClip(cell.trackIndex, cell.sceneIndex, state.clips[i].isActive);
				return;
			}
		}
	}

	const isLive = createMemo(
		() => transport.connected() && session.tracks.length > 0,
	);

	onMount(() => {
		// Cheap: runs once per batch of Live updates and only swaps the clip list.
		createEffect(() => {
			if (isLive()) liveState.clips = buildLiveClips();
		});

		// Restart the render loop only when switching between live and demo.
		createEffect(() => {
			const live = isLive();
			if (cleanupRender) {
				cleanupRender();
				cleanupRender = null;
			}

			if (live) {
				shownState = liveState;
				cleanupRender = startRenderLoop(canvasRef, liveState, scrollRef);
			} else {
				const mockState = createMockState();
				shownState = null; // demo rings are fake clip IDs; never send them to Live
				const stopSimulation = simulatePlayback(mockState, 120);
				const stopRender = startRenderLoop(canvasRef, mockState, scrollRef);
				cleanupRender = () => {
					stopSimulation();
					stopRender();
				};
			}
		});
	});

	onCleanup(() => {
		if (cleanupRender) {
			cleanupRender();
		}
	});

	return (
		<div class="session-view">
			<canvas ref={canvasRef} class="session-canvas" />
			<div ref={scrollRef} class="session-scroll" onClick={handleCanvasClick}>
				<div />
			</div>
		</div>
	);
}
