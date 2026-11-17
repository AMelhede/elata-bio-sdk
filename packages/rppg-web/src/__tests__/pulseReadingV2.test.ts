import { estimateOwnPulse, readingCapHz, READING_MIN_CAP_BPM } from "../pulseCheckCore";
import {
	binomCdf,
	calibrateLevels,
	isRight,
	LEVEL_RIGHT,
	type LevelRow,
	READING_FALLBACK_S,
	READING_UNDER_FLOOR,
	readingClass,
	readingOf,
	type ReadingState,
	readingWithheldWhy,
} from "../pulseReading";
import { levelOf, PulseDisplay, READING_FACE_STEP_MAX_MS, READING_LOW_WAITS, READING_PAUSE_ON_GAP, READING_RETURN_RESTART_MS, UNTESTED_LEVEL_CUTS } from "../pulseDisplay";
import { kindLevelCuts, kindReadingDisplayOptions, LEVELS_BY_KIND } from "../kindDefaults";

// SPEC-READING-2 (2026-11-17): level v2 by evidence class and the meter band, the clocks on face time, the line capped by
// the frame rate under 6 fps. Known answers 1, 4, 6, 7 and 8 of the spec (2 and 3 run on the received rows: evsave levelcal).

describe("1. isRight: the meter band (5 bpm or 10%, ANSI/AAMI EC13) and a flat 5", () => {
	it("meter: (6, 58) false; (6, 63) true; (8, 82) true; (-17, 73) false", () => {
		expect([isRight(6, 58), isRight(6, 63), isRight(8, 82), isRight(-17, 73)]).toEqual([false, true, true, false]);
		expect(LEVEL_RIGHT).toBe("meter");
	});
	it("within5: all four false", () => {
		expect([isRight(6, 58, "within5"), isRight(6, 63, "within5"), isRight(8, 82, "within5"), isRight(-17, 73, "within5")]).toEqual([false, false, false, false]);
	});
	it("classes: 4 and 5 proven, 1 to 3 window, 0 forced, -1 held", () => {
		expect([5, 4, 3, 2, 1, 0, -1].map(readingClass)).toEqual(["proven", "proven", "window", "window", "window", "forced", "held"]);
	});
	it("binomCdf(115, 128, 0.9) is 0.519 +- 0.002", () => {
		expect(Math.abs(binomCdf(115, 128, 0.9) - 0.519)).toBeLessThanOrEqual(0.002);
	});
});

// Rows with a 70 bpm reference: right ones 1 bpm off, wrong ones 9 off (outside 5 and 10% of 70 = 7).
const rows = (kind: string, tier: number, n: number, ok: number): LevelRow[] =>
	Array.from({ length: n }, (_, i) => ({ kind, person: "p", tier, errBpm: i < ok ? 1 : 9, refBpm: 70 }));
// The pooled proven class of 2026-11-17 (178 of 186 right by the meter band), carried by a kind of its own.
const pool = rows("pool", 5, 186, 178);

