import { PulseDisplay } from "../pulseDisplay";
import { kindDisplayOptions } from "../kindDefaults";

const S = 1000;
type Step = { bpm: number | null; tier: number | null; trk: number | null | undefined; face: boolean };
function run(script: (t: number) => Step, until: number) {
	const d = new PulseDisplay(kindDisplayOptions("windows-chromium"));
	const shown: Record<number, unknown> = {};
	for (let t = 0; t <= until; t++) {
		const s = script(t);
		if (s.face) d.push(t * S, s.bpm, s.tier, s.bpm, s.bpm == null ? null : "window", s.trk);
		const v = d.view(t * S, s.face, "alive");
		shown[t] = "bpm" in v ? v.bpm : v.kind;
	}
	return shown;
}

describe("follow before the first proven reading: a face loss of 1 s keeps the tracker rate from before it", () => {
	it("80 bpm tracker, face away 1 s, newer unproven numbers of 144 do not replace it", () => {
		const shown = run((t) => {
			if (t < 8) return { bpm: null, tier: 0, trk: null, face: true };
			if (t === 60) return { bpm: null, tier: null, trk: undefined, face: false };
			if (t < 60) return { bpm: 80, tier: 1, trk: 80, face: true };
			return { bpm: 144, tier: 1, trk: null, face: true };
		}, 80);
		expect(shown[59]).toBe(80);
		for (const t of [62, 66, 70, 76]) expect([t, shown[t]]).toEqual([t, 80]);
	});
});
