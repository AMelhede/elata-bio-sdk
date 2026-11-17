/**
 * A reading on every camera, marked low, medium or high.
 *
 * Everyone gets a number once the spectrum has a peak, whatever the camera or the room; only a face out of view withholds
 * it. How far it can be trusted is told apart, never hidden: a proven number (the pulse check's, unchanged) is the top
 * tier, a full window whose regions agree below it, then a weaker full window, then an early or flagged window, then the
 * engine's own rate. Every rule that withholds today lowers the tier here instead (a flag); a rule that is off neither
 * withholds nor marks. The tier becomes a level through cuts calibrated per device kind on received references
 * (calibrateLevels), so "high" means at least 90 of 100 such readings were within 5 bpm on that kind.
 *
 * `bpm` keeps its meaning: Metrics.bpm and shownPulseBpm are unchanged; the reading is a separate field.
 */
import { OWN_PULSE_MIN_SNR_DB, OWN_PULSE_WINDOW_S, READING_MIN_CAP_BPM } from "./pulseCheckCore";
import type { OwnPulseVetoed } from "./pulseCheckCore";
import { FOLLOW_MIN_SNR_DB, type PulseCheckState, shownPulseBpm } from "./pulseCheck";
import { type LevelCuts, READING_HELD_LOW_MS, type ReadingLevel, UNCALIBRATED_LEVEL_CUTS, UNTESTED_LEVEL_CUTS, levelOf } from "./pulseDisplay";

export { type LevelCuts, READING_HELD_LOW_MS, type ReadingLevel, UNCALIBRATED_LEVEL_CUTS, UNTESTED_LEVEL_CUTS, levelOf };

/** The first reading once the growing window spans this long (the spectrum has a peak after about 8 s). */
export const READING_FIRST_S = 8;
/** With no window line (under 6 fps the window refuses), the engine's own rate after this long with a face in view. */
export const READING_FALLBACK_S = 15;
/**
 * The reading rule (every session with a face meets the 30 s and 60 s bounds): with no window line and no engine rate,
 * the reading is the window's strongest in-band peak (strongestPeakBpm) from READING_FIRST_S on, tier 0, level low. Only no
 * face in view (the session clears the reading) withholds.
 */
export const READING_PEAK_FALLBACK = true;

/** A flag that lowers the tier: each is a rule that would withhold the number today. */
export type ReadingFlag =
	| "wallMatch"
	| "roomMatch"
	| "screenLight"
	| "headMatch"
	| "heldFrames"
	| "startGated"
	| "waitingForBlink"
	| "windowHeadTimed"
	| "steadyLightBlocked"
	| "vetoed"
	/** The line was read under 6 fps with the band capped at what the frames resolve (`maxBpm`): a faster heart reads folded. */
	| "lowFps";

/** 5 proven, still, no flag; 4 proven with a flag or a moving head; 3 a full window that agrees; 2 a full window; 1 any other window line; 0 the engine. */
export type ReadingTier = 0 | 1 | 2 | 3 | 4 | 5;

export type PulseReading = {
	bpm: number;
	tier: ReadingTier;
	/** "peak": the window's strongest in-band peak, no gate (READING_PEAK_FALLBACK), tier 0. */
	source: "check" | "window" | "engine" | "peak";
	flags: ReadingFlag[];
	/** Under 6 fps: the highest rate the frames resolve (bpm); a faster heart reads as 60 f minus its rate (disclosed, level low). */
	maxBpm?: number;
};

/** The window the reading reads before a number is proven: its line (rate, fine rate, SNR), null when it has none. */
export type ReadingWindowLine = { bpm: number; bpmFine: number | null; snrDb: number; capBpm?: number } | null;

/** The check's state fields the reading reads (all optional: a state from before them reads as no window). */
export type ReadingState = Pick<PulseCheckState, "verdict" | "bpm" | "buildingBpm" | "followBpm" | "startGated" | "wallMatch" | "roomMatch" | "screenLight" | "headMatch" | "heldFrames" | "waitingForBlink"> & {
	windowLine?: ReadingWindowLine;
	windowAgreeing?: number;
	windowS?: number | null;
	windowHeadTimed?: boolean;
	steadyLightBlocked?: boolean;
	vetoed?: OwnPulseVetoed | null;
};

const FLAG_FIELDS: readonly ReadingFlag[] = [
	"wallMatch",
	"roomMatch",
	"screenLight",
	"headMatch",
	"heldFrames",
	"startGated",
	"waitingForBlink",
	"windowHeadTimed",
	"steadyLightBlocked",
];

/** The active flags of a state, in a fixed order. */
export function readingFlags(state: ReadingState): ReadingFlag[] {
	const s = state as Record<string, unknown>;
	const f = FLAG_FIELDS.filter((k) => s[k] === true);
	if (state.vetoed != null) f.push("vetoed");
	if (state.windowLine?.capBpm != null) f.push("lowFps");
	return f;
}

/**
 * The reading of a check's state. `headMoving`: the head moved in the last window (headMotion.headMoving). `engineBpm`
 * and `faceInViewS`: the engine's own rate and how long a face has been in view, for tier 0 (the session hands them in;
 * the check alone leaves them out). Null: no line and no engine rate to show.
 */