describe("8. untested kinds and the pooled proven class", () => {
	it("a kind with no reference of its own gets proven medium, window low, untested (the pooled cuts without high)", () => {
		expect(kindLevelCuts("no-such-kind")).toEqual({ high: null, medium: 4 });
		expect(UNTESTED_LEVEL_CUTS).toEqual({ high: null, medium: 4 });
		expect([levelOf(5, UNTESTED_LEVEL_CUTS), levelOf(2, UNTESTED_LEVEL_CUTS), levelOf(0, UNTESTED_LEVEL_CUTS)]).toEqual(["medium", "low", "low"]);
	});
	it("4 own proven rows, all right: still medium and untested; 5: high (pooled)", () => {
		const four = calibrateLevels([...pool, ...rows("k", 5, 4, 4)]).kinds.k;
		expect([four.high, four.medium, four.untested, four.proven.level]).toEqual([null, 4, true, "untested"]);
		const five = calibrateLevels([...pool, ...rows("k", 5, 5, 5)]).kinds.k;
		expect([five.high, five.untested, five.proven.level, five.proven.from]).toEqual([4, false, "high", "pooled"]);
	});
	it("own rows decide from 20; between 5 and 19 a pooled high drops when P(X <= k | n, 0.9) < 0.05", () => {
		const own = calibrateLevels([...pool, ...rows("k", 5, 24, 21), ...rows("k", 2, 23, 11)]).kinds.k;
		expect([own.high, own.medium, own.proven.level, own.window.level]).toEqual([null, 4, "medium", "low"]);
		expect(binomCdf(8, 12, 0.9)).toBeLessThan(0.05);
		const small = calibrateLevels([...pool, ...rows("k", 5, 12, 8)]).kinds.k;
		expect([small.high, small.proven.level]).toEqual([null, "medium"]);
		const low = calibrateLevels([...pool, ...rows("k", 4, 20, 13)]).kinds.k;
		expect([low.high, low.medium, low.proven.level]).toEqual([null, null, "low"]);
	});
	it("held (-1) and forced (0) rows are in no class; a window class at 70% of 20 is medium (cut 1)", () => {
		const c = calibrateLevels([...rows("k", 5, 20, 20), ...rows("k", -1, 30, 0), ...rows("k", 0, 30, 0), ...rows("k", 3, 20, 14)]).kinds.k;
		expect([c.proven.n, c.window.n, c.high, c.medium]).toEqual([20, 20, 4, 1]);
		expect([levelOf(5, c), levelOf(4, c), levelOf(1, c), levelOf(0, c)]).toEqual(["high", "high", "medium", "low"]);
	});
	it("every kind the table knows has a fit; the reading display carries the cuts, the plain display does not", () => {
		for (const k of ["windows-chromium", "android-chromium", "iphone-webkit", "mac-chromium", "mac-safari", "windows-firefox", "other"]) expect(LEVELS_BY_KIND[k]).toBeDefined();
		expect(kindReadingDisplayOptions("no-such-kind").levelCuts).toEqual({ high: null, medium: 4 });
	});
});

describe("7. readingOf under a frame cap", () => {
	const base: ReadingState = { verdict: "not-measured", bpm: null, wallMatch: false };
	const t = READING_FALLBACK_S;
	it("engine 150 with capBpm 109: null; engine 80: tier 0 with maxBpm", () => {
		expect(readingOf(base, { engineBpm: 150, faceInViewS: t, capBpm: 109 })).toBeNull();
		expect(readingOf(base, { engineBpm: 80, faceInViewS: t, capBpm: 109 })).toEqual({ bpm: 80, tier: 0, source: "engine", flags: [], maxBpm: 109 });
	});
	it("under the floor (cap under 48 bpm) nothing, and the reason is lowFrameRate (READING_UNDER_FLOOR measuring)", () => {
		expect(READING_UNDER_FLOOR).toBe("measuring");
		expect(readingOf(base, { engineBpm: 40, faceInViewS: t, capBpm: 43 })).toBeNull();
		expect([readingWithheldWhy(43), readingWithheldWhy(109), readingWithheldWhy(null)]).toEqual(["lowFrameRate", null, null]);
	});
	it("a capped window line is tier 1 with flag lowFps and maxBpm", () => {
		const r = readingOf({ ...base, windowLine: { bpm: 62, bpmFine: 61.5, snrDb: 2, capBpm: 76.1 }, windowS: 16, windowAgreeing: 3 });
		expect(r).toEqual({ bpm: 61.5, tier: 1, source: "window", flags: ["lowFps"], maxBpm: 76.1 });
	});
});

