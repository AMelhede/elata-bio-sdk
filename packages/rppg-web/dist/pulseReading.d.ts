import type { OwnPulseVetoed } from "./pulseCheckCore.js";
import { type PulseCheckState } from "./pulseCheck.js";
import { type LevelCuts, READING_HELD_LOW_MS, type ReadingLevel, UNCALIBRATED_LEVEL_CUTS, UNTESTED_LEVEL_CUTS, levelOf } from "./pulseDisplay.js";
export { type LevelCuts, READING_HELD_LOW_MS, type ReadingLevel, UNCALIBRATED_LEVEL_CUTS, UNTESTED_LEVEL_CUTS, levelOf };
/** The first reading once the growing window spans this long (the spectrum has a peak after about 8 s). */
export declare const READING_FIRST_S = 8;
/** With no window line (under 6 fps the window refuses), the engine's own rate after this long with a face in view. */
export declare const READING_FALLBACK_S = 15;
/**
 * The reading rule (every session with a face meets the 30 s and 60 s bounds): with no window line and no engine rate,
 * the reading is the window's strongest in-band peak (strongestPeakBpm) from READING_FIRST_S on, tier 0, level low. Only no
 * face in view (the session clears the reading) withholds.
 */
export declare const READING_PEAK_FALLBACK = true;
/** A flag that lowers the tier: each is a rule that would withhold the number today. */
export type ReadingFlag = "wallMatch" | "roomMatch" | "screenLight" | "headMatch" | "heldFrames" | "startGated" | "waitingForBlink" | "windowHeadTimed" | "steadyLightBlocked" | "vetoed"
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
export type ReadingWindowLine = {
    bpm: number;
    bpmFine: number | null;
    snrDb: number;
    capBpm?: number;
} | null;
/** The check's state fields the reading reads (all optional: a state from before them reads as no window). */
export type ReadingState = Pick<PulseCheckState, "verdict" | "bpm" | "buildingBpm" | "followBpm" | "startGated" | "wallMatch" | "roomMatch" | "screenLight" | "headMatch" | "heldFrames" | "waitingForBlink"> & {
    windowLine?: ReadingWindowLine;
    windowAgreeing?: number;
    windowS?: number | null;
    windowHeadTimed?: boolean;
    steadyLightBlocked?: boolean;
    vetoed?: OwnPulseVetoed | null;
};
/** The active flags of a state, in a fixed order. */
export declare function readingFlags(state: ReadingState): ReadingFlag[];
/**
 * The reading of a check's state. `headMoving`: the head moved in the last window (headMotion.headMoving). `engineBpm`
 * and `faceInViewS`: the engine's own rate and how long a face has been in view, for tier 0 (the session hands them in;
 * the check alone leaves them out). Null: no line and no engine rate to show.
 */
export declare function readingOf(state: ReadingState, opts?: {
    headMoving?: boolean;
    engineBpm?: number | null;
    faceInViewS?: number | null;
    capBpm?: number | null;
}): PulseReading | null;
/**
 * Under READING_MIN_CAP_BPM (frames under about 1.7 fps) no heart rate can be measured. "measuring" (the default): the screen
 * keeps "Measuring" (view reason lowFrameRate) with the stored last reading and its age. "engineLow": the engine's rate shows at
 * the lowest level, a number with no information in it. One constant, a product call.
 */
export declare const READING_UNDER_FLOOR: "measuring" | "engineLow";
/** The reason a reading is withheld with a face in view: the frames run under READING_MIN_CAP_BPM's rate (and the floor keeps "Measuring"). */
export declare function readingWithheldWhy(capBpm: number | null | undefined): "lowFrameRate" | null;
/**
 * What "right" means for a level (a product call, one constant): "meter" is the heart-rate meter
 * standard, within 5 bpm or 10% of the rate, whichever is greater (ANSI/AAMI EC13, now IEC 60601-2-27); "within5" is a flat
 * 5 bpm. The public table prints both. Under "within5" no kind earns high on the received references of 2026-11-17.
 */
