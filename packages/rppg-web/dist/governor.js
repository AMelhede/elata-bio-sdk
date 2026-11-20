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
export const GOVERNOR_SHED_MS = 125;
export const GOVERNOR_UP_MS = 40;
export const GOVERNOR_UP_AFTER_MS = 30000;
export const GOVERNOR_WINDOW = 5;
/** F14 rule 5: the longest single recurring piece planned on the page thread (the 2.0 s readable bar / 4). */
export const GOV_UNIT_MS = 500;
/**
 * S5-SPEC F23: the first taken frame runs at this width (the finder and the pixel work of a full-width first frame were 1343 ms on
 * u-t20-1core, S4); full width from frame 2 only when predict() puts a full-width frame under GOV_UNIT_MS, else the shed rule picks.
 */
export const GOV_FIRST_WIDTH = 160;
/** F14 rule 4: a recurring job other than `frame` runs no more often than this many times its median length. */
export const GOV_JOB_PERIOD_FACTOR = 10;
/**
 * S2 F18/F15b: the page thread's own speed, measured before any one-off load: W_z5, the median work of the first GOVERNOR_WINDOW
 * taken frames (no finder: nothing is loaded yet), or of those taken GOV_MEASURE_MS after the first offered frame (none: slow).
 * slowThread = W_z5 over GOV_FAST_MS = GOV_LOAD_BAR_MS / GOV_LOAD_STRETCH_RATIO. The ratio is a property of the code (a load's
 * stretch against one frame's work on the same thread: 62.3 at cpu 4, 37.3 at cpu 8, ratio.out 2026-11-19), largest at the fast
 * end where the line is drawn, rounded up. Reads times only; no device constant.
 */
