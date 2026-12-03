import { drawRing, type RingConfig } from "./ring-drawing";
import { generatePlaceholderWaveform } from "./waveform-gen";
import { abletonColorToHex } from "../utils/color";
import { clipPhase, remainingBars } from "../utils/timing";

export interface ClipRenderData {
	trackIndex: number;
	sceneIndex: number;
	name: string;
	color: number;
	loopLength: number;
	loopStart: number;
	isAudio: boolean;
	isActive: boolean;
	waveform: Float32Array;
}

export interface RendererState {
	clips: ClipRenderData[];
	positions: Map<string, number>;
	// Layouts of the last drawn frame, so taps hit exactly what's on screen.
	layouts?: CellLayout[];
}

export interface CellLayout {
	trackIndex: number;
	sceneIndex: number;
	cellX: number;
	cellY: number;
	cellWidth: number;
	cellHeight: number;
	cx: number;
	cy: number;
	outerRadius: number;
	innerRadius: number;
}

const CELL_PADDING = 16;
const RING_MARGIN_TOP = 30;
const RING_MARGIN_BOTTOM = 40;
const PILL_HIT_WIDTH = 80;
const PILL_HIT_HEIGHT = 28;
const PILL_HIT_TOP_OFFSET = 6;
const MIN_RADIUS = 30;
// Smallest cell that fits a MIN_RADIUS ring and its pill; below this cells
// would overlap, so the grid grows taller and scrolls instead.
const MIN_CELL_HEIGHT =
	MIN_RADIUS * 2 + RING_MARGIN_TOP + RING_MARGIN_BOTTOM + CELL_PADDING;
const MIN_CELL_WIDTH = MIN_RADIUS * 2 + CELL_PADDING * 2;

export function computeCellLayouts(
	width: number,
	height: number,
	clips: ClipRenderData[],
): CellLayout[] {
	if (clips.length === 0) return [];

	// Session View: one column per track, one row per scene (only those with clips).
	const tracks = [...new Set(clips.map((c) => c.trackIndex))].sort((a, b) => a - b);
	const scenes = [...new Set(clips.map((c) => c.sceneIndex))].sort((a, b) => a - b);
	const rows = scenes.length;
	// Few tracks don't blow rings up to full width; many tracks scroll sideways.
	const cellWidth = Math.max(
		MIN_CELL_WIDTH,
		(width - CELL_PADDING) / Math.max(tracks.length, getColumnCount(width)),
	);
	const cellHeight = Math.max(
		MIN_CELL_HEIGHT,
		Math.min(
			cellWidth + RING_MARGIN_TOP + RING_MARGIN_BOTTOM,
			(height - CELL_PADDING) / rows,
		),
	);
	const ringSize =
		Math.min(
			cellWidth - CELL_PADDING * 2,
			cellHeight - RING_MARGIN_TOP - RING_MARGIN_BOTTOM - CELL_PADDING,
		) / 2;
	const outerRadius = Math.max(ringSize, MIN_RADIUS);
	const innerRadius = outerRadius * 0.55;

	const layouts: CellLayout[] = [];
	for (let i = 0; i < clips.length; i++) {
		const clip = clips[i];
		const col = tracks.indexOf(clip.trackIndex);
		const row = scenes.indexOf(clip.sceneIndex);
		const cellX = CELL_PADDING / 2 + col * cellWidth;
		const cellY = CELL_PADDING / 2 + row * cellHeight;
		layouts.push({
			trackIndex: clip.trackIndex,
			sceneIndex: clip.sceneIndex,
			cellX,
			cellY,
			cellWidth,
			cellHeight,
			cx: cellX + cellWidth / 2,
			cy: cellY + RING_MARGIN_TOP + outerRadius,
			outerRadius,
			innerRadius,
		});
	}
	return layouts;
}

export function getPillHitRect(cell: CellLayout): {
	x: number;
	y: number;
	w: number;
	h: number;
} {
	return {
		x: cell.cx - PILL_HIT_WIDTH / 2,
		y: cell.cy + cell.outerRadius + PILL_HIT_TOP_OFFSET,
		w: PILL_HIT_WIDTH,
		h: PILL_HIT_HEIGHT,
	};
}

