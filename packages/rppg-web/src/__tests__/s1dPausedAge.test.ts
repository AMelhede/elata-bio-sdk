import { PulseDisplay, UNTESTED_LEVEL_CUTS } from "../pulseDisplay";

// S1d-SPEC F10, K26 and K27: one age rule for every number a person may still be in front of. PAUSED (no frames) follows the
// held rule: no label under READING_AGE_LABEL_MS, a label from it (GOALS.md 2). NO FACE labels from the first second
// (STATEMACHINE.md line 26). Fake clock.
const S = 1000;
type H = { bpm: number; agoS: number; showAge: boolean; ageText?: string };
type V = { kind: string; state?: string; held?: H };

function numberAt10() {
	const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
	for (let t = 0; t <= 10; t++) { d.push(t * S, t >= 8 ? 70 : null, t >= 8 ? 1 : null, t >= 8 ? 70 : null); d.view(t * S, true); }
	d.push(10 * S, 72, 5, 72);
	expect(d.view(10 * S, true)).toMatchObject({ kind: "live", bpm: 72 });
	return d;
}

describe("F10: the paused view follows the held rule", () => {
	it("K26: a number at 10 s, no frames from 31 s: paused at 33 s with no age label; at 71 s a label, '1 min ago'", () => {
		const d = numberAt10();
		for (let t = 11; t <= 30; t++) { d.push(t * S, 80, 2, 80); d.view(t * S, true); }
		d.view(31 * S, false, "noFrames");
		const at33 = d.view(33 * S, false, "noFrames") as V;
		expect(at33).toMatchObject({ kind: "measuring", state: "paused", held: { bpm: 72, showAge: false } });
		expect(at33.held?.ageText).toBeUndefined();
		const at71 = d.view(71 * S, false, "noFrames") as V;
		expect(at71).toMatchObject({ kind: "measuring", state: "paused", held: { bpm: 72, showAge: true, ageText: "1 min ago" } });
	});
	// K27 amended by S3-SPEC F22 (GOALS.md 28, owner 2026-11-19: "Age label never before 60 s ... in any setting"): NO FACE follows
	// the same 60 s rule as PAUSED for a number of this session (the label from the first second was STATEMACHINE.md line 26, superseded).
	it("K27 (F22): NO FACE at 25 s (frames still coming) for a number at 10 s: no age label under 60 s; '1 min ago' at 70 s", () => {
		const d = numberAt10();
		for (let t = 11; t <= 24; t++) { d.push(t * S, 80, 2, 80); d.view(t * S, true); }
		const v = d.view(25 * S, false) as V;
		expect(v).toMatchObject({ kind: "measuring", state: "noFace", held: { bpm: 72, showAge: false } });
		expect(d.view(70 * S, false)).toMatchObject({ kind: "measuring", state: "noFace", held: { bpm: 72, showAge: true, ageText: "1 min ago" } });
	});
});