export const GOV_LOAD_BAR_MS = 1000;
export const GOV_LOAD_STRETCH_RATIO = 63;
export const GOV_FAST_MS = GOV_LOAD_BAR_MS / GOV_LOAD_STRETCH_RATIO;
export const GOV_MEASURE_MS = 2000;
/** F14 rule 3: a view this many tick periods old or older is run before a job's own work. */
export const GOV_VIEW_LATE_TICKS = 2;
const TICK_PERIOD_MS = 250;
/** Samples kept per job for its median. */
const KEEP = 31;
/** Rung 0 is the session as configured; each rung after it is one shed. 6 sheds; the ceiling test holds them at 8 or fewer. */
export const GOVERNOR_RUNGS = [
    { name: "full", where: "page", finderEvery: 1, width: null, assumed: false, needs: null },
    { name: "worker", where: "worker", finderEvery: 1, width: null, assumed: false, needs: "worker" },
    { name: "width 320", where: "worker", finderEvery: 1, width: 320, assumed: false, needs: "worker" },
    { name: "width 160", where: "worker", finderEvery: 1, width: 160, assumed: false, needs: "worker" },
    { name: "finder/4", where: "page", finderEvery: 4, width: null, assumed: false, needs: "noWorker" },
    { name: "finder/16", where: "page", finderEvery: 16, width: null, assumed: false, needs: "noWorker" },
    { name: "Z", where: "none", finderEvery: Infinity, width: 160, assumed: true, needs: null },
];
/** S2 F20: one-off spans kept (the first ones: loads happen at the start). */
export const GOV_ONE_OFF_KEEP = 40;
const median = (xs) => {
    if (!xs.length)
        return null;
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
import { FirstNumber, postTurn as defaultPostTurn } from "./queueTurn.js";
const workerPossible = () => typeof Worker === "function" && typeof OffscreenCanvas === "function" && typeof createImageBitmap === "function";
export class AnalysisGovernor {
    constructor(opts = {}) {
        this.level = 0;
        this.works = [];
        this.finderParts = [];
        this.pixelPerWidth = [];
        this.finderCalls = 0;
        this.framesOnRung = 0;
        this.baseWidth = null;
        this.nextAtMs = -Infinity;
        this.sinceFinder = Infinity;
        this.lowSinceMs = null;
        this.taken = 0;
        /** F23: frames done so far, and whether the frame in hand was planned at GOV_FIRST_WIDTH as the first one. */
        this.doneCount = 0;
        this.narrowNow = false;
        this.skipped = 0;
        this.pageFinderBanned = false;
        this.workerAsked = false;
        /** S3 F21: the finder ladder owns the worker (ladderOwnsWorker); the face question then goes to it on every rung while it is alive. */
        this.ladderFinder = false;
        /** S3 F21 rule 5 as built: one ladder ask over GOV_UNIT_MS on the page thread stops the asks (the plan goes back to assumed). */
        this.ladderAskBanned = false;
        this.ladderAsks = 0;
        this.lastPlanWhere = undefined;
        /** S3 F21: whether a ladder rung can still answer (threadLoads.ts sets it to the ladder's anyAlive). */
        this.ladderAlive = () => false;
        this.jobs = new Map();
        this.overUnit = new Set();
        this.oneOffList = [];
        this.firstOfferMs = null;
        this.firstWorks = [];
        this.measured = null;
        /** S2 F18: called once, when W_z5 is known (the session starts its loads from it). */
        this.onMeasured = null;
        this.view = null;
        this.log = [];
        /** F14: called once when a worker rung is first taken (the session's startWorker, the function the slow switch calls). */
        this.onWorker = null;
        this.turnWait = false;
        this.sinceTurn = true;
        this.pieceNow = false;
        this.engineFresh = false;
        this.turnsAsked = 0;
        this.turnWaits = [];
        /** S6 F24: called inside the token's own task (the session wires the frame loop's wake: the next frame is pulled from it). */
        this.onTurn = null;
        /** S9 F31: governed jobs started (a release token is stale once one started after it was posted); the pending token's count. */
        this.starts = 0;
        this.releaseAt = null;
        this.shareAsked = 0;
        this.shareReleased = 0;
        this.shareWaits = [];
        this.firstWidth = opts.firstWidth ?? null;
        this.firstNumber = opts.firstNumber ?? new FirstNumber();
        this.f24 = opts.f24 ?? "off";
        this.post = opts.postTurn ?? defaultPostTurn;
        this.workerOk = opts.worker ?? workerPossible();
        this.now = opts.now ?? (() => performance.now());
    }
    /** Rule 3: the display's view and the time of its last run; `periodMs` the tick's period. */
    setView(run, lastAtMs, periodMs = TICK_PERIOD_MS) {
        this.view = { run, lastAtMs, periodMs };
    }
    /** Rule 3: run the view first when the last one is GOV_VIEW_LATE_TICKS periods old or older (or none ran yet). */
    viewFirst(nowMs) {
        const v = this.view;
        if (!v)
            return;
        const last = v.lastAtMs();
        if (last != null && nowMs - last < GOV_VIEW_LATE_TICKS * v.periodMs)
            return;
        try {
            v.run();
        }
        catch {
            // the view's own fault is the tick's to report
        }
    }
    /** Whether a frame offered at `nowMs` is taken (the share rule over every job); a taken frame runs a late view first. */
    take(nowMs) {
        this.firstOfferMs ?? (this.firstOfferMs = nowMs);
        if (!this.measured && nowMs - this.firstOfferMs >= GOV_MEASURE_MS)
            this.measure(nowMs);
        if (this.f24 !== "off") {
            if (this.turnWait) {
                this.skipped += 1;
                return false;
            }
            const piece = this.doneCount === 0 || (this.firstWidth != null && this.doneCount === 1) || this.engineFresh;
            // S7 F28: before the first number a one-time piece has its turn (none is waited)
            if (piece && !this.sinceTurn && this.firstNumber.isSet) {
                this.askTurn();
                this.skipped += 1;
                return false;
            }
            this.pieceNow = piece;
        }
        if (nowMs < this.nextAtMs) {
            this.skipped += 1;
            return false;
        }
        this.taken += 1;
        this.starts += 1;
        this.viewFirst(nowMs);
        return true;
    }
    /** The taken frame's plan: whether a finder call is made on it, where, the analysis width cap, and rung Z. */
    plan() {
        const r = GOVERNOR_RUNGS[this.level];
        // F23: the first taken frame is narrow; its pixel work per width predicts the full-width frame before one runs.
        this.narrowNow = this.firstWidth != null && this.doneCount === 0;
        const p = this.planOn(r);
        if (this.narrowNow && this.firstWidth != null)
            p.width = Math.min(p.width ?? this.firstWidth, this.firstWidth);
        return p;
    }
    planOn(r) {
        // S3 F21: where the finder runs and how many pixels the pulse reads are separate axes. While the ladder owns the worker and a
        // rung of it is alive, every rung (Z included) asks it; the rung sets only the width (red before: rung Z planned no call, so a
        // ready off-thread finder was asked 2 times in 728 taken frames in u-noface-t12).
        if (this.ladderMode()) {
            this.sinceFinder = 0;
            this.ladderAsks += 1;
            this.lastPlanWhere = "ladder";
            return { finder: true, width: r.width, assumed: false, where: "ladder" };
        }
        const finder = !r.assumed && this.sinceFinder + 1 >= r.finderEvery;
        if (finder)
            this.sinceFinder = 0;
        else
            this.sinceFinder += 1;
        this.lastPlanWhere = r.where;
        return { finder, width: r.width, assumed: r.assumed, where: r.where };
    }
    /** S3 F21: the face question goes to the ladder (it owns the worker, a rung is alive, no ask has run over the unit). */
    ladderMode() {
        if (!this.ladderFinder || this.ladderAskBanned)
            return false;
        try {
            return this.ladderAlive();
        }
        catch {
            return false;
        }
    }
    /**
     * The taken frame's work ran from `startMs` to `endMs`; `part.finderMs` the page-thread finder call inside it (0 or absent:
     * none), `part.width` the analysis width. The share rule, the work record and the rung follow.
     */
    done(startMs, endMs, part = {}) {
        const w = Math.max(0, endMs - startMs);
        const narrow = this.narrowNow;
        this.narrowNow = false;
        this.doneCount += 1;
        this.nextAtMs = endMs + w;
        if (this.f24 !== "off") {
            this.sinceTurn = false;
            if (this.pieceNow) {
                this.pieceNow = false;
                this.engineFresh = false;
                if (this.firstNumber.isSet)
                    this.askTurn();
            }
            else if (this.onTurn)
                this.release();
        }
        this.record("frame", w);
        if (!this.measured && !narrow) {
            this.firstWorks.push(w);
            if (this.firstWorks.length >= GOVERNOR_WINDOW)
                this.measure(endMs);
        }
        const f = Math.max(0, Math.min(w, part.finderMs ?? 0));
        if (f > 0) {
            this.record("finder", f);
            this.finderParts.push(f);
            if (this.finderParts.length > GOVERNOR_WINDOW)
                this.finderParts.shift();
            this.finderCalls += 1;
            // F17 rule 5: one finder call over the unit bans the page-thread finder at once (red before: a median of 5 calls, 107 s in u-t20-wslow).
            // S3 F21: an ask of the ladder over the unit stops the asks instead (the plan goes back to the rung's own, assumed on Z).
            if (f > GOV_UNIT_MS) {
                if (this.lastPlanWhere === "ladder")
                    this.ladderAskBanned = true;
                else
                    this.pageFinderBanned = true;
            }
        }
        const width = part.width ?? null;
        if (width != null && width > 0) {
            if (part.fullWidth != null && part.fullWidth > 0)
                this.baseWidth = Math.max(this.baseWidth ?? 0, part.fullWidth);
            else if (GOVERNOR_RUNGS[this.level].width == null && !narrow)
                this.baseWidth = Math.max(this.baseWidth ?? 0, width);
            this.pixelPerWidth.push((w - f) / width);
            if (this.pixelPerWidth.length > GOVERNOR_WINDOW)
                this.pixelPerWidth.shift();
        }
        this.framesOnRung += 1;
        // F23: the narrow first frame is not a full-width work sample (W_z5 is measured on full-width frames where they run); the rung
        // for frame 2 is this one when its predicted work is under GOV_UNIT_MS, else the shed rule's pick.
        if (narrow) {
            const p = this.predict(this.level);
            if (p > GOV_UNIT_MS) {
                this.lowSinceMs = null;
                this.shed(endMs, p, "first frame predicts over the unit");
            }
            return;
        }
        this.works.push(w);
        if (this.works.length > GOVERNOR_WINDOW)
            this.works.shift();
        // F17: one piece over the unit never runs twice. A banned page-thread finder, or one frame over GOV_UNIT_MS, sheds now in one
        // step to the first rung whose predicted work is GOVERNOR_SHED_MS or less; no window is waited for (red before: 5 frames).
        if (this.pageFinderBanned && GOVERNOR_RUNGS[this.level].where === "page") {
            this.lowSinceMs = null;
            this.shed(endMs, w, "finder over the unit");
            return;
        }
        if (w > GOV_UNIT_MS) {
            this.lowSinceMs = null;
            this.shed(endMs, w, "frame over the unit");
            return;
        }
        if (this.works.length < GOVERNOR_WINDOW)
            return;
        const m = median(this.works);
        if (m > GOVERNOR_SHED_MS) {
            this.lowSinceMs = null;
            this.shed(endMs, m);
            return;
        }
        if (m < GOVERNOR_UP_MS && this.level > 0) {
            this.lowSinceMs ?? (this.lowSinceMs = endMs);
            if (endMs - this.lowSinceMs >= GOVERNOR_UP_AFTER_MS) {
                const up = this.prevEligible(this.level);
                if (up != null)
                    this.move(up, endMs, m);
                this.lowSinceMs = endMs;
            }
        }
        else
            this.lowSinceMs = null;
    }
    /** S5-SPEC: the earliest moment the share rule takes a frame (the frame loop pushes or pulls for it; done() is the only share rule). */
    nextAt() {
        return this.turnWait ? Infinity : this.nextAtMs;
    }
    /** No worker could be made after all (createWorkerFaceFinder gave none, or it failed): the worker rungs go and the rung is chosen again. */
    workerFailed() {
        if (!this.workerOk)
            return;
        this.workerOk = false;
        if (GOVERNOR_RUNGS[this.level].needs === "worker")
            this.shed(this.now(), median(this.works) ?? 0, "worker failed", true);
    }
    /**
     * Rules 2 to 5 for a recurring job other than `frame`: run `fn` now (true) or skip it (false) while the share rule or the
     * job's own period holds it back. A late view runs first.
     */
    run(name, fn) {
        const t0 = this.now();
        const job = this.job(name);
        const m = median(job.recent);
        // S9 F31: while the frame's release token waits and no governed job started since, this task is part of the queue's turn
        const inTurn = this.releaseAt != null && this.releaseAt === this.starts;
        if ((t0 < this.nextAtMs && !inTurn) || (job.lastStartMs != null && m != null && t0 - job.lastStartMs < GOV_JOB_PERIOD_FACTOR * m)) {
            job.skipped += 1;
            return false;
        }
        this.starts += 1;
        this.viewFirst(t0);
        const start = this.now();
        job.lastStartMs = start;
        try {
            fn();
        }
        finally {
            const end = this.now();
            const d = Math.max(0, end - start);
            this.nextAtMs = Math.max(this.nextAtMs, end + d);
            this.record(name, d);
            if ((median(job.recent) ?? 0) > GOV_UNIT_MS && !this.overUnit.has(name)) {
                this.overUnit.add(name);
                if (this.log.length < 100)
                    this.log.push({ atMs: Math.round(end), rung: GOVERNOR_RUNGS[this.level].name, wMs: Math.round(d), why: `over_unit ${name}` });
            }
        }
        return true;
    }
    job(name) {
        let j = this.jobs.get(name);
        if (!j) {
            j = { count: 0, total: 0, longest: 0, recent: [], lastStartMs: null, skipped: 0 };
            this.jobs.set(name, j);
        }
        return j;
    }
    record(name, d) {
        const j = this.job(name);
        j.count += 1;
        j.total += d;
        if (d > j.longest)
            j.longest = d;
        j.recent.push(d);
        if (j.recent.length > KEEP)
            j.recent.shift();
    }
    eligible(i) {
        const r = GOVERNOR_RUNGS[i];
        if (r.needs === "worker" && !this.workerOk)
            return false;
        if (r.needs === "noWorker" && this.workerOk)
            return false;
        if (r.where === "page" && this.pageFinderBanned)
            return false;
        return true;
    }
    /** Rule 6: the predicted work of a frame on rung i from the measured finder part and pixel work. */
    predict(i) {
        const r = GOVERNOR_RUNGS[i];
        const wf = median(this.finderParts) ?? 0;
        // The finder's share of frames on the current rung: W_f stands for the frames that called it.
        const lad = this.ladderMode();
        const share = this.framesOnRung > 0 && (lad || GOVERNOR_RUNGS[this.level].where === "page") ? Math.min(1, this.finderCalls / this.framesOnRung) : 1;
        const ppw = median(this.pixelPerWidth);
        const base = this.baseWidth ?? 640;
        const px = (width) => (ppw == null ? Math.max(0, (median(this.works) ?? 0) - wf * share) : ppw * Math.min(base, width ?? base));
        // S3 F21: an off-thread ask is charged its measured page-thread part (the finder job) and nothing more, on every rung.
        if (lad)
            return px(r.width) + wf;
        if (r.where !== "page")
            return px(r.width);
        return px(r.width) + wf / r.finderEvery;
    }
    /** Rule 6: in one step, the first eligible rung after this one (or from the top) whose predicted work is GOVERNOR_SHED_MS or less, else Z. */
    shed(atMs, w, why, fromStart = false) {
        let pick = GOVERNOR_RUNGS.length - 1;
        for (let i = fromStart ? 0 : this.level + 1; i < GOVERNOR_RUNGS.length; i++) {
            if (!this.eligible(i))
                continue;
            if (this.predict(i) <= GOVERNOR_SHED_MS) {
                pick = i;
                break;
            }
        }
        if (pick !== this.level)
            this.move(pick, atMs, w, why);
        else {
            this.works = [];
            this.framesOnRung = 0;
            this.finderCalls = 0;
        }
    }
    prevEligible(from) {
        for (let i = from - 1; i >= 0; i--)
            if (this.eligible(i))
                return i;
        return null;
    }
    move(level, atMs, w, why) {
        this.level = level;
        // A new rung is judged on its own frames.
        this.works = [];
        this.framesOnRung = 0;
        this.finderCalls = 0;
        this.sinceFinder = Infinity;
        if (this.log.length < 100)
            this.log.push({ atMs: Math.round(atMs), rung: GOVERNOR_RUNGS[level].name, wMs: Math.round(w), ...(why ? { why } : {}) });
        if (GOVERNOR_RUNGS[level].where === "worker" && !this.workerAsked) {
            this.workerAsked = true;
            try {
                this.onWorker?.();
            }
            catch {
                this.workerFailed();
            }
        }
    }
    /**
     * S2 F20: a named one-off piece (a load stage, a worker start, a restart, an HD drop) ran from `startMs` to `endMs`. Recorded
     * for the self-check and the saved file, so a long task can be named by the span it falls in; never governed (it is not recurring).
     */
    oneOff(name, startMs, endMs) {
        if (this.oneOffList.length >= GOV_ONE_OFF_KEEP || !Number.isFinite(startMs) || !Number.isFinite(endMs))
            return;
        this.oneOffList.push({ name: String(name).slice(0, 40), startMs: Math.round(startMs), endMs: Math.round(Math.max(startMs, endMs)) });
        this.afterPiece();
    }
    /**
     * S6 F24 (replaces S3-2's held window, which was wall time): a synchronous one-time piece that held the page thread from
     * startMs to endMs (the session's start). Recorded as a one-off; with F24 the next governed piece waits for a turn of the queue.
     */
    piece(name, startMs, endMs) {
        this.oneOffList.length < GOV_ONE_OFF_KEEP && Number.isFinite(startMs) && Number.isFinite(endMs) && this.oneOffList.push({ name: String(name).slice(0, 40), startMs: Math.round(startMs), endMs: Math.round(Math.max(startMs, endMs)) });
        this.afterPiece();
    }
    /** S6 F24: the engine is ready: no frame until a turn of the queue; its first frame is a one-time piece (a turn follows it). */
    engineReady() {
        if (this.f24 === "off")
            return;
        this.engineFresh = true;
        this.afterPiece();
    }
    /** S6 F24: token waits (asked, the wait of each answered token in ms, newest 40) for the self-check. */
    turns() {
        return { asked: this.turnsAsked, waits: [...this.turnWaits], beforeNumber: this.firstNumber.beforeNumber };
    }
    /** S7 F28: the session's first number is on screen (the flag queueTurn.ts owns); from now on F24 W1 as before. */
    numberSet() {
        this.firstNumber.numberSet();
    }
    afterPiece() {
        if (this.f24 === "off")
            return;
        this.sinceTurn = false;
        if (this.firstNumber.isSet)
            this.askTurn();
    }
    /** The one token: a default-priority task; until it runs no governed piece starts, and the next is pulled from it (onTurn). */
    askTurn() {
        if (this.turnWait)
            return;
        this.turnWait = true;
        this.turnsAsked += 1;
        if (!this.firstNumber.isSet)
            this.firstNumber.beforeNumber += 1;
        this.token((waitMs) => {
            this.turnWait = false;
            this.sinceTurn = true;
            this.turnWaits.push(waitMs);
            if (this.turnWaits.length > GOV_ONE_OFF_KEEP)
                this.turnWaits.shift();
            return true;
        });
    }
    /**
     * S9 F31: the release token, posted at a steady frame's end where a frame loop pulls from the token (onTurn wired; with none
     * there is nothing to release to), at most one pending; one-time pieces keep F24 and F28, and it
     * touches neither sinceTurn nor the turns count). When it runs with no governed job started since, no F24 token waiting and
     * the window still open, the window ends now and the next frame is pulled from it (onTurn). A stale token does nothing, so on
     * a queue that does not turn within the frame's work time every frame is as under the wall-time rule.
     */
    release() {
        if (this.releaseAt != null)
            return;
        const at = this.starts;
        this.releaseAt = at;
        this.shareAsked += 1;
        this.token((waitMs) => {
            this.releaseAt = null;
            this.shareWaits.push(waitMs);
            if (this.shareWaits.length > GOV_ONE_OFF_KEEP)
                this.shareWaits.shift();
            if (this.starts !== at || this.turnWait || !(this.now() < this.nextAtMs))
                return false;
            this.nextAtMs = this.now();
            this.shareReleased += 1;
            return true;
        });
    }
    /** The one token helper: a default task through `post`; `then` gets its wait in ms and says whether the next piece is pulled (onTurn). */
    token(then) {
        const t0 = this.now();
        this.post(() => {
            if (!then(Math.round(this.now() - t0)))
                return;
            try {
                this.onTurn?.();
            }
            catch {
                // the loop's fault never stops the token
            }
        });
    }
    /** S2 F18: W_z5 from the frames taken so far (none: slow), once per governor. */
    measure(atMs) {
        const wz5 = median(this.firstWorks);
        const m = { wz5Ms: wz5 == null ? null : Math.round(wz5 * 10) / 10, slow: wz5 == null || wz5 > GOV_FAST_MS, atMs: Math.round(atMs), frames: this.firstWorks.length };
        this.measured = m;
        const go = () => {
            try {
                this.onMeasured?.(m);
            }
            catch {
                // the session's fault in starting a load never stops the frames
            }
        };
        if (this.f24 !== "off")
            this.post(go);
        else
            go();
    }
    /** S2 F18: the thread's measure, null before it. */
    threadMeasure() {
        return this.measured;
    }
    /**
     * S2 F15b: on a slow thread the finder ladder runs its finder off the page thread (its worker rung), so the governor's own
     * worker rungs go (a second worker would load a second model) and the rung is chosen again; the page rungs then ask the
     * ladder, whose asynchronous rung costs the page thread one bitmap.
     */
    ladderOwnsWorker() {
        this.onWorker = null;
        // S3 F21: no second model, and the face question goes to the ladder on every rung while it is alive (ladderAlive).
        this.ladderFinder = true;
        if (!this.workerOk)
            return;
        this.workerOk = false;
        if (GOVERNOR_RUNGS[this.level].needs === "worker")
            this.shed(this.now(), median(this.works) ?? 0, "ladder worker", true);
    }
    rung() {
        return this.level;
    }
    /** Where the current rung runs the finder: "page", "worker" or "none" (rung Z). */
    where() {
        return GOVERNOR_RUNGS[this.level].where;
    }
    check() {
        const work = {};
        for (const [k, j] of this.jobs)
            work[k] = { count: j.count, total: Math.round(j.total), median: median(j.recent), longest: Math.round(j.longest) };
        const ppw = median(this.pixelPerWidth);
        return {
            rung: GOVERNOR_RUNGS[this.level].name,
            level: this.level,
            medianWorkMs: median(this.works),
            taken: this.taken,
            skipped: this.skipped,
            log: [...this.log],
            finderMs: median(this.finderParts),
            pixelMs: ppw == null ? null : ppw * (this.baseWidth ?? 640),
            worker: this.workerOk,
            ...(this.ladderFinder ? { ladderFinder: true, ladderAsks: this.ladderAsks, ladderAskBanned: this.ladderAskBanned } : {}),
            work,
            overUnit: [...this.overUnit],
            oneOffs: [...this.oneOffList],
            ...(this.f24 !== "off" ? { f24: this.f24, turns: this.turns(), share: { asked: this.shareAsked, released: this.shareReleased, waitMsMedian: median(this.shareWaits) } } : {}),
            ...(this.measured ? { wz5Ms: this.measured.wz5Ms, slowThread: this.measured.slow } : {}),
        };
    }
}
