/**
 * S4-SPEC L1 (2026-11-19): the one video frame loop, one per video element. The only file in the library and the page that calls
 * requestVideoFrameCallback.
 *
 * Physical mechanism: a video frame callback is a request for a main-thread frame; the callback runs inside the browser's rendering
 * update and is followed by style, layout, paint and commit. Re-arming inside every callback keeps a request always pending, so on a
 * thread slower than the camera the browser runs rendering updates back to back and the timers and messages wait (idle 1.6%
 * measured, TRIED 1530). Here the page asks for a frame at one arm point, only when it will use one: after the rendering update of
 * the last frame (the first task after it, a MessageChannel message), at the taker's `nextAtMs()` (the governor's share rule), or
 * at the last delivered frame plus the smallest `maxGapMs` of the subscribers (the camera meter's keep-alive). Never inside a
 * callback. On a thread that is not slow, `nextAtMs` is already past when the frame ends, so the loop arms at once and every
 * presented frame is taken as before.
 *
 * Long-term mechanism: one arm point, the frame's cost counted to the end of its rendering update (built here and in governor.ts settle).
 */
function defaultPost() {
    const MC = globalThis.MessageChannel;
    if (typeof MC !== "function")
        return (fn) => void setTimeout(fn, 0);
    const ch = new MC();
    const q = [];
    ch.port1.onmessage = () => q.shift()?.();
    return (fn) => {
        q.push(fn);
        ch.port2.postMessage(0);
    };
}
const browserDeps = () => ({
    now: () => performance.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h),
    post: defaultPost(),
});
export class VideoFrameLoop {
    constructor(video, deps) {
        this.video = video;
        this.subs = new Set();
        this.taker = null;
        this.handle = null;
        this.pending = false;
        this.timer = null;
        this.inCallback = false;
        this.settling = false;
        this.armedAtMs = -Infinity;
        this.lastDeliveredMs = null;
        this.firstMs = null;
        this.presented = null;
        this.n = { armed: 0, delivered: 0, taken: 0, keepAlive: 0, workMs: 0, busyMs: 0 };
        this.onVisible = null;
        this.cb = (now, meta) => this.onFrame(now, meta ?? null);
        this.deps = { ...browserDeps(), ...(deps ?? {}) };
    }
    /** Whether this engine has the callback at all (else the loop is inert and the timer paths read the video). */
    get supported() {
        return typeof this.video?.requestVideoFrameCallback === "function";
    }
    subscribe(fn, opts) {
        const s = { fn, maxGapMs: opts?.maxGapMs != null && opts.maxGapMs > 0 ? opts.maxGapMs : null };
        this.subs.add(s);
        this.listen();
        this.armAt(this.deps.now());
        return () => {
            this.subs.delete(s);
            this.idleCheck();
        };
    }
    setTaker(t) {
        this.taker = t;
        if (t) {
            this.listen();
            this.armAt(this.deps.now());
        }
        else
            this.idleCheck();
    }
    check() {
        const now = this.deps.now();
        const span = this.firstMs == null ? 0 : now - this.firstMs;
        return {
            armed: this.n.armed,
            delivered: this.n.delivered,
            taken: this.n.taken,
            keepAlive: this.n.keepAlive,
            workMs: Math.round(this.n.workMs),
            busyMs: Math.round(this.n.busyMs),
            freeMs: Math.round(span - this.n.busyMs),
            presentedFrames: this.presented,
        };
    }
    /** The browser's own presented-frame count as of the last delivered frame (null before one). */
    presentedFrames() {
        return this.presented;
    }
    /** The one arm rule: at = min(taker's nextAtMs, last delivered + smallest maxGapMs); at <= now arms now, else one timer to at. */
    armAt(now) {
        if (!this.supported || this.pending || this.inCallback || this.settling)
            return;
        if (this.timer != null) {
            this.deps.clearTimer(this.timer);
            this.timer = null;
        }
        let gap = Infinity;
        for (const s of this.subs)
            if (s.maxGapMs != null && s.maxGapMs < gap)
                gap = s.maxGapMs;
        const tAt = this.taker ? this.taker.nextAtMs() : Infinity;
        const gAt = gap === Infinity ? Infinity : this.lastDeliveredMs == null ? -Infinity : this.lastDeliveredMs + gap;
        const at = Math.min(tAt, gAt);
        if (at === Infinity)
            return; // nobody will use a frame: nothing armed
        const keep = gAt < tAt;
        if (at <= now)
            this.request(now, keep);
        else
            this.timer = this.deps.setTimer(() => {
                this.timer = null;
                const t = this.deps.now();
                this.armAt(t);
            }, at - now);
    }
    request(now, keep) {
        this.pending = true;
        this.armedAtMs = now;
        this.n.armed += 1;
        if (keep)
            this.n.keepAlive += 1;
        this.handle = this.video.requestVideoFrameCallback(this.cb);
    }
    onFrame(now, meta) {
        this.pending = false;
        this.handle = null;
        const startMs = this.deps.now();
        this.firstMs ?? (this.firstMs = startMs);
        this.lastDeliveredMs = startMs;
        this.n.delivered += 1;
        if (typeof meta?.presentedFrames === "number")
            this.presented = meta.presentedFrames;
        this.inCallback = true;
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
            this.inCallback = false;
        }
        // The first task after this rendering update: the frame's cost runs to here.
        this.settling = true;
        this.deps.post(() => {
            this.settling = false;
            const afterMs = this.deps.now();
            this.n.busyMs += Math.max(0, afterMs - startMs);
            try {
                this.taker?.settle(startMs, afterMs);
            }
            finally {
                this.armAt(afterMs);
            }
        });
    }
    listen() {
        if (this.onVisible || typeof document === "undefined" || typeof document.addEventListener !== "function")
            return;
        this.onVisible = () => {
            if (document.visibilityState === "visible")
                this.armAt(this.deps.now());
        };
        document.addEventListener("visibilitychange", this.onVisible);
    }
    /** No taker and no subscriber: cancel what is armed and stop listening. */
    idleCheck() {
        if (this.taker || this.subs.size > 0)
            return;
        if (this.timer != null)
            this.deps.clearTimer(this.timer);
        this.timer = null;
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
