import { expect, test } from "bun:test";
import { encodeOSC, decodeOSC } from "./bun/osc-codec";
import { clipPhase, remainingBars, beatsTobars } from "./mainview/utils/timing";
import {
	abletonColorToHex,
	abletonColorToRgb,
	dimColor,
} from "./mainview/utils/color";
import { nextLoopLength } from "./mainview/bridge/clip-commands";
import { createPin, createPinGate } from "./bun/pin-gate";
import { computeCellLayouts, getPillHitRect, type ClipRenderData } from "./mainview/canvas/renderer";

test("OSC encode/decode round-trips ints, floats, strings and blobs", () => {
	const msg = {
		address: "/live/clip/set/loop_end",
		args: [2, 0, 7.5, "Bass Loop", new Uint8Array([1, 2, 3])],
	};
	const decoded = decodeOSC(encodeOSC(msg));
	expect(decoded.address).toBe(msg.address);
	expect(decoded.args).toEqual(msg.args);
});

test("OSC nil keeps its place, so bulk clip replies map to the right scene", () => {
	// Live's per-track reply: track 1, scene 0 empty, scene 1 "Beat", scene 2 empty, scene 3 "Bass".
	const msg = { address: "/live/track/get/clips/name", args: [1, null, "Beat", null, "Bass"] };
	expect(decodeOSC(encodeOSC(msg)).args).toEqual(msg.args);
});

test("OSC packets are 4-byte aligned", () => {
	expect(encodeOSC({ address: "/live/test", args: ["ok"] }).length % 4).toBe(0);
});

test("timing: phase, bars remaining, beats to bars", () => {
	expect(clipPhase(6, 4)).toBe(0.5);
	expect(clipPhase(16, 16)).toBe(0);
	expect(remainingBars(1, 16)).toBe(3.75);
	expect(beatsTobars(8)).toBe(2);
});

test("timing: phase and countdown respect loop_start", () => {
	// 8-beat loop from beat 4 to 12; Live reports positions in clip time.
	expect(clipPhase(4, 8, 4)).toBe(0);
	expect(clipPhase(8, 8, 4)).toBe(0.5);
	expect(clipPhase(12, 8, 4)).toBe(0); // wrapped to the loop start
	expect(remainingBars(8, 8, 4)).toBe(1); // 4 beats = 1 bar left
	// Start marker before the loop: Live plays on to loop_end (12) before it first wraps.
	expect(clipPhase(2, 8, 4)).toBe(0);
	expect(remainingBars(2, 8, 4)).toBe(2.5);
});

test("color: Ableton int to hex/rgb, dimming", () => {
	expect(abletonColorToHex(0xff5f00)).toBe("#ff5f00");
	expect(abletonColorToHex(0x000a0b)).toBe("#000a0b");
	expect(abletonColorToRgb(0x0066ff)).toEqual([0, 102, 255]);
	expect(dimColor("#ff0000", 0.25)).toBe("rgb(64, 0, 0)");
});

test("loop length cycles 1/16 → 8 bars and wraps", () => {
	expect(nextLoopLength(4)).toBe(8);
	expect(nextLoopLength(32)).toBe(0.25);
	expect(nextLoopLength(6)).toBe(8); // non-standard length snaps up
	expect(nextLoopLength(64)).toBe(0.25);
});

test("PIN gate: accepts the PIN, locks an IP out after 5 wrong tries", () => {
	expect(createPin()).toMatch(/^\d{6}$/);
	let t = 0;
	const check = createPinGate("123456", () => t);
	expect(check("a", null)).toBe("missing");
	expect(check("a", "123456")).toBe("ok");
	for (let i = 0; i < 4; i++) expect(check("a", "000000")).toBe("wrong");
	expect(check("a", "000000")).toBe("wrong"); // 5th wrong try starts the lockout
	expect(check("a", "123456")).toBe("locked"); // even the right PIN waits
	expect(check("b", "123456")).toBe("ok"); // other devices unaffected
	t = 60_001;
	expect(check("a", "123456")).toBe("ok");
	expect(check("a", "é")).toBe("wrong"); // multibyte input must not throw
});

test("grid: Session View layout, one column per track, one row per scene", () => {
	const at = (t: number, s: number) => ({ trackIndex: t, sceneIndex: s }) as ClipRenderData;
	// Track 4 has no clips and scene 2 is empty: neither gets a column or row.
	const [beat, noHihat, bass, lead] = computeCellLayouts(1200, 800, [at(0, 0), at(0, 1), at(1, 0), at(2, 3)]);
	expect(noHihat.cx).toBe(beat.cx); // same track → same column
	expect(noHihat.cy).toBeGreaterThan(beat.cy); // next scene → row below
	expect(bass.cy).toBe(beat.cy); // same scene → same row
	expect(bass.cx).toBeGreaterThan(beat.cx);
	expect(lead.cy).toBe(noHihat.cy + (noHihat.cy - beat.cy)); // scene 3 is the 3rd row
});

test("grid: 64 clips on 900×600 never overlap rings or pills between cells", () => {
	const clips = Array.from({ length: 64 }, (_, i) => ({ trackIndex: i % 8, sceneIndex: i >> 3 }) as ClipRenderData);
	for (const cell of computeCellLayouts(900, 600, clips)) {
		const pill = getPillHitRect(cell);
		expect(cell.cy - cell.outerRadius).toBeGreaterThanOrEqual(cell.cellY);
		expect(pill.y + pill.h).toBeLessThanOrEqual(cell.cellY + cell.cellHeight);
	}
});
