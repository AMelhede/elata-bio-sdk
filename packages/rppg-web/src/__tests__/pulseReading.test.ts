import { PulseCheck, type PulseCheckState, shownPulseBpm } from "../pulseCheck";
import { replayPulseCheck, RecordingPulseCheck } from "../pulseCheckRecording";
import {
	binomCdf,
	calibrateLevels,
	type LevelRow,
	type PulseReading,
	READING_FALLBACK_S,
	READING_FIRST_S,
	readingOf,
	type ReadingState,
} from "../pulseReading";
import { levelOf, UNCALIBRATED_LEVEL_CUTS } from "../pulseDisplay";

// Jest provides require; this package's tests carry no Node type declarations.
declare const require: (id: string) => unknown;

// The reading on every camera (SPEC-READING 2026-11-17): every second has the best estimate there is, with a tier that a
// kind's calibrated cuts turn into low, medium or high. Known answers 1, 2, 3 and 6 of the spec.

const base: ReadingState = { verdict: "not-measured", bpm: null, wallMatch: false };
const proven: ReadingState = { ...base, verdict: "measured", bpm: 72 };
const full = { windowLine: { bpm: 70, bpmFine: 70.4, snrDb: 0 }, windowS: 16, windowAgreeing: 3 };

describe("1. readingOf: the tier table", () => {
	it("tier 5: proven, no flag, head still; the rate is the proven one", () => {
		expect(readingOf({ ...proven, ...full })).toEqual({ bpm: 72, tier: 5, source: "check", flags: [] });
	});
	it.each([
		["wallMatch", { wallMatch: true }],
		["roomMatch", { roomMatch: true }],
		["screenLight", { screenLight: true }],
		["headMatch", { headMatch: true }],
		["heldFrames", { heldFrames: true }],
		["waitingForBlink", { waitingForBlink: true }],
		["windowHeadTimed", { windowHeadTimed: true }],
		["steadyLightBlocked", { steadyLightBlocked: true }],
		["vetoed", { vetoed: { bpm: 140, snrDb: 1, by: "fpsCeiling" as const } }],
	])("tier 4: proven with flag %s alone", (flag, f) => {
		const r = readingOf({ ...proven, ...full, ...f } as ReadingState) as PulseReading;
		expect([r.tier, r.source, r.bpm, r.flags]).toEqual([4, "check", 72, [flag]]);
	});
	it("tier 4: proven, no flag, head moving", () => {
		expect(readingOf({ ...proven, ...full }, { headMoving: true })?.tier).toBe(4);
	});
	it("startGated: not proven (shownPulseBpm is null), so the window at tier 1 with the flag", () => {
		const r = readingOf({ ...proven, ...full, startGated: true }) as PulseReading;
		expect(shownPulseBpm({ ...proven, startGated: true })).toBeNull();
		expect([r.tier, r.source, r.bpm, r.flags]).toEqual([1, "window", 70.4, ["startGated"]]);
	});
	it("tier 3: a full window, two regions or more agreeing, SNR at -3 dB or more, no flag; the fine rate", () => {
		expect(readingOf({ ...base, ...full, windowAgreeing: 2, windowLine: { bpm: 70, bpmFine: 70.4, snrDb: -3 } })).toEqual({ bpm: 70.4, tier: 3, source: "window", flags: [] });
	});
	it("tier 2: a full window at -5 dB or more (one region, or under -3 dB)", () => {
		expect(readingOf({ ...base, ...full, windowAgreeing: 1 })?.tier).toBe(2);
		expect(readingOf({ ...base, ...full, windowLine: { bpm: 70, bpmFine: null, snrDb: -5 } })).toEqual({ bpm: 70, tier: 2, source: "window", flags: [] });
	});
	it("tier 1: a 9 s window, a weak full window, a flagged one, and a vetoed line", () => {
		expect(readingOf({ ...base, ...full, windowS: 9 })?.tier).toBe(1);
		expect(readingOf({ ...base, ...full, windowLine: { bpm: 70, bpmFine: 70.2, snrDb: -6 } })?.tier).toBe(1);
		expect(readingOf({ ...base, ...full, wallMatch: true })?.tier).toBe(1);
		expect(readingOf({ ...base, windowS: 16, windowLine: null, vetoed: { bpm: 96.7, snrDb: 2, by: "slowDouble" } })).toEqual({ bpm: 96.7, tier: 1, source: "window", flags: ["vetoed"] });
	});
	it("tier 0: the engine's rate after READING_FALLBACK_S with a face in view and no window line; null before it", () => {
		expect(readingOf(base, { engineBpm: 66, faceInViewS: READING_FALLBACK_S })).toEqual({ bpm: 66, tier: 0, source: "engine", flags: [] });
		expect(readingOf(base, { engineBpm: 66, faceInViewS: READING_FALLBACK_S - 0.5 })).toBeNull();
	});
	it("null: no line, no engine", () => {
		expect(readingOf(base)).toBeNull();
		expect(readingOf({ ...base, windowLine: null, windowS: 16 }, { engineBpm: null, faceInViewS: 60 })).toBeNull();
	});
});