// A face's three regions carrying one sine of `bpm`, with noise, evenly sampled at `fps` for 16 s (gapAtS: a 1.2 s hole there).
function samples(fps: number, bpm: number, gapAtS: number | null = null) {
	let seed = 7;
	const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
	const out: number[][] = [];
	for (let k = 0; k <= 16 * fps; k++) {
		const t = (k * 1000) / fps;
		if (gapAtS != null && t >= gapAtS * 1000 && t < (gapAtS + 1.2) * 1000) continue;
		const p = Math.sin(2 * Math.PI * (bpm / 60) * (t / 1000));
		const row = [t];
		for (let r = 0; r < 3; r++) row.push(150 + 0.2 * p + 0.05 * rnd(), 110 + 0.5 * p + 0.05 * rnd(), 90 + 0.1 * p + 0.05 * rnd());
		out.push([...row, NaN, NaN, NaN, NaN, NaN, NaN]);
	}
	return out as never;
}
const capped = (fps: number, bpm: number, cap = true, gap: number | null = null) => {
	const s = samples(fps, bpm, gap) as unknown as number[][];
	return estimateOwnPulse(s as never, 16, s[s.length - 1][0], undefined, undefined, true, true, false, false, null, false, false, cap);
};

describe("6. the capped line under 6 fps", () => {
	it("3.7 fps: 60 and 90 read within 4, capBpm 109 +- 1; 130 reads its fold 92 +- 4", () => {
		const a = capped(3.7, 60);
		const b = capped(3.7, 90);
		const c = capped(3.7, 130);
		expect(Math.abs((a?.bpm ?? 0) - 60)).toBeLessThanOrEqual(4);
		expect(Math.abs((b?.bpm ?? 0) - 90)).toBeLessThanOrEqual(4);
		expect(Math.abs((a?.capBpm ?? 0) - 109)).toBeLessThanOrEqual(1);
		expect(Math.abs((c?.bpm ?? 0) - 92)).toBeLessThanOrEqual(4);
	});
	it("2.6 fps: capBpm 76 +- 1; 60 within 4; 90 reads 66 +- 4", () => {
		const a = capped(2.6, 60);
		const b = capped(2.6, 90);
		expect(Math.abs((a?.capBpm ?? 0) - 76)).toBeLessThanOrEqual(1);
		expect(Math.abs((a?.bpm ?? 0) - 60)).toBeLessThanOrEqual(4);
		expect(Math.abs((b?.bpm ?? 0) - 66)).toBeLessThanOrEqual(4);
	});
	it("1.5 fps: null (the cap is under READING_MIN_CAP_BPM); 3.7 fps with one 1.2 s gap: null", () => {
		expect(READING_MIN_CAP_BPM).toBe(48);
		expect(capped(1.5, 60)).toBeNull();
		expect(capped(3.7, 60, true, 6)).toBeNull();
		expect(readingCapHz([0, 0.5, 1.0, 2.2, 2.7, 3.2, 3.7, 4.2])).toBeNull();
	});
	it("without capByRate the window refuses under 6 fps, as today", () => {
		expect(capped(3.7, 60, false)).toBeNull();
	});
	it("6 fps and up: equal to today", () => {
		for (const fps of [6, 10, 30]) expect(capped(fps, 75, true)).toEqual(capped(fps, 75, false));
	});
});