export function readingOf(
	state: ReadingState,
	opts: { headMoving?: boolean; engineBpm?: number | null; faceInViewS?: number | null; capBpm?: number | null } = {},
): PulseReading | null {
	const flags = readingFlags(state);
	const proven = shownPulseBpm(state);
	if (proven != null)
		return { bpm: proven, tier: flags.length || opts.headMoving ? 4 : 5, source: "check", flags };
	const line = state.windowLine ?? null;
	if (line != null && Number.isFinite(line.bpm)) {
		const full = (state.windowS ?? 0) >= OWN_PULSE_WINDOW_S;
		const tier: ReadingTier =
			full && !flags.length && (state.windowAgreeing ?? 0) >= 2 && line.snrDb >= OWN_PULSE_MIN_SNR_DB
				? 3
				: full && !flags.length && line.snrDb >= FOLLOW_MIN_SNR_DB
					? 2
					: 1;
		return { bpm: line.bpmFine ?? line.bpm, tier, source: "window", flags, ...(line.capBpm != null ? { maxBpm: line.capBpm } : {}) };
	}
	if (state.vetoed != null && Number.isFinite(state.vetoed.bpm))
		return { bpm: state.vetoed.bpm, tier: 1, source: "window", flags };
	const e = opts.engineBpm;
	const cap = opts.capBpm ?? null;
	// Under 6 fps the engine's rate counts only under the frames' cap; under READING_MIN_CAP_BPM (about 1.7 fps) nothing is
	// measurable, and READING_UNDER_FLOOR says what the screen does (a product call; "measuring" by default).
	if (cap != null && cap < READING_MIN_CAP_BPM && READING_UNDER_FLOOR === "measuring") return null;
	if (cap != null && cap >= READING_MIN_CAP_BPM && e != null && e > cap) return null;
	if (e != null && Number.isFinite(e) && e > 0 && (opts.faceInViewS ?? 0) >= READING_FALLBACK_S)
		return { bpm: e, tier: 0, source: "engine", flags, ...(cap != null ? { maxBpm: cap } : {}) };
	return null;
}

/**
 * Under READING_MIN_CAP_BPM (frames under about 1.7 fps) no heart rate can be measured. "measuring" (the default): the screen
 * keeps "Measuring" (view reason lowFrameRate) with the stored last reading and its age. "engineLow": the engine's rate shows at
 * the lowest level, a number with no information in it. One constant, a product call.
 */
export const READING_UNDER_FLOOR: "measuring" | "engineLow" = "measuring";

/** The reason a reading is withheld with a face in view: the frames run under READING_MIN_CAP_BPM's rate (and the floor keeps "Measuring"). */
export function readingWithheldWhy(capBpm: number | null | undefined): "lowFrameRate" | null {
	return capBpm != null && capBpm < READING_MIN_CAP_BPM && READING_UNDER_FLOOR === "measuring" ? "lowFrameRate" : null;
}

/**
 * What "right" means for a level (a product call, one constant): "meter" is the heart-rate meter
 * standard, within 5 bpm or 10% of the rate, whichever is greater (ANSI/AAMI EC13, now IEC 60601-2-27); "within5" is a flat
 * 5 bpm. The public table prints both. Under "within5" no kind earns high on the received references of 2026-11-17.
 */
export const LEVEL_RIGHT: LevelBand = "meter";
export type LevelBand = "meter" | "within5";
/** The share of right readings high needs on a kind's proven class. */
export const LEVEL_HIGH_WITHIN = 0.9;
/** The share medium needs (the proven class falls to low under it with LEVEL_MIN_ROWS rows; the window class needs it for medium). */
export const LEVEL_MEDIUM_WITHIN = 0.7;
/** A kind's own rows decide alone from this many references of a class. */
export const LEVEL_MIN_ROWS = 20;
/** Under this many references of its own a kind is untested: no high, never on pooled rows alone. */
export const LEVEL_MIN_REFS = 5;
/** Within this many bpm of the reference counts as right (the floor of both bands). */
export const LEVEL_WITHIN_BPM = 5;
/** Between LEVEL_MIN_REFS and LEVEL_MIN_ROWS a pooled level holds unless the kind's own rows give P(X <= k | n, p) under this. */
export const LEVEL_DROP_P = 0.05;

/** A reading right against a reference under a band: "meter" |err| <= max(5, 0.1 ref); "within5" |err| <= 5. */
export function isRight(errBpm: number, refBpm: number, band: LevelBand = LEVEL_RIGHT): boolean {
	const e = Math.abs(errBpm);
	return band === "within5" ? e <= LEVEL_WITHIN_BPM : e <= Math.max(LEVEL_WITHIN_BPM, 0.1 * refBpm);
}

/** The evidence class of a tier: proven (4, 5: the check's own number), window (1 to 3), forced (0 or a forced number), held (-1). */
export type ReadingClass = "proven" | "window" | "forced" | "held";
export function readingClass(tier: number): ReadingClass {
	return tier >= 4 ? "proven" : tier >= 1 ? "window" : tier === 0 ? "forced" : "held";
}

