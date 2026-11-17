import type { OwnPulseVetoed } from "./pulseCheckCore.js";
import { type PulseCheckState } from "./pulseCheck.js";
import { type LevelCuts, READING_HELD_LOW_MS, type ReadingLevel, UNCALIBRATED_LEVEL_CUTS, levelOf } from "./pulseDisplay.js";
export { type LevelCuts, READING_HELD_LOW_MS, type ReadingLevel, UNCALIBRATED_LEVEL_CUTS, levelOf };
/** The first reading once the growing window spans this long (the spectrum has a peak after about 8 s). */
export declare const READING_FIRST_S = 8;
/** With no window line (under 6 fps the window refuses), the engine's own rate after this long with a face in view. */
export declare const READING_FALLBACK_S = 15;
/** A flag that lowers the tier: each is a rule that would withhold the number today. */
export type ReadingFlag = "wallMatch" | "roomMatch" | "screenLight" | "headMatch" | "heldFrames" | "startGated" | "waitingForBlink" | "windowHeadTimed" | "steadyLightBlocked" | "vetoed";
/** 5 proven, still, no flag; 4 proven with a flag or a moving head; 3 a full window that agrees; 2 a full window; 1 any other window line; 0 the engine. */
export type ReadingTier = 0 | 1 | 2 | 3 | 4 | 5;
export type PulseReading = {
    bpm: number;
    tier: ReadingTier;
    source: "check" | "window" | "engine";
    flags: ReadingFlag[];
};
/** The window the reading reads before a number is proven: its line (rate, fine rate, SNR), null when it has none. */
export type ReadingWindowLine = {
    bpm: number;
    bpmFine: number | null;
    snrDb: number;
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
}): PulseReading | null;
/** The share of references within 5 bpm a level needs on a kind. */
export declare const LEVEL_HIGH_WITHIN = 0.9;
/** Medium: a default pending the product's own word (one named constant). */
export declare const LEVEL_MEDIUM_WITHIN = 0.7;
/** References a cut needs at or above it before it is set from a kind's own rows. */
export declare const LEVEL_MIN_ROWS = 20;
/** A kind with fewer references than this gets no high and is printed as untested. */
export declare const LEVEL_MIN_REFS = 5;
/** Within this many bpm of the reference counts as right. */
export declare const LEVEL_WITHIN_BPM = 5;
/** A kind's own rows drop a pooled high when P(X <= within | n, 0.9) is under this. */
export declare const LEVEL_DROP_P = 0.05;
/** One received reference against the number on screen at that second: its tier (-1: held past READING_HELD_LOW_MS) and error. */
export type LevelRow = {
    kind: string;
    person?: string;
    tier: number;
    errBpm: number;
};
export type KindLevelCuts = LevelCuts & {
    /** References on the kind. */
    n: number;
    /** Fewer than LEVEL_MIN_REFS: high off, medium at most. */
    untested: boolean;
    /** Where each cut came from. */
    from: {
        high: "own" | "pooled" | "dropped" | "none";
        medium: "own" | "pooled" | "none";
    };
};
/** P(X <= k) for X ~ Binomial(n, p). */
export declare function binomCdf(k: number, n: number, p: number): number;
/**
 * The level cuts per device kind from received references (pure). high: the lowest tier t whose rows at t or above number
 * LEVEL_MIN_ROWS or more and are LEVEL_HIGH_WITHIN within 5 bpm, every higher tier with that many rows holding too.
 * medium: the lowest t below high with LEVEL_MIN_ROWS rows at or above it and LEVEL_MEDIUM_WITHIN within. A cut with too
 * few of the kind's own rows takes the pooled cut (all kinds), and a pooled high is dropped when the kind's own rows at it
 * give a binomial P(X <= within | n, 0.9) under LEVEL_DROP_P. A kind under LEVEL_MIN_REFS gets no high and is untested.
 */
export declare function calibrateLevels(rows: readonly LevelRow[]): {
    pooled: LevelCuts & {
        n: number;
    };
    kinds: Record<string, KindLevelCuts>;
};
/** The level a screen shows for a tier, with the held-age rule: a number held past READING_HELD_LOW_MS is low. */
export declare function screenLevel(tier: number, heldMs: number, cuts?: Readonly<LevelCuts>): ReadingLevel;
//# sourceMappingURL=pulseReading.d.ts.map