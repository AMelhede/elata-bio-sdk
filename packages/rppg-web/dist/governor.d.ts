/**
 * The page-thread governor (S1c-SPEC F4, SPEC-UNIVERSAL G5; rebuilt by S1d-SPEC F14). One thread paints the screen, runs the
 * display's tick, the analysis and the page's own recurring jobs. A task cannot be interrupted by the page, only by the
 * operating system, so the rules are: space what recurs, move what cannot be split. Holds on every browser: it reads only
 * measured times, no device constant.
 *
 * 1. Jobs. Every recurring piece runs through the governor by name: `frame` (take, plan, done: the source's visible frames)
 *    and any other through run(name, fn) (the page's read loop `sync`, `meter`, `selfcheck`). The display's view is not a
 *    job; it is what the rules protect.
 * 2. Share, over all jobs: after a job that took d ms no governed job starts until the queue has turned or d ms have passed,
 *    whichever is first (S9-SPEC F31; with f24 "off" d ms, as before). The turn is a default task posted at the frame's end
 *    (the release token, through the one token helper); a job offered by a task that runs while that token waits is part of the
 *    turn and runs (it was queued before the token), and the token is then stale. Long-term mechanism: a free window is a turn
 *    of the queue, the frame's own work time stays as the cap (built).
 * 3. View first: a job that starts while the last view is GOV_VIEW_LATE_TICKS tick periods old or older runs the view
 *    (setView) before its own work, so a forced number is set on time when timers starve.
 * 4. A recurring job other than `frame` runs no more often than every GOV_JOB_PERIOD_FACTOR times its median d.
 * 5. One piece: one finder call over GOV_UNIT_MS bans the page-thread finder at once (the finder goes to its worker rung, else
 *    rung Z; S2-SPEC F17, was a median of 5). S3-SPEC F21: while the finder ladder owns the worker (ladderOwnsWorker) and a rung
 *    of it is alive, every rung (Z included) asks it on every taken frame (plan where "ladder"); the rung sets the width only.
 *    One ask over GOV_UNIT_MS stops the asks (ladderAskBanned). Long-term mechanism: where the finder runs and how many pixels
 *    the pulse reads are separate axes; no rung can silence a finder that is alive. Any other job over the unit is logged `over_unit` (a failed cell in the bench).
 * 6. Proportional shed: the frame job measures the finder's part W_f and the rest W_px apart. After GOVERNOR_WINDOW taken
 *    frames with the median work over GOVERNOR_SHED_MS the governor takes, in one step, the first rung whose predicted work is
 *    GOVERNOR_SHED_MS or less: full; worker (W_px); width 320; width 160; and where no worker can be made: the finder every
 *    4th, every 16th frame; then Z. One frame over GOV_UNIT_MS sheds at once, with no window (F17). One rung up after
 *    GOVERNOR_UP_AFTER_MS under GOVERNOR_UP_MS, as before.
 * Long-term mechanism (F17): no piece the page thread cannot split runs on it a second time (built for one piece).
 * 7. Work record: per job name the count, the total, the median and the longest (`work`, in the self-check and the file).
 *
 * Derived numbers (S1d-SPEC Q1, from the 2.0 s readable bar, none from a device): GOV_UNIT_MS 500 = bar / 4.
 * Long-term mechanism: the page thread runs only pieces it can afford (built for recurring pieces; one-off loads off the page
 * thread are F15, not built). Named debt: slowSwitch.ts and the page's HD-too-heavy watch are older triggers on the same
 * mechanism, not yet folded in (expiry 2026-12-10; the worker rung calls the same startWorker). Tested in governor.test.ts.
 */
export declare const GOVERNOR_SHED_MS = 125;
export declare const GOVERNOR_UP_MS = 40;
export declare const GOVERNOR_UP_AFTER_MS = 30000;
export declare const GOVERNOR_WINDOW = 5;
/** F14 rule 5: the longest single recurring piece planned on the page thread (the 2.0 s readable bar / 4). */
export declare const GOV_UNIT_MS = 500;
/**
 * S5-SPEC F23: the first taken frame runs at this width (the finder and the pixel work of a full-width first frame were 1343 ms on
 * u-t20-1core, S4); full width from frame 2 only when predict() puts a full-width frame under GOV_UNIT_MS, else the shed rule picks.
 */
