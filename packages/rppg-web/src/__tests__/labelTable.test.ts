import { PulseDisplay, UNTESTED_LEVEL_CUTS } from "../pulseDisplay";

// One table for the age label (owner 2026-11-19: age labels only over 60 s; STATEMACHINE.md): a number that is not live
// is labelled exactly when it is 60 s old or more, whether this session measured it or an earlier one stored it, with a
// face in view or not. Every cell is one known answer; a label under 60 s or a missing label from 60 s fails here.
const S = 1000;
const AGES = [0, 1, 20, 59, 60, 61, 119, 120, 3600, 7200];
const text = (s: number) => (s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`);

describe("the age label table", () => {
	for (const faceInView of [true, false])
		for (const ageS of AGES) {
			it(`stored by an earlier session, ${ageS} s old, face ${faceInView ? "in view" : "out"}: label ${ageS >= 60 ? "shown" : "not shown"}`, () => {
				const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
				d.setLast({ bpm: 64, atMs: -ageS * S });
				d.push(0, null, null, null);
				const v = d.view(0, faceInView) as { bpm?: number; showAge?: boolean; ageText?: string; held?: { bpm: number; showAge: boolean; ageText?: string } };
				const shown = v.held ?? v;
				expect(shown.bpm).toBe(64);
				expect(Boolean(shown.showAge)).toBe(ageS >= 60);
				if (ageS >= 60) expect(shown.ageText).toBe(text(ageS));
				else expect(shown.ageText).toBeUndefined();
			});
		}
	for (const ageS of AGES) {
		it(`measured this session, ${ageS} s old, face out: label ${ageS >= 60 ? "shown" : "not shown"}`, () => {
			const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
			for (let t = 0; t <= 40; t++) { d.push(t * S, 70, 1, 70); d.view(t * S, true); }
			const atMs = (d.view(40 * S, true) as { atMs?: number }).atMs as number; // when the number was taken
			const v = d.view(atMs + ageS * S, false) as { held?: { bpm: number; showAge: boolean }; showAge?: boolean; bpm?: number };
			const shown = (v.held ?? v) as { bpm?: number; showAge?: boolean };
			expect(shown.bpm).toBe(70);
			expect(Boolean(shown.showAge)).toBe(ageS >= 60);
		});
	}
});
