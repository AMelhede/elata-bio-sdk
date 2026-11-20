/**
 * S5-SPEC 3.1 items 1 to 3 (2026-11-19): the one video frame loop, one per video element. The only file in the library and the page
 * that calls requestVideoFrameCallback.
 *
 * Physical mechanism: a thread with less free time than frame work plus its rendering update per camera interval cannot take every
 * frame, so it must spend exactly one thread turn per frame it does take. The arm rule is decided once per delivered frame, inside
 * that frame's own task, after the taker returns (`end`): T = the median interval of the last 5 presented frames.
 *  - PUSH when the taker's `nextAtMs()` is at or before end + T: the next callback is requested now, inside the task (0 extra turns;
 *    a thread that is not slow takes every presented frame, as before S4).
 *  - PULL otherwise: no request pending; one timer at min(nextAt, last delivered + the smallest subscriber maxGapMs). The timer task
 *    reads the video's current frame itself and delivers it (newest wins: CameraX STRATEGY_KEEP_ONLY_LATEST, AVFoundation
 *    alwaysDiscardsLateVideoFrames); with no new frame it requests one callback (push once).
 * An engine with no callback runs the pull path only (it replaces the sources' own timer branches).
 * SPEC-S10 F33 (2026-11-20): the pull is posted as a user-blocking task (scheduler.postTask) where the engine has one, else as a
 * timer; chosen by a feature test, never by kind. That is the only path: the S5a screen's winner (V2), its `variant` option, the
 * push-always branch and the bench's global are deleted (S5-SPEC 35). check().pullBy says which path ran.
 *
 * Long-term mechanism: one turn per taken frame, the governor's done() as the only share rule (built here).
 */