type Fx = { rawRois: number[][]; motion?: number[][]; background?: number[][]; motionLandmarks?: number[] };
const rgbAt = (r: readonly number[], i: number) => ({ r: r[i] / 255, g: r[i + 1] / 255, b: r[i + 2] / 255 });
/** The fixture as the runner hands it to the check (as pulseCheckRecording.test.ts does): regions, wall, head. */
function drive(fx: Fx, check: PulseCheck): { t: number; state: PulseCheckState }[] {
	const wallAt = new Map((fx.background ?? []).map((w) => [w[0], w]));
	const motion = fx.motion ?? [];
	const lm = fx.motionLandmarks ?? [];
	let mi = 0;
	const out: { t: number; state: PulseCheckState }[] = [];
	for (const r of fx.rawRois) {
		const t = r[0];
		while (mi + 1 < motion.length && motion[mi + 1][0] <= t) mi++;
		const row = motion[mi];
		let head: { x: number; y: number; faceWidth: number } | null = null;
		if (row && row[0] <= t && t - row[0] < 200) {
			let x = 0;
			let y = 0;
			const n = (row.length - 1) / 2;
			for (let i = 1; i + 1 < row.length; i += 2) {
				x += row[i];
				y += row[i + 1];
			}
			const l = 1 + 2 * lm.indexOf(234);
			const rr = 1 + 2 * lm.indexOf(454);
			head = { x: x / n, y: y / n, faceWidth: Math.hypot(row[rr] - row[l], row[rr + 1] - row[l + 1]) };
		}
		const w = wallAt.get(t);
		const before = check.evaluations;
		check.push(t, [rgbAt(r, 1), rgbAt(r, 4), rgbAt(r, 7)], w ? rgbAt(w, 1) : undefined, w ? undefined : "no-room", head);
		if (check.evaluations !== before) out.push({ t, state: check.getState() });
	}
	return out;
}

describe("2. a pulse at 70 under a nod (fixture nod90-pulse70)", () => {
	const fx = require("./fixtures/nod90-pulse70.json") as Fx;
	const ev = drive(fx, new PulseCheck());
	const t0 = fx.rawRois[0][0];
	it("first reading at 8 to 9.5 s, within 5 of 70 by 16 s, tier 5 once the check shows its own number", () => {
		const first = ev.find((e) => e.state.reading != null);
		expect(first).toBeDefined();
		const at = ((first as { t: number }).t - t0) / 1000;
		expect(at).toBeGreaterThanOrEqual(READING_FIRST_S);
		expect(at).toBeLessThanOrEqual(9.5);
		const by16 = ev.filter((e) => (e.t - t0) / 1000 >= 16 && e.state.reading != null);
		expect(by16.length).toBeGreaterThan(0);
		expect(Math.abs((by16[0].state.reading as PulseReading).bpm - 70)).toBeLessThanOrEqual(5);
		const shown = ev.filter((e) => shownPulseBpm(e.state) != null);
		expect(shown.length).toBeGreaterThan(0);
		for (const e of shown) expect([(e.state.reading as PulseReading).tier, (e.state.reading as PulseReading).bpm]).toEqual([5, shownPulseBpm(e.state)]);
	});
	it("a replay gives every read its reading, and the reading leaves bpm as it was", () => {
		const rec = new RecordingPulseCheck();
		drive(fx, rec);
		rec.noteRead(null, null, 71);
		const rp = replayPulseCheck(rec.getRecording(), { rules: {} });
		expect(rp.reads[rp.reads.length - 1]?.engineRecorded).toBe(true);
		expect(rp.reads[rp.reads.length - 1]?.reading).toEqual(rec.getState().reading ?? null);
		expect(rp.reads[rp.reads.length - 1]?.bpm).toBe(shownPulseBpm(rec.getState()));
	});
});