describe("4. the forced rules on face time", () => {
	const S = 1000;
	it("frames stop for 33 s after 1 s: nothing forced at wall 30 or 35 s; forced when face time reaches 30 s (wall about 63 s)", () => {
		const d = new PulseDisplay();
		const at: Record<number, string> = {};
		for (const t of [0, 1]) {
			d.push(t * S, null, null, 70);
			d.view(t * S, true);
		}
		let forcedAt: number | null = null;
		for (let t = 34; t <= 70; t++) {
			d.push(t * S, null, null, 70);
			const v = d.view(t * S, true);
			at[t] = v.kind;
			if (forcedAt == null && v.kind === "live") forcedAt = t;
		}
		expect(at[35]).toBe("measuring");
		expect(forcedAt).not.toBeNull();
		expect(Math.abs((forcedAt ?? 0) - 63)).toBeLessThanOrEqual(1);
		expect(READING_FACE_STEP_MAX_MS).toBe(2000);
	});
	it("a number, no face for 70 s, a face again: the last reading with its age, state measuring, until a new number", () => {
		const d = new PulseDisplay();
		for (let t = 0; t <= 10; t++) {
			d.push(t * S, 72, 5, 72);
			d.view(t * S, true);
		}
		for (let t = 11; t <= 80; t++) {
			d.push(t * S, null, null, null);
			d.view(t * S, false);
		}
		d.push(81 * S, null, null, null);
		const v = d.view(81 * S, true);
		expect(v).toMatchObject({ kind: "last", bpm: 72, state: "measuring", showAge: true });
		d.push(82 * S, 75, 5, 75);
		expect(d.view(82 * S, true)).toMatchObject({ kind: "live", bpm: 75, state: "live" });
	});
	it("a face for 61 s with the best estimate and no new number: forced at 60 s, level low", () => {
		const d = new PulseDisplay();
		d.push(0, 72, 5, 72);
		d.view(0, true);
		let forcedAt: number | null = null;
		for (let t = 1; t <= 61; t++) {
			d.push(t * S, null, null, 68);
			const v = d.view(t * S, true);
			if (forcedAt == null && v.kind === "live" && (v as { forced?: boolean }).forced) forcedAt = t;
		}
		expect(forcedAt).toBe(60);
		expect(d.view(61 * S, true)).toMatchObject({ bpm: 68, level: "low", forced: true });
	});
	it("no frames (noFrames) is no face: the reason is noFrames and the time is not face time", () => {
		const d = new PulseDisplay();
		d.push(0, null, null, 70);
		expect(d.view(0, false, "noFrames")).toMatchObject({ kind: "measuring", reason: "noFrames", state: "noFace" });
	});
	it("under the floor with a stored reading: Measuring, reason lowFrameRate, the stored reading with its age", () => {
		const d = new PulseDisplay();
		d.setLast({ bpm: 66, atMs: -120 * S });
		d.push(0, null, null, null);
		expect(d.view(0, true, "lowFrameRate")).toMatchObject({ kind: "measuring", reason: "lowFrameRate", state: "measuring", held: { bpm: 66, showAge: true, ageText: "2 min ago" } });
	});
});

describe("owner rule 2026-11-17: a low number waits for the forced points, medium and high show at once (READING_LOW_WAITS)", () => {
	const S = 1000;
	it("window lines (low on an untested kind) from 8 s: Measuring until 30 s of face time, then the best estimate, forced, low", () => {
		expect(READING_LOW_WAITS).toBe(true);
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		let first: number | null = null;
		for (let t = 0; t <= 35; t++) {
			d.push(t * S, t >= 8 ? 71 : null, t >= 8 ? 2 : null, t >= 8 ? 71 : null);
			const v = d.view(t * S, true);
			if (first == null && v.kind !== "measuring" && v.kind !== "last") first = t;
		}
		expect(first).toBe(30);
		expect(d.view(30 * S, true)).toMatchObject({ bpm: 71, level: "low", forced: true });
	});
	it("a proven number (medium on an untested kind) at 10 s shows at once; later low numbers wait for the 60 s floor", () => {
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		for (let t = 0; t <= 9; t++) {
			d.push(t * S, t >= 8 ? 70 : null, t >= 8 ? 1 : null, t >= 8 ? 70 : null);
			d.view(t * S, true);
		}
		d.push(10 * S, 72, 5, 72);
		expect(d.view(10 * S, true)).toMatchObject({ kind: "live", bpm: 72, level: "medium", state: "live" });
		let next: number | null = null;
		for (let t = 11; t <= 75; t++) {
			d.push(t * S, 80, 2, 80);
			const v = d.view(t * S, true) as { bpm?: number; forced?: boolean };
			if (next == null && v.bpm === 80) next = t;
		}
		expect(next).toBe(70);
	});
});

