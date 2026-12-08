import { PulseDisplay } from "../pulseDisplay";
import { kindDisplayOptions } from "../kindDefaults";

// Review 1.0.0 F4: a tracker rate from before a face loss, a tracker gap or a reset never comes back on screen in place of
// the newer numbers pushed after it (STATEMACHINE: a fresh estimate is LIVE; a face loss ends the hold).
const S = 1000;
type Step = { bpm: number | null; tier: number | null; trk: number | null | undefined; face: boolean };
function run(script: (t: number) => Step, until: number, d = new PulseDisplay(kindDisplayOptions("windows-chromium"))) {
	const shown: Record<number, unknown> = {};
	for (let t = 0; t <= until; t++) {
		const s = script(t);
		if (s.face) d.push(t * S, s.bpm, s.tier, s.bpm, s.bpm == null ? null : "window", s.trk);
		const v = d.view(t * S, s.face, "alive");
		shown[t] = "bpm" in v ? v.bpm : v.kind;
	}
	return { d, shown };
}

describe("review F4: no stale tracker rate after a face loss, a tracker gap or a reset", () => {
	it("after a 5 s face loss the newer number (96) shows, not the pre-loss tracker rate (80)", () => {
		const { shown } = run((t) => {
			if (t < 8) return { bpm: null, tier: 0, trk: null, face: true };
			if (t < 50) return { bpm: 80, tier: 2, trk: 80, face: true };
			if (t < 55) return { bpm: null, tier: null, trk: undefined, face: false };
			return { bpm: 96, tier: 2, trk: null, face: true };
		}, 140);
		expect(shown[30]).toBe(80);
		for (const t of [60, 70, 85, 95, 110, 120, 140]) expect([t, shown[t]]).toEqual([t, 96]);
	});

	it("a tracker gap (null) with the face in view hands the screen to the newest pushed number", () => {
		const { shown } = run((t) => {
			if (t < 8) return { bpm: null, tier: 0, trk: null, face: true };
			if (t < 40) return { bpm: 80, tier: 2, trk: 80, face: true };
			return { bpm: 96, tier: 2, trk: null, face: true };
		}, 70);
		expect(shown[39]).toBe(80);
		expect(shown[45]).toBe(96);
		expect(shown[70]).toBe(96);
	});

	it("reset() forgets the tracker rate", () => {
		const d = new PulseDisplay(kindDisplayOptions("windows-chromium"));
		run((t) => (t < 8 ? { bpm: null, tier: 0, trk: null, face: true } : { bpm: 80, tier: 2, trk: 80, face: true }), 40, d);
		d.reset();
		const { shown } = run((t) => (t < 8 ? { bpm: null, tier: 0, trk: null, face: true } : { bpm: 96, tier: 2, trk: null, face: true }), 40, d);
		expect(shown[40]).toBe(96);
	});

	it("unchanged: a fresh tracker rate still leads while the face stays (follow within the 5 bpm hold)", () => {
		const { shown } = run((t) => (t < 8 ? { bpm: null, tier: 0, trk: null, face: true } : { bpm: 96, tier: 2, trk: 80, face: true }), 40);
		expect(shown[40]).toBe(80);
	});
});
