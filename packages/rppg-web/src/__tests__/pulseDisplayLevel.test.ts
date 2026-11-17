import { DISPLAY_SMOOTH, DISPLAY_TODAY } from "../kindDefaults";
import { PULSE_DISPLAY_LIVE_MS, PulseDisplay, READING_HELD_LOW_MS } from "../pulseDisplay";

// The display of a reading with its tier (SPEC-READING 2026-11-17, known answers 4 and 5): a higher tier takes the screen at
// once, a lower one waits while the higher is live, a number held past 10 s is low, and no face is the one "measuring".
const S = 1000;

describe("4. tiered pushes", () => {
	it("low first, high at once, a lower tier waits for the live stage to pass, then held numbers age to low", () => {
		const d = new PulseDisplay();
		d.push(8 * S, 72, 1);
		expect(d.view(8 * S)).toEqual({ kind: "live", bpm: 72, tier: 1, level: "low" });
		d.push(20 * S, 80, 5);
		expect(d.view(20 * S)).toEqual({ kind: "live", bpm: 80, tier: 5, level: "high" });
		for (let t = 21; t <= 25; t++) {
			d.push(t * S, 60, 1);
			expect([t, d.view(t * S)]).toEqual([t, { kind: "live", bpm: 80, tier: 5, level: "high" }]);
		}
		expect(PULSE_DISPLAY_LIVE_MS).toBe(5 * S);
		for (let t = 26; t <= 30; t++) d.push(t * S, 60, 1);
		expect(d.view(30 * S)).toEqual({ kind: "live", bpm: 60, tier: 1, level: "low" });
		// A high number held: recent while within 10 s, still high; past READING_HELD_LOW_MS, low with its age.
		const h = new PulseDisplay();
		h.push(30 * S, 80, 5);
		expect(h.view(38 * S)).toEqual({ kind: "recent", bpm: 80, agoS: 8, tier: 5, level: "high" });
		expect(h.view(30 * S + READING_HELD_LOW_MS + S)).toEqual({ kind: "last", bpm: 80, agoS: 11, tier: 5, level: "low" });
	});
	it("no face: measuring with reason noFace; the face back gives the held number with its age", () => {
		const d = new PulseDisplay({ ...DISPLAY_TODAY });
		d.push(20 * S, 80, 5);
		expect(d.view(25 * S, false)).toEqual({ kind: "measuring", reason: "noFace" });
		expect(d.view(32 * S, true)).toEqual({ kind: "recent", bpm: 80, agoS: 12, tier: 5, level: "low" });
	});
	it("the smoothed display starts over at a higher tier too", () => {
		const d = new PulseDisplay({ ...DISPLAY_SMOOTH });
		d.push(8 * S, 60, 1);
		d.push(9 * S, 61, 1);
		d.push(10 * S, 90, 5);
		expect(d.view(10 * S)).toEqual({ kind: "live", bpm: 90, tier: 5, level: "high" });
	});
	it("levelCuts: a kind's calibrated cuts decide the level; setLast readings carry level null", () => {
		const d = new PulseDisplay({ levelCuts: { high: null, medium: 2 } });
		d.setLast({ bpm: 70, atMs: 0 });
		d.push(1, 72, 0);
		d.reset();
		expect(d.view(5 * S)).toEqual({ kind: "last", bpm: 70, agoS: 5, tier: null, level: null });
		d.push(6 * S, 72, 5);
		expect(d.view(6 * S)).toEqual({ kind: "live", bpm: 72, tier: 5, level: "medium" });
		d.push(12 * S, 73, 1);
		expect(d.view(12 * S)).toEqual({ kind: "live", bpm: 73, tier: 1, level: "low" });
	});
});

describe("5. pushes without a tier are today's display", () => {
	it.each([
		["today", DISPLAY_TODAY],
		["smoothed", DISPLAY_SMOOTH],
	])("%s: the same views as an untiered display on the same pushes, with no tier or level field", (_n, opts) => {
		const a = new PulseDisplay({ ...opts });
		const b = new PulseDisplay({ ...opts });
		let x = 7;
		for (let t = 0; t < 120 * S; t += 400) {
			x = (x * 1103515245 + 12345) % 2147483648;
			const bpm = t % 30000 < 20000 ? 60 + (x % 40) / 4 : null;
			a.push(t, bpm);
			b.push(t, bpm, undefined);
			const va = a.view(t);
			expect(b.view(t)).toEqual(va);
			expect("level" in va || "tier" in va || "reason" in va).toBe(false);
		}
	});
});
