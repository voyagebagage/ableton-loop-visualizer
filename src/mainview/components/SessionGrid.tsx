import { onMount, onCleanup, createEffect } from "solid-js";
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
	let cleanupRender: (() => void) | null = null;
	let shownState: RendererState | null = null;

	function buildLiveState(): RendererState {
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
				waveform: generatePlaceholderWaveform(
					clip.trackIndex * 1337 + clip.sceneIndex * 42,
				),
			});
		}

		return { clips, positions: positionBuffer };
	}

	function handleCanvasClick(e: MouseEvent) {
		if (!transport.connected()) return;

		const rect = canvasRef.getBoundingClientRect();
		const x = e.clientX - rect.left;
		const y = e.clientY - rect.top;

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

	onMount(() => {
		createEffect(() => {
			const isConnected = transport.connected();
			const trackCount = session.tracks.length;
			session.clips.length; // track clip changes so the grid rebuilds

			if (cleanupRender) {
				cleanupRender();
				cleanupRender = null;
			}

			if (isConnected && trackCount > 0) {
				const state = buildLiveState();
				shownState = state;
				cleanupRender = startRenderLoop(canvasRef, state);
			} else {
				const mockState = createMockState();
				shownState = null; // demo rings are fake clip IDs; never send them to Live
				const stopSimulation = simulatePlayback(mockState, 120);
				const stopRender = startRenderLoop(canvasRef, mockState);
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
		<div class="session-scroll">
			<canvas
				ref={canvasRef}
				class="session-canvas"
				onClick={handleCanvasClick}
			/>
		</div>
	);
}
