import { PulseDisplay, UNTESTED_LEVEL_CUTS, READING_RETURN_ON_VISIBLE, READING_AGE_LABEL_MS } from "../pulseDisplay";

// SPEC-BG return moment (owner 2026-11-18 ~14:20, option 1), known answers from lane/lean/bg/RC.md. Both fail on fork adff0b9.
const S = 1000;
const setVis = (v: "hidden" | "visible") => {
	Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });
	document.dispatchEvent(new Event("visibilitychange"));
};
type V = { kind: string; bpm?: number; showAge?: boolean; agoS?: number; atMs?: number };

describe("return moment", () => {
	it("constants", () => {
		expect([READING_RETURN_ON_VISIBLE, READING_AGE_LABEL_MS]).toEqual([true, 60_000]);
	});
	it("bench R2 (chromium/firefox WebGL): low numbers only, frames keep coming while hidden (a burst reads through the return): a new number within 30 s of face time after the return, not at the 60 s floor (adff0b9: 45 s)", () => {
		setVis("visible");
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		let firstAt: number | null = null; let at: number | undefined;
		for (let t = 0; t <= 40; t++) { d.push(t * S, 72, 1, 72); const v = d.view(t * S, true) as V; if (firstAt == null && v.kind === "live") firstAt = t; at = v.atMs; }
		expect(firstAt).toBe(29); // one call early (the margin)
		// hidden 40..100 with frames every second; the forced 60 s rule puts a number at 90; the page returns at 105.
		let lastNew = 29; let prev: number | undefined;
		setVis("hidden");
		for (let t = 41; t <= 105; t++) { d.push(t * S, 72, 1, 72); const v = d.view(t * S, true) as V; if (v.atMs != null && v.atMs !== at) { lastNew = t; at = v.atMs; } prev = v.bpm; }
		expect(lastNew).toBe(88); // 29 + 60 face-s, one call early
		setVis("visible");
		let fresh: number | null = null;
		for (let t = 106; t <= 170; t++) { d.push(t * S, 72, 1, 72); const v = d.view(t * S, true) as V; if (fresh == null && v.atMs != null && v.atMs > 106 * S) fresh = t; }
		expect(prev).toBe(72);
		expect(fresh).not.toBeNull();
		expect((fresh as number) - 106).toBeLessThanOrEqual(30);
	});
	it("received 50541769 return 3: 18.8 s hidden, number 29 s old: no age label at the return (adff0b9: showAge true)", () => {
		setVis("visible");
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		for (let t = 0; t <= 40; t++) { d.push(t * S, 72, 5, 72); d.view(t * S, true); }
		// number set at 40; frames stop at 41 (hidden), back at 60 (19 s away)
		d.push(41 * S, 72, 2, 72); d.view(41 * S, true);
		const v = d.view(60 * S, true) as V;
		expect(v.bpm).toBe(72);
		expect(v.showAge).toBe(false);
		// and a 70 s old number at a return does show its label
		const e = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		for (let t = 0; t <= 10; t++) { e.push(t * S, 72, 5, 72); e.view(t * S, true); }
		e.push(11 * S, 72, 2, 72); e.view(11 * S, true);
		expect((e.view(81 * S, true) as V).showAge).toBe(true);
	});
	it("markReturn() acts as a page return for an app or a replay without document events", () => {
		setVis("visible");
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		for (let t = 0; t <= 100; t++) { d.push(t * S, 72, 1, 72); d.view(t * S, true); }
		d.markReturn();
		let fresh: number | null = null;
		for (let t = 101; t <= 170; t++) { d.push(t * S, 72, 1, 72); const v = d.view(t * S, true) as V; if (fresh == null && v.atMs != null && v.atMs > 101 * S) fresh = t; }
		expect((fresh as number) - 101).toBeLessThanOrEqual(30);
	});
});
