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
import type { FinderLadder } from "./finderLadder";
import type { AnalysisGovernor, ThreadMeasure } from "./governor";

export const THREAD_LOADS_POLL_MS = 250;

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

const defaultPoll = (fn: () => boolean): (() => void) => {
	if (fn()) return () => {};
	const id: ReturnType<typeof setInterval> = setInterval(() => {
		if (fn()) clearInterval(id);
	}, THREAD_LOADS_POLL_MS);
	(id as unknown as { unref?: () => void }).unref?.();
	return () => clearInterval(id);
};

/** Wires the loads to the governor's measure; returns a stop function (dispose). */
export function wireThreadLoads(w: ThreadLoadsWiring): () => void {
	const poll = w.poll ?? defaultPoll;
	let stop: () => void = () => {};
	const go = (m: ThreadMeasure | null) => {
		const slow = m?.slow === true;
		const ladder = w.ladder && w.ladder.loadsHeld() ? w.ladder : null;
		ladder?.startLoads(slow);
		if (w.ladder?.offThreadMode) {
			// F15b: the ladder runs the finder in its own worker rung; a second worker (a second model) never starts.
			w.governor?.ladderOwnsWorker();
			// S3 F21: the governor asks the ladder on every rung while a rung of it can still answer.
			const lad = w.ladder;
			if (w.governor) w.governor.ladderAlive = () => lad.anyAlive();
		} else {
			if (w.governor) w.governor.onWorker = w.startWorker;
			if (workerWanted) w.startWorker();
		}
		if (!w.startEngine) return;
		const start = w.startEngine;
		if (!slow) start();
		else
			stop = poll(() => {
				if (!w.numberOnScreen() && !(w.ladder?.anyReady() ?? false)) return false;
				start();
				return true;
			});
	};
	let workerWanted = w.workerAtStart;
	const g = w.governor;
	if (!g) {
		go(null);
		return () => stop();
	}
	// Before the measure the governor's worker rung only records that a worker is wanted.
	g.onWorker = () => {
		workerWanted = true;
	};
	const prev = g.threadMeasure();
	if (prev) go(prev);
	else g.onMeasured = go;
	return () => stop();
}