export declare const LEVEL_RIGHT: LevelBand;
export type LevelBand = "meter" | "within5";
/** The share of right readings high needs on a kind's proven class. */
export declare const LEVEL_HIGH_WITHIN = 0.9;
/** The share medium needs (the proven class falls to low under it with LEVEL_MIN_ROWS rows; the window class needs it for medium). */
export declare const LEVEL_MEDIUM_WITHIN = 0.7;
/** A kind's own rows decide alone from this many references of a class. */
export declare const LEVEL_MIN_ROWS = 20;
/** Under this many references of its own a kind is untested: no high, never on pooled rows alone. */
export declare const LEVEL_MIN_REFS = 5;
/** Within this many bpm of the reference counts as right (the floor of both bands). */
export declare const LEVEL_WITHIN_BPM = 5;
/** Between LEVEL_MIN_REFS and LEVEL_MIN_ROWS a pooled level holds unless the kind's own rows give P(X <= k | n, p) under this. */
export declare const LEVEL_DROP_P = 0.05;
/** A reading right against a reference under a band: "meter" |err| <= max(5, 0.1 ref); "within5" |err| <= 5. */
export declare function isRight(errBpm: number, refBpm: number, band?: LevelBand): boolean;
/** The evidence class of a tier: proven (4, 5: the check's own number), window (1 to 3), forced (0 or a forced number), held (-1). */
export type ReadingClass = "proven" | "window" | "forced" | "held";
export declare function readingClass(tier: number): ReadingClass;
/** One received reference against the number on screen at that second: its tier (-1: held past READING_HELD_LOW_MS), error and the reference. */
export type LevelRow = {
    kind: string;
    person?: string;
    tier: number;
    errBpm: number;
    refBpm: number;
};
/** A class's tally on a kind: references, right ones, and the level it earned. */
export type ClassFit = {
    n: number;
    right: number;
    level: ReadingLevel | "untested";
    from: "own" | "pooled" | "none";
};
export type KindLevelCuts = LevelCuts & {
    /** References on the kind (all classes). */
    n: number;
    /** Fewer than LEVEL_MIN_REFS proven references of its own: high off, medium at most. */
    untested: boolean;
    proven: ClassFit;
    window: ClassFit;
};
/** P(X <= k) for X ~ Binomial(n, p). */
export declare function binomCdf(k: number, n: number, p: number): number;
/**
 * Level v2 (SPEC-READING-2 section 2): two evidence classes, each judged on its own rows per kind; the 6-tier order and its
 * cumulative cuts are deleted. A class earns share p on a kind when its own rows number LEVEL_MIN_ROWS or more at p or more;
 * or LEVEL_MIN_REFS to LEVEL_MIN_ROWS - 1 of them, the pooled class (all kinds, LEVEL_MIN_ROWS or more) is at p or more, and
 * binomCdf(k, n, p) >= LEVEL_DROP_P; never under LEVEL_MIN_REFS. Proven: high if it earns LEVEL_HIGH_WITHIN; else low with
 * LEVEL_MIN_ROWS own rows under LEVEL_MEDIUM_WITHIN; else medium (untested under LEVEL_MIN_REFS). Window: medium if it earns
 * LEVEL_MEDIUM_WITHIN, else low. Forced and held: low. The cuts: high 4 or null; medium 1 (the window is medium), 4 (proven
 * medium or high) or null (proven low).
 */
export declare function calibrateLevels(rows: readonly LevelRow[], band?: LevelBand): {
    pooled: {
        proven: {
            n: number;
            right: number;
        };
        window: {
            n: number;
            right: number;
        };
    };
    kinds: Record<string, KindLevelCuts>;
};
/** The level a screen shows for a tier, with the held-age rule: a number held past READING_HELD_LOW_MS is low. */
export declare function screenLevel(tier: number, heldMs: number, cuts?: Readonly<LevelCuts>): ReadingLevel;
//# sourceMappingURL=pulseReading.d.ts.map