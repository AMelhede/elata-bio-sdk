import { PulseDisplay, UNTESTED_LEVEL_CUTS } from "../pulseDisplay";

// S3-SPEC F22 (2026-11-19): one age clock, from the screen, and one label rule in every state. GOALS.md 28 (owner 2026-11-19):
// "Age label never before 60 s; after the first 30 s number a new number or a re-commit of the previous one within 60 s, always,
// in any setting". A reading stored by an earlier session keeps its label from the first second. Fake clock, ms.
type H = { bpm: number; agoS: number; showAge: boolean; ageText?: string };
type V = { kind: string; state?: string; held?: H; showAge?: boolean; ageText?: string; bpm?: number };
const S = 1000;

describe("F22: the age counts from the screen; no label under 60 s in NO FACE and PAUSED", () => {
	it("K59: best at 26.9 s, no frames 27.0 to 30.0 s, the view at 30.1 s forces it; paused from 89.0 s: no label to 90.0 s, a label at 90.1 s", () => {
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		for (let t = 0; t <= 269; t++) { d.push(t * 100, null, null, 72); d.view(t * 100, true); }
		for (let t = 270; t <= 300; t++) d.view(t * 100, true, "stalled");
		const at30 = d.view(30_100, true) as V;
		expect(at30).toMatchObject({ bpm: 72 });
		for (let t = 302; t < 800; t++) d.view(t * 100, true);
		for (let t = 800; t < 890; t++) d.view(t * 100, false, "stalled");
		for (const [ms, label] of [[89_000, false], [89_500, false], [90_000, false], [90_100, true]] as const) {
			const v = d.view(ms, false, "stalled") as V;
			expect(v).toMatchObject({ kind: "measuring", state: "paused", held: { bpm: 72, showAge: label } });
			if (label) expect(v.held?.ageText).toBe("1 min ago");
		}
	});
	it("K60: a number on screen at 29.6 s, face gone from 40.0 s: no label from 43.0 to 89.5 s, a label at 89.7 s", () => {
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		for (let t = 0; t < 296; t++) { d.push(t * 100, null, null, 70); d.view(t * 100, true); }
		d.push(29_600, 72, 5, 72);
		expect(d.view(29_600, true)).toMatchObject({ kind: "live", bpm: 72 });
		for (let t = 297; t < 400; t++) d.view(t * 100, true);
		for (let t = 400; t < 430; t++) d.view(t * 100, false);
		for (let t = 430; t <= 895; t += 5) {
			const v = d.view(t * 100, false) as V;
			expect(v).toMatchObject({ kind: "measuring", state: "noFace", held: { bpm: 72, showAge: false } });
		}
		const v = d.view(89_700, false) as V;
		expect(v).toMatchObject({ kind: "measuring", state: "noFace", held: { bpm: 72, showAge: true, ageText: "1 min ago" } });
	});
	it("K61: a reading stored by an earlier session, 20 s old, is labelled at the first view (measuring and with no face)", () => {
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		d.setLast({ bpm: 66, atMs: 0 });
		d.push(20_000, null, null, 70);
		expect(d.view(20_000, true)).toMatchObject({ kind: "last", bpm: 66, state: "measuring", showAge: true, ageText: "20 s ago" });
		const e = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		e.setLast({ bpm: 66, atMs: 0 });
		e.push(20_000, null, null, 70);
		expect(e.view(20_000, false)).toMatchObject({ kind: "measuring", state: "noFace", held: { bpm: 66, showAge: true, ageText: "20 s ago" } });
	});
});
