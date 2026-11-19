/**
 * S2 F18 and F15b: no one-off load (the engine, the finder ladder's rungs, the worker) starts before the governor has measured
 * the page thread on its first frames (W_z5, governor.ts). Then, on a thread measured fast, every load starts as before; on a
 * slow one the ladder loads its finders off the page thread (its worker rungs, so the governor's own worker rungs go), and the
 * engine loads once a number is on screen or a finder is ready, whichever is first.
 * Mechanism: a task ends only when it returns; only another thread gives the scheduler a way in. The page thread's speed is
 * measurable before any load: the work of its first frames with no finder. Reads times only; no device constant.
 * Long-term mechanism: every one-off load runs where the operating system can interrupt it (not built: a thread measured fast
 * keeps its proven page-thread finder; named debt, expiry 2026-12-10, with the slowSwitch fold-in). Tested in s2Loads.test.ts.
 */
import type { FinderLadder } from "./finderLadder.js";
import type { AnalysisGovernor } from "./governor.js";
export declare const THREAD_LOADS_POLL_MS = 250;
export type ThreadLoadsWiring = {
    governor: AnalysisGovernor | null;
    ladder: FinderLadder | null;
    /** Starts the deferred engine load (null: the engine was not deferred). */
    startEngine: (() => void) | null;
    /** The session's startWorker (the worker the slow switch and the governor's worker rung start). */
    startWorker: () => void;
    /** The worker is asked for at the start (faceFinderWorker, a remembered slow switch). */
    workerAtStart: boolean;
    numberOnScreen: () => boolean;
    /** Calls fn every THREAD_LOADS_POLL_MS until it returns true (default: an unref'd interval). Returns a stop function. */
    poll?: (fn: () => boolean) => () => void;
};
/** Wires the loads to the governor's measure; returns a stop function (dispose). */
export declare function wireThreadLoads(w: ThreadLoadsWiring): () => void;
//# sourceMappingURL=threadLoads.d.ts.map