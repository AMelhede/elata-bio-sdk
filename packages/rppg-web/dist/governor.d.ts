/**
 * S1c-SPEC F4, the analysis governor (SPEC-UNIVERSAL G5): one thread paints the screen, runs the display's tick and runs the
 * analysis. When one frame's work W is longer than the frame period, frames queue back to back and the screen's turn does
 * not come (431 ms a finder answer against a 67 ms frame period in u-t20; reads 4.5 to 64.7 s apart in the slow cells).
 * Every browser has this one thread, so the rule holds on every device; it reads only the measured work, no device constant.
 *
 * Share: after a frame's work of W ms the next frame is taken no sooner than W ms after that work ended (the analysis takes
 * at most half of the thread). Length: when the median W of the last GOVERNOR_WINDOW taken frames is over GOVERNOR_SHED_MS,
 * shed one rung, in order: the finder every 2nd, 4th, 8th, 16th, 32nd taken frame (the frames between keep the last box),
 * analysis width 320, then 160, then rung Z (no finder call: the kept box). One rung back up after GOVERNOR_UP_AFTER_MS with
 * the median W under GOVERNOR_UP_MS. Every step is logged (time, rung, W) for the self-check.
 *
 * Long-term mechanism: the analysis takes at most half of the thread (built) and no single piece of work is longer than
 * half a tick (not built: one finder call is still one piece of work). Named debt: slowSwitch.ts and the page's HD-too-heavy watch are older
 * triggers on the same mechanism, not yet folded in (S1c-SPEC M4; expiry 2026-12-10, when the page's own HD watch is
 * replaced by this governor's width rungs or the gate shows it does nothing). Tested in governor.test.ts.
 */
export declare const GOVERNOR_SHED_MS = 125;
export declare const GOVERNOR_UP_MS = 40;
export declare const GOVERNOR_UP_AFTER_MS = 30000;
export declare const GOVERNOR_WINDOW = 5;
export type GovernorRung = {
    name: string;
    finderEvery: number;
    width: number | null;
    assumed: boolean;
};
/** Rung 0 is the session as configured; each rung after it is one shed. The ceiling test holds the sheds at 8. */
export declare const GOVERNOR_RUNGS: readonly GovernorRung[];
export type GovernorPlan = {
    finder: boolean;
    width: number | null;
    assumed: boolean;
};
export type GovernorStep = {
    atMs: number;
    rung: string;
    wMs: number;
};
export type GovernorCheck = {
    rung: string;
    level: number;
    medianWorkMs: number | null;
    taken: number;
    skipped: number;
    log: GovernorStep[];
};
export declare class AnalysisGovernor {
    private level;
    private works;
    private nextAtMs;
    private sinceFinder;
    private lowSinceMs;
    private taken;
    private skipped;
    readonly log: GovernorStep[];
    /** Whether a frame offered at `nowMs` is taken (the share rule); a taken frame's plan comes from plan(). */
    take(nowMs: number): boolean;
    /** The taken frame's plan: whether the finder runs on it, the analysis width cap, and rung Z. */
    plan(): GovernorPlan;
    /** The taken frame's work ran from `startMs` to `endMs`: the share rule and the rung follow. */
    done(startMs: number, endMs: number): void;
    private move;
    rung(): number;
    check(): GovernorCheck;
}
//# sourceMappingURL=governor.d.ts.map