describe("3. a nod with no pulse (fixture nod60-nopulse)", () => {
	const fx = require("./fixtures/nod60-nopulse.json") as Fx;
	const ev = drive(fx, new PulseCheck());
	it("readings show at tier 1 or 4, never 5; bpm stays null as today", () => {
		const tiers = ev.map((e) => e.state.reading?.tier).filter((x) => x != null);
		expect(tiers.length).toBeGreaterThan(0);
		for (const t of tiers) expect([1, 4]).toContain(t);
		for (const e of ev) expect(e.state.bpm).toBeNull();
	});
});

const rows = (kind: string, tier: number, n: number, ok: number): LevelRow[] =>
	Array.from({ length: n }, (_, i) => ({ kind, person: "p", tier, errBpm: i < ok ? 1 : 9, refBpm: 70 }));

// SPEC-READING-2 replaced the cumulative tier cuts by two evidence classes (pulseReadingV2.test.ts holds its known answers);
// each case below keeps its intent under level v2.
describe("6. calibrateLevels (level v2)", () => {
	it("40 rows (proven 19 of 20 right; window 15 of 20) give high (proven), medium (the window): cuts 4 and 1", () => {
		const c = calibrateLevels([...rows("k", 5, 20, 19), ...rows("k", 3, 20, 15)]);
		expect([c.kinds.k.high, c.kinds.k.medium, c.kinds.k.n, c.kinds.k.untested]).toEqual([4, 1, 40, false]);
		expect([levelOf(5, c.kinds.k), levelOf(4, c.kinds.k), levelOf(3, c.kinds.k), levelOf(1, c.kinds.k), levelOf(0, c.kinds.k)]).toEqual(["high", "high", "medium", "medium", "low"]);
	});
	it("4 rows give high off and the kind untested", () => {
		const c = calibrateLevels([...rows("k", 5, 20, 19), ...rows("k", 3, 20, 15), ...rows("few", 5, 4, 4)]);
		expect([c.kinds.few.high, c.kinds.few.untested]).toEqual([null, true]);
		expect(c.kinds.few.medium).toBe(4);
	});
	it("12 own rows (pooled proven at 0.9 or more, own 8 of 12) give no high; 12 of 12 take the pooled high", () => {
		const c = calibrateLevels([...rows("k", 5, 60, 59), ...rows("k", 3, 20, 15), ...rows("small", 5, 12, 8)]);
		expect(c.pooled.proven.right / c.pooled.proven.n).toBeGreaterThanOrEqual(0.9);
		expect(binomCdf(8, 12, 0.9)).toBeLessThan(0.05);
		expect([c.kinds.small.high, c.kinds.small.proven.level]).toEqual([null, "medium"]);
		const d = calibrateLevels([...rows("k", 5, 60, 59), ...rows("k", 3, 20, 10), ...rows("small", 5, 12, 12)]);
		expect([d.kinds.small.high, d.kinds.small.proven.from]).toEqual([4, "pooled"]);
	});
	it("held past 10 s (tier -1) is in no class, and uncalibrated cuts are high 5, medium 3", () => {
		const c = calibrateLevels([...rows("k", 5, 20, 20), ...rows("k", -1, 30, 0)]);
		expect(c.kinds.k.high).toBe(4);
		expect(UNCALIBRATED_LEVEL_CUTS).toEqual({ high: 5, medium: 3 });
	});
});