describe("frame gaps 2026-11-17 (lane/lean/STALLS.md): both clocks pause on a gap over 2 s, PAUSED keeps the last number (READING_PAUSE_ON_GAP)", () => {
	const S = 1000;
	it("a 25 s gap from 20 s before the first number: PAUSED, then the first number at 30 s of face time (wall 55 s)", () => {
		expect(READING_PAUSE_ON_GAP).toBe(true);
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		let first: number | null = null;
		for (let t = 0; t <= 60; t++) {
			const gap = t >= 20 && t < 45;
			d.push(t * S, !gap && t >= 8 ? 71 : null, !gap && t >= 8 ? 2 : null, !gap && t >= 8 ? 71 : null);
			const v = gap ? d.view(t * S, false, "noFrames") : d.view(t * S, true);
			if (t === 23) expect(v).toMatchObject({ kind: "measuring", reason: "noFrames", state: "paused" });
			if (first == null && v.kind !== "measuring" && v.kind !== "last") first = t;
		}
		// Face time: 0..20 (20 s), then from 45 the step 44->45 is a hole; 30 s of face time at wall 55.
		expect(first).toBe(55);
	});
	it("a 25 s gap after a number: PAUSED with the number and its age; on return the last number with its age, then the 30 s clock restarts on frames (READING_RETURN_RESTART_MS)", () => {
		expect(READING_RETURN_RESTART_MS).toBe(10_000);
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		for (let t = 0; t <= 10; t++) { d.push(t * S, t >= 8 ? 70 : null, t >= 8 ? 1 : null, t >= 8 ? 70 : null); d.view(t * S, true); }
		d.push(10 * S, 72, 5, 72);
		expect(d.view(10 * S, true)).toMatchObject({ kind: "live", bpm: 72 });
		for (let t = 11; t <= 30; t++) { d.push(t * S, 80, 2, 80); d.view(t * S, true); }
		let v = d.view(31 * S, false, "noFrames");
		expect(v).toMatchObject({ kind: "measuring", state: "noFace" }); // 1 s without frames: not yet a gap
		v = d.view(33 * S, false, "noFrames");
		expect(v).toMatchObject({ kind: "measuring", state: "paused", held: { bpm: 72, showAge: true } });
		v = d.view(50 * S, false, "noFrames");
		expect(v).toMatchObject({ kind: "measuring", state: "paused", held: { bpm: 72, agoS: 40, ageText: "40 s ago" } });
		// Back at 56 s after 26 s away: the last number with its age; low numbers wait for 30 s of face time from the return (86 s).
		d.push(56 * S, 80, 2, 80);
		expect(d.view(56 * S, true)).toMatchObject({ kind: "last", bpm: 72, agoS: 46 });
		let next: number | null = null;
		for (let t = 57; t <= 100; t++) { d.push(t * S, 80, 2, 80); const w = d.view(t * S, true) as { bpm?: number; kind: string }; if (next == null && w.kind !== "last" && w.bpm === 80) next = t; }
		expect(next).toBe(86);
	});
	it("a 5 s gap (under READING_RETURN_RESTART_MS): both clocks resume where they paused, the number stays", () => {
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		d.push(0, 72, 5, 72); d.view(0, true);
		for (let t = 1; t <= 20; t++) { d.push(t * S, 80, 2, 80); d.view(t * S, true); }
		d.view(21 * S, false, "noFrames"); d.view(25 * S, false, "noFrames");
		let next: number | null = null;
		for (let t = 26; t <= 80; t++) { d.push(t * S, 80, 2, 80); const w = d.view(t * S, true) as { bpm?: number }; if (next == null && w.bpm === 80) next = t; }
		// Face time: 0 to 20 (20 s), the 20 to 26 step is a hole, then 40 s more: 66.
		expect(next).toBe(66);
	});
	it("a face lost with frames still coming is NO FACE, not PAUSED", () => {
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		for (let t = 0; t <= 5; t++) { d.push(t * S, null, null, null); d.view(t * S, true); }
		expect(d.view(9 * S, false)).toMatchObject({ kind: "measuring", state: "noFace" });
	});
});