import { frameAdvanceGate } from "./frameAdvance.js";
function defaultPostTask() {
    const s = globalThis.scheduler;
    if (!s || typeof s.postTask !== "function" || typeof AbortController !== "function")
        return null;
    return (fn, ms) => {
        const c = new AbortController();
        s.postTask(fn, { priority: "user-blocking", delay: Math.max(0, ms), signal: c.signal }).catch(() => { });
        return c;
    };
}
const browserDeps = () => ({
    now: () => performance.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => {
        if (h && typeof h.abort === "function")
            h.abort();
        else
            clearTimeout(h);
    },
    postTask: defaultPostTask(),
});
const median = (a) => {
    if (!a.length)
        return null;
    const s = [...a].sort((x, y) => x - y);
    return s[s.length >> 1];
};
export class VideoFrameLoop {
    constructor(video, deps) {
        this.video = video;
        this.subs = new Set();
        this.taker = null;
        this.handle = null;
        this.pending = false;
        this.timer = null;
        this.inFrame = false;
        this.armedAtMs = -Infinity;
        this.lastDeliveredMs = null;
        this.presented = null;
        /** presentedFrames minus totalVideoFrames at the last callback (a pulled frame's presentedFrames is on the callback's counter). */
        this.countOffset = null;
        this.lastTotal = null;
        this.lastMediaTime = null;
        this.lastStampMs = null;
        this.recent = [];
        this.firstTakenMs = null;
        this.doneAtMs = [];
        this.n = { armed: 0, delivered: 0, taken: 0, pulled: 0, keepAlive: 0, workMs: 0, pullStampBad: 0 };
        this.onVisible = null;
        /** No callback on this engine: frameAdvance.ts decides a new frame (it trusts every read where the count is missing). */
        this.gate = null;
        this.cb = (now, meta) => this.onCallback(now, meta ?? null);
        this.deps = { ...browserDeps(), ...(deps ?? {}) };
    }
    /** The pull's path on this engine (T25). */
    get pullBy() {
        return this.deps.postTask ? "postTask" : "timer";
    }
    /** Whether this engine has the callback (else the loop runs the pull path only). */
    get supported() {
        return typeof this.video?.requestVideoFrameCallback === "function";
    }
    subscribe(fn, opts) {
        const s = { fn, maxGapMs: opts?.maxGapMs != null && opts.maxGapMs > 0 ? opts.maxGapMs : null };
        this.subs.add(s);
        this.listen();
        this.kick();
        return () => {
            this.subs.delete(s);
            this.idleCheck();
        };
    }
    setTaker(t) {
        this.taker = t;
        if (t) {
            this.listen();
            this.kick();
        }
        else
            this.idleCheck();
    }
    check() {
        return {
            pullBy: this.pullBy,
            armed: this.n.armed,
            delivered: this.n.delivered,
            taken: this.n.taken,
            pulled: this.n.pulled,
            keepAlive: this.n.keepAlive,
            workMs: Math.round(this.n.workMs),
            presentedFrames: this.presented,
            firstTakenMs: this.firstTakenMs == null ? null : Math.round(this.firstTakenMs),
            doneAtMs: [...this.doneAtMs],
            pullStampBad: this.n.pullStampBad,
        };
    }
    /** S6 F24: the governor's turn of the queue ran: pull the newest frame now, inside that task (the next governed piece is pulled from it). */
    wake() {
        if (this.pending || this.inFrame)
            return;
        if (!this.taker && this.subs.size === 0)
            return;
        this.clearTimer();
        this.pull();
    }
    /** The browser's own presented-frame count as of the last delivered frame (null before one). */
    presentedFrames() {
        return this.presented;
    }
    /** Start (or restart) the loop when nothing is armed: a callback where the engine has one, else a pull now. */
    kick() {
        if (this.pending || this.inFrame)
            return;
        if (!this.taker && this.subs.size === 0)
            return;
        this.clearTimer();
        if (this.supported)
            this.request(this.deps.now(), false);
        else
            this.pull(); // no callback: the first read now, as the timer path did
    }
    clearTimer() {
        if (this.timer != null)
            this.deps.clearTimer(this.timer);
        this.timer = null;
    }
    request(now, keep) {
        this.pending = true;
        this.armedAtMs = now;
        this.n.armed += 1;
        if (keep)
            this.n.keepAlive += 1;
        this.handle = this.video.requestVideoFrameCallback(this.cb);
    }
    total() {
        try {
            const q = this.video.getVideoPlaybackQuality?.();
            return typeof q?.totalVideoFrames === "number" ? q.totalVideoFrames : null;
        }
        catch {
            return null;
        }
    }
    onCallback(now, meta) {
        this.pending = false;
        this.handle = null;
        const tot = this.total();
        if (typeof meta?.presentedFrames === "number" && tot != null)
            this.countOffset = meta.presentedFrames - tot;
        this.deliver(now, meta, tot);
    }
    /** One delivered frame: the taker, the subscribers, then the arm rule, all inside this task. */
    deliver(now, meta, tot) {
        const startMs = this.deps.now();
        this.lastDeliveredMs = startMs;
        this.n.delivered += 1;
        if (typeof meta?.presentedFrames === "number")
            this.presented = meta.presentedFrames;
        const c = tot ?? (typeof meta?.presentedFrames === "number" ? meta.presentedFrames : null);
        if (c != null) {
            this.recent.push({ t: startMs, c });
            if (this.recent.length > 6)
                this.recent.shift();
        }
        this.lastTotal = tot;
        if (typeof meta?.mediaTime === "number") {
            this.lastMediaTime = meta.mediaTime;
            this.lastStampMs = startMs;
        }
        this.inFrame = true;
        let taken = false;
        let workMs = 0;
        try {
            const t = this.taker;
            if (t) {
                taken = t.frame(now, meta) === true;
                if (taken) {
                    workMs = Math.max(0, this.deps.now() - startMs);
                    this.n.taken += 1;
                    this.n.workMs += workMs;
                    this.firstTakenMs ?? (this.firstTakenMs = startMs);
                    if (this.doneAtMs.length < 3)
                        this.doneAtMs.push(Math.round(startMs + workMs));
                }
            }
            const f = { now, meta, armedAtMs: this.armedAtMs, taken, workMs };
            for (const s of [...this.subs]) {
                try {
                    s.fn(f);
                }
                catch {
                    /* a subscriber's fault never stops the loop */
                }
            }
        }
        finally {
            this.inFrame = false;
        }
        this.arm(this.deps.now());
    }
    /** The median interval of the last 5 presented frames (null before 2 frames). */
    intervalMs() {
        const d = [];
        for (let i = 1; i < this.recent.length; i++) {
            const a = this.recent[i - 1];
            const b = this.recent[i];
            if (b.c > a.c)
                d.push((b.t - a.t) / (b.c - a.c));
        }
        return median(d.slice(-5));
    }
    /** The arm rule at the end of a delivered frame's task (S5-SPEC 3.1 item 1). */
    arm(end) {
        if (!this.taker && this.subs.size === 0)
            return;
        this.clearTimer();
        let gap = Infinity;
        for (const s of this.subs)
            if (s.maxGapMs != null && s.maxGapMs < gap)
                gap = s.maxGapMs;
        const tAt = this.taker ? this.taker.nextAtMs() : Infinity;
        const gAt = gap === Infinity || this.lastDeliveredMs == null ? Infinity : this.lastDeliveredMs + gap;
        if (!this.supported) {
            const poll = this.taker?.pollMs ?? this.intervalMs() ?? 1000 / 30;
            this.pullAt(Math.min(Math.max(tAt, end + poll), gAt));
            return;
        }
        const T = this.intervalMs();
        if (T == null || tAt <= end + T) {
            if (tAt !== Infinity || gAt !== Infinity)
                this.request(end, tAt > end + (T ?? 0) && gAt < tAt);
            return;
        }
        const at = Math.min(tAt, gAt);
        if (at === Infinity)
            return;
        if (gAt < tAt)
            this.n.keepAlive += 1;
        this.pullAt(at);
    }
    pullAt(at) {
        const ms = Math.max(0, at - this.deps.now());
        const run = () => {
            this.timer = null;
            this.pull();
        };
        this.timer = this.deps.postTask ? this.deps.postTask(run, ms) : this.deps.setTimer(run, ms);
    }
    /** The pull task: the video's current frame, delivered when it is new; else one callback (push once). */
    pull() {
        if (this.pending || this.inFrame)
            return;
        const v = this.video;
        const tot = this.total();
        const ct = typeof v.currentTime === "number" ? v.currentTime : null;
        const ready = v.readyState == null || v.readyState >= 2;
        if (!this.supported)
            this.gate ?? (this.gate = frameAdvanceGate(v));
        const fresh = this.gate ? ready && this.gate() : ready && (tot != null && this.lastTotal != null ? tot > this.lastTotal : tot != null && this.lastTotal == null ? true : ct != null && ct !== this.lastMediaTime);
        const now = this.deps.now();
        if (!fresh) {
            if (this.supported)
                this.request(now, false);
            else
                this.pullAt(now + (this.taker?.pollMs ?? this.intervalMs() ?? 1000 / 30));
            return;
        }
        const meta = { pulled: true };
        if (ct != null)
            meta.mediaTime = ct;
        if (tot != null)
            meta.presentedFrames = this.countOffset != null ? tot + this.countOffset : tot;
        // K76: a pulled stamp rises and sits within one camera interval of the elapsed time since the last stamped frame.
        if (ct != null && this.lastMediaTime != null && this.lastStampMs != null) {
            const T = this.intervalMs() ?? 1000 / 30;
            const el = (now - this.lastStampMs) / 1000;
            const dm = ct - this.lastMediaTime;
            if (!(dm > 0) || dm > el + T / 1000)
                this.n.pullStampBad += 1;
        }
        this.n.pulled += 1;
        this.deliver(now, meta, tot);
    }
    listen() {
        if (this.onVisible || typeof document === "undefined" || typeof document.addEventListener !== "function")
            return;
        this.onVisible = () => {
            if (document.visibilityState === "visible")
                this.kick();
        };
        document.addEventListener("visibilitychange", this.onVisible);
    }
    /** No taker and no subscriber: cancel what is armed and stop listening. */
    idleCheck() {
        if (this.taker || this.subs.size > 0)
            return;
        this.clearTimer();
        if (this.pending && this.handle != null && typeof this.video.cancelVideoFrameCallback === "function")
            this.video.cancelVideoFrameCallback(this.handle);
        this.pending = false;
        this.handle = null;
        if (this.onVisible && typeof document !== "undefined")
            document.removeEventListener("visibilitychange", this.onVisible);
        this.onVisible = null;
    }
}
const loops = new WeakMap();
/** The one loop of this video element (made on first use; `deps` only on that first call, for tests). */
export function frameLoopFor(video, deps) {
    let l = loops.get(video);
    if (!l) {
        l = new VideoFrameLoop(video, deps);
        loops.set(video, l);
    }
    return l;
}