export declare const GOV_FIRST_WIDTH = 160;
/** F14 rule 4: a recurring job other than `frame` runs no more often than this many times its median length. */
export declare const GOV_JOB_PERIOD_FACTOR = 10;
/**
 * S2 F18/F15b: the page thread's own speed, measured before any one-off load: W_z5, the median work of the first GOVERNOR_WINDOW
 * taken frames (no finder: nothing is loaded yet), or of those taken GOV_MEASURE_MS after the first offered frame (none: slow).
 * slowThread = W_z5 over GOV_FAST_MS = GOV_LOAD_BAR_MS / GOV_LOAD_STRETCH_RATIO. The ratio is a property of the code (a load's
 * stretch against one frame's work on the same thread: 62.3 at cpu 4, 37.3 at cpu 8, ratio.out 2026-11-19), largest at the fast
 * end where the line is drawn, rounded up. Reads times only; no device constant.
 */
export declare const GOV_LOAD_BAR_MS = 1000;
export declare const GOV_LOAD_STRETCH_RATIO = 63;
export declare const GOV_FAST_MS: number;
export declare const GOV_MEASURE_MS = 2000;
export type ThreadMeasure = {
    wz5Ms: number | null;
    slow: boolean;
    atMs: number;
    frames: number;
};
/** F14 rule 3: a view this many tick periods old or older is run before a job's own work. */
export declare const GOV_VIEW_LATE_TICKS = 2;
/** `where` the finder runs on the rung: the page thread, its worker, or nowhere (the kept box). `needs`: the rung exists only with (or only without) a worker. */
export type GovernorRung = {
    name: string;
    where: "page" | "worker" | "none";
    finderEvery: number;
    width: number | null;
    assumed: boolean;
    needs: "worker" | "noWorker" | null;
};
/** Rung 0 is the session as configured; each rung after it is one shed. 6 sheds; the ceiling test holds them at 8 or fewer. */
export declare const GOVERNOR_RUNGS: readonly GovernorRung[];
/** `where` "ladder" (S3-SPEC F21): the finder ladder's off-thread rung is asked on this frame (one picture copy on the page thread). */
export type GovernorPlan = {
    finder: boolean;
    width: number | null;
    assumed: boolean;
    where?: "page" | "worker" | "none" | "ladder";
};
export type GovernorStep = {
    atMs: number;
    rung: string;
    wMs: number;
    why?: string;
};
export type JobWork = {
    count: number;
    total: number;
    median: number | null;
    longest: number;
};
export type GovernorCheck = {
    rung: string;
    level: number;
    medianWorkMs: number | null;
    taken: number;
    skipped: number;
    log: GovernorStep[];
    /** F14: the finder's part of a frame's work and the rest at full width (medians, ms); whether a worker can take the finder. */
    finderMs?: number | null;
    pixelMs?: number | null;
    worker?: boolean;
    /** F14 rule 7: per job name (`frame`, `finder`, and the page's jobs). */
    work?: Record<string, JobWork>;
    /** F14 rule 5: jobs whose median is over GOV_UNIT_MS (a failed cell in the bench). */
    overUnit?: string[];
    /** S2 F20: named one-off spans (loads, worker start, restart, HD drop) on the governor's clock, ms; at most GOV_ONE_OFF_KEEP. */
    oneOffs?: OneOff[];
    /** S6 F24: the variant and its token waits. */
    f24?: F24Variant;
    /** S9 F31 (T23, record only): release tokens asked, those that ended a frame's window early, their median wait (ms). */
    share?: {
        asked: number;
        released: number;
        waitMsMedian: number | null;
    };
    /** S7 F28: `beforeNumber`, turns asked before the session's first number (0 by construction). */
    turns?: {
        asked: number;
        waits: number[];
        beforeNumber: number;
    };
    /** S2 F18: W_z5 (ms, null: no frame taken by GOV_MEASURE_MS) and slowThread; absent before the measure. */
    wz5Ms?: number | null;
    slowThread?: boolean;
    /** S3 F21: the ladder owns the worker; its asks planned so far; whether one ask over GOV_UNIT_MS stopped them. */
    ladderFinder?: boolean;
    ladderAsks?: number;
    ladderAskBanned?: boolean;
};
export type OneOff = {
    name: string;
    startMs: number;
    endMs: number;
};
/** S2 F20: one-off spans kept (the first ones: loads happen at the start). */
export declare const GOV_ONE_OFF_KEEP = 40;
import { FirstNumber, type F24Variant, type PostTurn } from "./queueTurn.js";
export declare class AnalysisGovernor {
    private level;
    private works;
    private finderParts;
    private pixelPerWidth;
    private finderCalls;
    private framesOnRung;
    private baseWidth;
    private nextAtMs;
    private sinceFinder;
    private lowSinceMs;
    private taken;
    /** F23: frames done so far, and whether the frame in hand was planned at GOV_FIRST_WIDTH as the first one. */
    private doneCount;
    private narrowNow;
    /** F23: the first frame's width (the session sets GOV_FIRST_WIDTH; null: the first frame at the rung's width, as before). */
    private readonly firstWidth;
    private skipped;
    private pageFinderBanned;
    private workerOk;
    private workerAsked;
    /** S3 F21: the finder ladder owns the worker (ladderOwnsWorker); the face question then goes to it on every rung while it is alive. */
    private ladderFinder;
    /** S3 F21 rule 5 as built: one ladder ask over GOV_UNIT_MS on the page thread stops the asks (the plan goes back to assumed). */
    private ladderAskBanned;
    private ladderAsks;
    private lastPlanWhere;
    /** S3 F21: whether a ladder rung can still answer (threadLoads.ts sets it to the ladder's anyAlive). */
    ladderAlive: () => boolean;
    private jobs;
    private overUnit;
    private oneOffList;
    private firstOfferMs;
    private firstWorks;
    private measured;
    /** S2 F18: called once, when W_z5 is known (the session starts its loads from it). */
    onMeasured: ((m: ThreadMeasure) => void) | null;
    private view;
    private readonly now;
    readonly log: GovernorStep[];
    /** F14: called once when a worker rung is first taken (the session's startWorker, the function the slow switch calls). */
    onWorker: (() => void) | null;
    /**
     * S6 F24 (S6-SPEC 3.1 item 1): the token rule. A one-time piece (a piece() or oneOff span, frame 1, the first full-width frame,
     * the first frame after the engine is ready) starts only after a default-priority task posted since the last governed piece has
     * run, and the next governed piece is pulled from a second such task posted at its end (onTurn: the frame loop's wake). No bound
     * in wall time. Steady frames keep the share rule (done()). Off: no tokens.
     */
    readonly f24: F24Variant;
    private readonly post;
    private turnWait;
    private sinceTurn;
    private pieceNow;
    private engineFresh;
    private turnsAsked;
    private turnWaits;
    /** S7 F28: the session's first-number flag (queueTurn.ts owns it): no turn is asked before it is set. */
    private readonly firstNumber;
    /** S6 F24: called inside the token's own task (the session wires the frame loop's wake: the next frame is pulled from it). */
    onTurn: (() => void) | null;
    /** S9 F31: governed jobs started (a release token is stale once one started after it was posted); the pending token's count. */
    private starts;
    private releaseAt;
    private shareAsked;
    private shareReleased;
    private shareWaits;
    constructor(opts?: {
        worker?: boolean;
        now?: () => number;
        firstWidth?: number | null;
        f24?: F24Variant;
        postTurn?: PostTurn;
        firstNumber?: FirstNumber;
    });
    /** Rule 3: the display's view and the time of its last run; `periodMs` the tick's period. */
    setView(run: () => void, lastAtMs: () => number | null, periodMs?: number): void;
    /** Rule 3: run the view first when the last one is GOV_VIEW_LATE_TICKS periods old or older (or none ran yet). */
    viewFirst(nowMs: number): void;
    /** Whether a frame offered at `nowMs` is taken (the share rule over every job); a taken frame runs a late view first. */
    take(nowMs: number): boolean;
    /** The taken frame's plan: whether a finder call is made on it, where, the analysis width cap, and rung Z. */
    plan(): GovernorPlan;
    private planOn;
    /** S3 F21: the face question goes to the ladder (it owns the worker, a rung is alive, no ask has run over the unit). */
    private ladderMode;
    /**
     * The taken frame's work ran from `startMs` to `endMs`; `part.finderMs` the page-thread finder call inside it (0 or absent:
     * none), `part.width` the analysis width. The share rule, the work record and the rung follow.
     */
    done(startMs: number, endMs: number, part?: {
        finderMs?: number | null;
        width?: number | null;
        fullWidth?: number | null;
    }): void;
    /** S5-SPEC: the earliest moment the share rule takes a frame (the frame loop pushes or pulls for it; done() is the only share rule). */
    nextAt(): number;
    /** No worker could be made after all (createWorkerFaceFinder gave none, or it failed): the worker rungs go and the rung is chosen again. */
    workerFailed(): void;
    /**
     * Rules 2 to 5 for a recurring job other than `frame`: run `fn` now (true) or skip it (false) while the share rule or the
     * job's own period holds it back. A late view runs first.
     */
    run(name: string, fn: () => void): boolean;
    private job;
    private record;
    private eligible;
    /** Rule 6: the predicted work of a frame on rung i from the measured finder part and pixel work. */
    predict(i: number): number;
    /** Rule 6: in one step, the first eligible rung after this one (or from the top) whose predicted work is GOVERNOR_SHED_MS or less, else Z. */
    private shed;
    private prevEligible;
    private move;
    /**
     * S2 F20: a named one-off piece (a load stage, a worker start, a restart, an HD drop) ran from `startMs` to `endMs`. Recorded
     * for the self-check and the saved file, so a long task can be named by the span it falls in; never governed (it is not recurring).
     */
    oneOff(name: string, startMs: number, endMs: number): void;
    /**
     * S6 F24 (replaces S3-2's held window, which was wall time): a synchronous one-time piece that held the page thread from
     * startMs to endMs (the session's start). Recorded as a one-off; with F24 the next governed piece waits for a turn of the queue.
     */
    piece(name: string, startMs: number, endMs: number): void;
    /** S6 F24: the engine is ready: no frame until a turn of the queue; its first frame is a one-time piece (a turn follows it). */
    engineReady(): void;
    /** S6 F24: token waits (asked, the wait of each answered token in ms, newest 40) for the self-check. */
    turns(): {
        asked: number;
        waits: number[];
        beforeNumber: number;
    };
    /** S7 F28: the session's first number is on screen (the flag queueTurn.ts owns); from now on F24 W1 as before. */
    numberSet(): void;
    private afterPiece;
    /** The one token: a default-priority task; until it runs no governed piece starts, and the next is pulled from it (onTurn). */
    private askTurn;
    /**
     * S9 F31: the release token, posted at a steady frame's end where a frame loop pulls from the token (onTurn wired; with none
     * there is nothing to release to), at most one pending; one-time pieces keep F24 and F28, and it
     * touches neither sinceTurn nor the turns count). When it runs with no governed job started since, no F24 token waiting and
     * the window still open, the window ends now and the next frame is pulled from it (onTurn). A stale token does nothing, so on
     * a queue that does not turn within the frame's work time every frame is as under the wall-time rule.
     */
    private release;
    /** The one token helper: a default task through `post`; `then` gets its wait in ms and says whether the next piece is pulled (onTurn). */
    private token;
    /** S2 F18: W_z5 from the frames taken so far (none: slow), once per governor. */
    private measure;
    /** S2 F18: the thread's measure, null before it. */
    threadMeasure(): ThreadMeasure | null;
    /**
     * S2 F15b: on a slow thread the finder ladder runs its finder off the page thread (its worker rung), so the governor's own
     * worker rungs go (a second worker would load a second model) and the rung is chosen again; the page rungs then ask the
     * ladder, whose asynchronous rung costs the page thread one bitmap.
     */
    ladderOwnsWorker(): void;
    rung(): number;
    /** Where the current rung runs the finder: "page", "worker" or "none" (rung Z). */
    where(): "page" | "worker" | "none";
    check(): GovernorCheck;
}
//# sourceMappingURL=governor.d.ts.map