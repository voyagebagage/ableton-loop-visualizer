export function beatsTobars(beats: number, beatsPerBar: number = 4): number {
	return beats / beatsPerBar;
}

// Beats into the loop. Live reports positions in clip time, so a loop that
// starts at beat 4 is at 0 when the position reads 4. Positions before the
// loop start (start marker < loop start) wrap instead of going negative.
function loopOffset(clipPosition: number, loopLength: number, loopStart: number): number {
	const offset = (clipPosition - loopStart) % loopLength;
	return offset < 0 ? offset + loopLength : offset;
}

export function clipPhase(
	clipPosition: number,
	loopLength: number,
	loopStart: number = 0,
): number {
	return loopOffset(clipPosition, loopLength, loopStart) / loopLength;
}

export function remainingBars(
	clipPosition: number,
	loopLength: number,
	loopStart: number = 0,
	beatsPerBar: number = 4,
): number {
	return (loopLength - loopOffset(clipPosition, loopLength, loopStart)) / beatsPerBar;
}

export function phaseToAngle(phase: number): number {
	return phase * Math.PI * 2 - Math.PI / 2;
}