// The canvas stays window-sized under a transparent scroller whose spacer has
// the grid's full size; each frame draws only the cells inside the scrolled view.
// A canvas as big as a large set would blow past iPad Safari's canvas limit and
// redraw hundreds of off-screen rings every frame.
export function startRenderLoop(
	canvas: HTMLCanvasElement,
	state: RendererState,
	scroller: HTMLElement,
) {
	const ctx = canvas.getContext("2d")!;
	const spacer = scroller.firstElementChild as HTMLElement;
	let frameId: number;

	function render() {
		const dpr = window.devicePixelRatio || 1;
		const rect = canvas.getBoundingClientRect();
		if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
			canvas.width = Math.round(rect.width * dpr);
			canvas.height = Math.round(rect.height * dpr);
		}

		const viewW = scroller.clientWidth;
		const viewH = scroller.clientHeight;
		const layouts = computeCellLayouts(viewW, viewH, state.clips);
		state.layouts = layouts;
		let width = viewW;
		let height = viewH;
		for (const l of layouts) {
			width = Math.max(width, l.cellX + l.cellWidth + CELL_PADDING / 2);
			height = Math.max(height, l.cellY + l.cellHeight + CELL_PADDING / 2);
		}
		if (spacer.offsetWidth !== Math.round(width)) spacer.style.width = `${Math.round(width)}px`;
		if (spacer.offsetHeight !== Math.round(height)) spacer.style.height = `${Math.round(height)}px`;

		const sx = scroller.scrollLeft;
		const sy = scroller.scrollTop;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, rect.width, rect.height);
		ctx.setTransform(dpr, 0, 0, dpr, -sx * dpr, -sy * dpr);

		for (let i = 0; i < state.clips.length; i++) {
			const clip = state.clips[i];
			const layout = layouts[i];
			const offScreen =
				layout.cellX + layout.cellWidth < sx ||
				layout.cellX > sx + viewW ||
				layout.cellY + layout.cellHeight < sy ||
				layout.cellY > sy + viewH;
			if (offScreen) continue;

			ctx.beginPath();
			ctx.roundRect(
				layout.cellX + 4,
				layout.cellY + 4,
				layout.cellWidth - 8,
				layout.cellHeight - 8,
				8,
			);
			ctx.fillStyle = "#1e1e21";
			ctx.fill();

			const key = `${clip.trackIndex}-${clip.sceneIndex}`;
			// No position yet (listener just started): don't invent one.
			const position = state.positions.get(key);
			const playing = clip.isActive && position !== undefined;
			const phase = playing
				? clipPhase(position, clip.loopLength, clip.loopStart)
				: 0;

			const config: RingConfig = {
				x: layout.cx,
				y: layout.cy,
				outerRadius: layout.outerRadius,
				innerRadius: layout.innerRadius,
				color: abletonColorToHex(clip.color),
				phase,
				waveform: clip.waveform,
				isActive: clip.isActive,
				trackNumber: clip.trackIndex + 1,
				clipName: clip.name,
				loopBars: clip.loopLength / 4,
				barsLeft: playing
					? remainingBars(position, clip.loopLength, clip.loopStart)
					: undefined,
				isAudio: clip.isAudio,
			};

			drawRing(ctx, config);
		}

		frameId = requestAnimationFrame(render);
	}

	frameId = requestAnimationFrame(render);

	return () => cancelAnimationFrame(frameId);
}

function getColumnCount(width: number): number {
	if (width < 400) return 2;
	if (width < 600) return 3;
	if (width < 900) return 4;
	if (width < 1200) return 5;
	return 6;
}

// Mock data for offline development
export function createMockState(): RendererState {
	const ABLETON_COLORS = [
		0xff2600, 0xff5f00, 0xffcc00, 0x00cc00, 0x00cccc, 0x0066ff, 0x7f33ff,
		0xff0066,
	];

	const clips: ClipRenderData[] = [
		{ name: "Drums", loopLength: 16, isAudio: true, isActive: true },
		{ name: "Bass Loop", loopLength: 8, isAudio: false, isActive: true },
		{ name: "Keys Pad", loopLength: 32, isAudio: true, isActive: true },
		{ name: "Vox Chop", loopLength: 4, isAudio: true, isActive: true },
		{ name: "Synth Lead", loopLength: 16, isAudio: false, isActive: false },
		{ name: "Hi-Hats", loopLength: 4, isAudio: false, isActive: false },
		{ name: "FX Riser", loopLength: 8, isAudio: true, isActive: false },
		{ name: "Sub Bass", loopLength: 16, isAudio: false, isActive: false },
	].map((c, i) => ({
		trackIndex: i % 4,
		sceneIndex: Math.floor(i / 4),
		color: ABLETON_COLORS[i % ABLETON_COLORS.length],
		waveform: generatePlaceholderWaveform(i * 1337 + 42),
		loopStart: 0,
		...c,
	}));

	const positions = new Map<string, number>();

	return { clips, positions };
}

export function simulatePlayback(
	state: RendererState,
	bpm: number = 120,
): () => void {
	const beatsPerSecond = bpm / 60;
	const startTime = performance.now();

	function update() {
		const elapsed = (performance.now() - startTime) / 1000;
		const beatPosition = elapsed * beatsPerSecond;

		for (const clip of state.clips) {
			if (!clip.isActive) continue;
			const key = `${clip.trackIndex}-${clip.sceneIndex}`;
			positions.set(key, beatPosition);
		}
		frameId = requestAnimationFrame(update);
	}

	const positions = state.positions;
	let frameId = requestAnimationFrame(update);
	return () => cancelAnimationFrame(frameId);
}
