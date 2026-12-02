export function beatsTobars(beats: number, beatsPerBar: number = 4): number {
	return beats / beatsPerBar;
}

// Live reports positions in clip time: a loop from beat 4 to 12 starts when the
// position reads 4. Before that (start marker < loop start) Live plays straight
// on to loop_end, so the ring waits at 12 o'clock and the countdown runs to loop_end.
export function clipPhase(
	clipPosition: number,
	loopLength: number,
	loopStart: number = 0,
): number {
	if (clipPosition < loopStart) return 0;
	return ((clipPosition - loopStart) % loopLength) / loopLength;
}

export function remainingBars(
	clipPosition: number,
	loopLength: number,
	loopStart: number = 0,
	beatsPerBar: number = 4,
): number {
	const loopEnd = loopStart + loopLength;
	const beatsLeft =
		clipPosition < loopStart
			? loopEnd - clipPosition
			: loopLength - ((clipPosition - loopStart) % loopLength);
	return beatsLeft / beatsPerBar;
}

export function phaseToAngle(phase: number): number {
	return phase * Math.PI * 2 - Math.PI / 2;
}