/** One received reference against the number on screen at that second: its tier (-1: held past READING_HELD_LOW_MS), error and the reference. */
export type LevelRow = { kind: string; person?: string; tier: number; errBpm: number; refBpm: number };

/** A class's tally on a kind: references, right ones, and the level it earned. */
export type ClassFit = { n: number; right: number; level: ReadingLevel | "untested"; from: "own" | "pooled" | "none" };

export type KindLevelCuts = LevelCuts & {
	/** References on the kind (all classes). */
	n: number;
	/** Fewer than LEVEL_MIN_REFS proven references of its own: high off, medium at most. */
	untested: boolean;
	proven: ClassFit;
	window: ClassFit;
};

/** P(X <= k) for X ~ Binomial(n, p). */
export function binomCdf(k: number, n: number, p: number): number {
	let c = 1;
	let t = 0;
	for (let i = 0; i <= n; i++) {
		if (i > 0) c = (c * (n - i + 1)) / i;
		if (i <= k) t += c * p ** i * (1 - p) ** (n - i);
	}
	return t;
}

/**
 * Level v2 (SPEC-READING-2 section 2): two evidence classes, each judged on its own rows per kind; the 6-tier order and its
 * cumulative cuts are deleted. A class earns share p on a kind when its own rows number LEVEL_MIN_ROWS or more at p or more;
 * or LEVEL_MIN_REFS to LEVEL_MIN_ROWS - 1 of them, the pooled class (all kinds, LEVEL_MIN_ROWS or more) is at p or more, and
 * binomCdf(k, n, p) >= LEVEL_DROP_P; never under LEVEL_MIN_REFS. Proven: high if it earns LEVEL_HIGH_WITHIN; else low with
 * LEVEL_MIN_ROWS own rows under LEVEL_MEDIUM_WITHIN; else medium (untested under LEVEL_MIN_REFS). Window: medium if it earns
 * LEVEL_MEDIUM_WITHIN, else low. Forced and held: low. The cuts: high 4 or null; medium 1 (the window is medium), 4 (proven
 * medium or high) or null (proven low).
 */
export function calibrateLevels(
	rows: readonly LevelRow[],
	band: LevelBand = LEVEL_RIGHT,
): { pooled: { proven: { n: number; right: number }; window: { n: number; right: number } }; kinds: Record<string, KindLevelCuts> } {
	const ok = (r: LevelRow) => isRight(r.errBpm, r.refBpm, band);
	const tally = (xs: readonly LevelRow[], c: ReadingClass) => {
		const a = xs.filter((r) => readingClass(r.tier) === c);
		return { n: a.length, right: a.filter(ok).length };
	};
	const pooled = { proven: tally(rows, "proven"), window: tally(rows, "window") };
	const earns = (own: { n: number; right: number }, pool: { n: number; right: number }, p: number): "own" | "pooled" | null => {
		if (own.n >= LEVEL_MIN_ROWS) return own.right / own.n >= p ? "own" : null;
		if (own.n < LEVEL_MIN_REFS) return null;
		return pool.n >= LEVEL_MIN_ROWS && pool.right / pool.n >= p && binomCdf(own.right, own.n, p) >= LEVEL_DROP_P ? "pooled" : null;
	};
	const kinds: Record<string, KindLevelCuts> = {};
	for (const kind of [...new Set(rows.map((r) => r.kind))].sort()) {
		const own = rows.filter((r) => r.kind === kind);
		const pr = tally(own, "proven");
		const wi = tally(own, "window");
		const untested = pr.n < LEVEL_MIN_REFS;
		const ph = earns(pr, pooled.proven, LEVEL_HIGH_WITHIN);
		const proven: ClassFit = ph
			? { ...pr, level: "high", from: ph }
			: untested
				? { ...pr, level: "untested", from: "none" }
				: pr.n >= LEVEL_MIN_ROWS && pr.right / pr.n < LEVEL_MEDIUM_WITHIN
					? { ...pr, level: "low", from: "own" }
					: { ...pr, level: "medium", from: pr.n >= LEVEL_MIN_ROWS ? "own" : "none" };
		const wm = earns(wi, pooled.window, LEVEL_MEDIUM_WITHIN);
		const window: ClassFit = wm ? { ...wi, level: "medium", from: wm } : { ...wi, level: "low", from: wi.n >= LEVEL_MIN_ROWS ? "own" : "none" };
		const high = proven.level === "high" ? 4 : null;
		const medium = window.level === "medium" ? 1 : proven.level === "low" ? null : 4;
		kinds[kind] = { high, medium, n: own.length, untested, proven, window };
	}
	return { pooled, kinds };
}

/** The level a screen shows for a tier, with the held-age rule: a number held past READING_HELD_LOW_MS is low. */
export function screenLevel(tier: number, heldMs: number, cuts: Readonly<LevelCuts> = UNCALIBRATED_LEVEL_CUTS): ReadingLevel {
	return heldMs > READING_HELD_LOW_MS ? "low" : levelOf(tier, cuts);
}
