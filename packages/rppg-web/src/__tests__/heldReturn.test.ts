import { PulseDisplay } from "../pulseDisplay";

// Face back after a face loss (STATEMACHINE.md HELD and NO FACE rows): a number of this session 60 s old or less is
// current, HELD with no age label; an older one is the last reading with its age. The calls are the testbed page's own
// (one push and one view a second, the page's display options and kind cuts), on the pattern of a received Android
// Chromium file: a live 65 at 18 to 23 s, no face from 24 s, frames still coming.
const S = 1000;
const T0 = 1_795_525_574_000;
type V = { kind: string; bpm?: number; state?: string; showAge?: boolean; ageText?: string; held?: { bpm: number; showAge: boolean } };

function session(faceLost: [number, number] | null, end: number, numberFrom: number) {
	const d = new PulseDisplay({ recentMs: 30_000, follow: 0.6, showEveryMs: 5000, medianMs: 5000, hystBpm: 0, levelCuts: { high: null, medium: 4 } });
	const rows: Record<number, V> = {};
	for (let s = 0; s <= end; s++) {
		const now = T0 + s * S;
		const face = !(faceLost && s >= faceLost[0] && s <= faceLost[1]);
		const num = s >= 18 && s <= 23 ? 65 : s >= numberFrom ? 63 : null;
		d.push(now, num, num == null ? null : 6, num, num == null ? null : "check");
		rows[s] = d.view(now, face) as V;
	}
	return rows;
}

describe("a held number when the face comes back", () => {
	it("away 15 s: rows 39 to 50 are HELD, the 65 shown as current with no age label; NO FACE keeps it with no label", () => {
		const r = session([24, 38], 56, 51);
		for (let s = 24; s <= 38; s++) expect(r[s]).toMatchObject({ kind: "measuring", state: "noFace", held: { bpm: 65, showAge: false } });
		for (let s = 39; s <= 50; s++) expect({ s, ...r[s] }).toMatchObject({ s, bpm: 65, state: "held", showAge: false });
		for (let s = 51; s <= 56; s++) expect(r[s]).toMatchObject({ kind: "live", bpm: 63, state: "live" });
	});
	it("away 70 s: the 65 (71 s old at the return) is the last reading with its age", () => {
		const r = session([24, 93], 100, 1000);
		expect(r[93]).toMatchObject({ kind: "measuring", state: "noFace", held: { bpm: 65, showAge: true, ageText: "1 min ago" } });
		expect(r[94]).toMatchObject({ kind: "last", bpm: 65, state: "measuring", showAge: true, ageText: "1 min ago" });
	});
	it("face never lost: the 65 is HELD with no age label until the new number, as before", () => {
		const r = session(null, 56, 51);
		for (let s = 24; s <= 25; s++) expect(r[s]).toMatchObject({ bpm: 65, state: "live", showAge: false });
		for (let s = 26; s <= 50; s++) expect({ s, ...r[s] }).toMatchObject({ s, bpm: 65, state: "held", showAge: false });
		for (let s = 51; s <= 56; s++) expect(r[s]).toMatchObject({ kind: "live", bpm: 63, state: "live" });
	});
	it("a number kept through a return and never replaced: the restarted clock forces a new one by 30 s of face time; one over 60 s old retires with its age", () => {
		// Only low numbers after the return (tier 1 waits): the kept 72 is HELD, then the first-number clock forces the best.
		const d = new PulseDisplay({ levelCuts: { high: null, medium: 4 } });
		for (let t = 0; t <= 10; t++) { d.push(t * S, t === 10 ? 72 : null, t === 10 ? 5 : null, t === 10 ? 72 : null); d.view(t * S, true); }
		for (let t = 11; t <= 30; t++) { d.push(t * S, 80, 1, 80); d.view(t * S, true); }
		for (let t = 31; t <= 55; t++) d.view(t * S, false);
		d.push(56 * S, 80, 1, 80);
		expect(d.view(56 * S, true)).toMatchObject({ bpm: 72, state: "held", showAge: false });
		let forcedAt: number | null = null;
		for (let t = 57; t <= 100 && forcedAt == null; t++) { d.push(t * S, 80, 1, 80); const v = d.view(t * S, true) as V & { forced?: boolean }; if (v.forced && v.bpm === 80) forcedAt = t; }
		expect(forcedAt).not.toBeNull();
		expect(forcedAt! - 56).toBeLessThanOrEqual(30);
		// No estimate after the return and the first-number clock not yet due: the 72 retires with its age past 60 s, never shown as current.
		const e = new PulseDisplay({ levelCuts: { high: null, medium: 4 } });
		e.push(10 * S, 72, 5, 72); e.view(10 * S, true);
		for (let t = 31; t <= 55; t++) e.view(t * S, false);
		for (let t = 56; t <= 70; t++) { e.push(t * S, null, null, null); expect((e.view(t * S, true) as V).showAge).toBe(false); }
		e.push(71 * S, null, null, null);
		expect(e.view(71 * S, true)).toMatchObject({ bpm: 72, showAge: true, ageText: "1 min ago" });
	});
});
