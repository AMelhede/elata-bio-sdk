/** The tick's period: four views a second, so a deadline is met within a quarter second of its moment. */
export const DISPLAY_TICK_MS = 250;
/** A live camera whose frame counter has not moved for this long is stalled. */
export const CAMERA_STALL_MS = 2000;
/**
 * The browser's frame counter, whichever exists first: presentedFrames from requestVideoFrameCallback, else
 * getVideoPlaybackQuality().totalVideoFrames, else currentTime. state() is "alive" while it advanced within CAMERA_STALL_MS,
 * "stalled" when it did not, "off" with the track ended or muted or the page hidden. restarting(true) marks a camera restart
 * the page itself makes: alive until restarting(false). pictureStalled (frameHealth.ts) turns a counter that moves over a
 * picture that does not change, or reads that fail, into "stalled" too.
 */
export class CameraAliveMeter {
    constructor(video, track = () => null, hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden", pictureStalled = () => false) {
        this.video = video;
        this.track = track;
        this.hidden = hidden;
        this.pictureStalled = pictureStalled;
        this.presented = null;
        this.vfcHandle = null;
        this.lastCount = null;
        this.movedAtMs = null;
        this.restart = false;
        const v = video;
        if (v && typeof v.requestVideoFrameCallback === "function") {
            const cb = (_now, meta) => {
                this.presented = typeof meta?.presentedFrames === "number" ? meta.presentedFrames : (this.presented ?? 0) + 1;
                this.vfcHandle = v.requestVideoFrameCallback(cb);
            };
            this.vfcHandle = v.requestVideoFrameCallback(cb);
        }
    }
    /** The frame count the browser reports now, or null when the engine gives none. */
    count() {
        if (this.presented != null)
            return this.presented;
        const v = this.video;
        if (!v)
            return null;
        const q = typeof v.getVideoPlaybackQuality === "function" ? v.getVideoPlaybackQuality()?.totalVideoFrames : undefined;
        if (typeof q === "number" && q > 0)
            return q;
        return typeof v.currentTime === "number" ? v.currentTime : null;
    }
    restarting(on) {
        this.restart = on;
    }
    state(nowMs) {
        const c = this.count();
        if (c != null && c !== this.lastCount) {
            this.lastCount = c;
            this.movedAtMs = nowMs;
        }
        this.movedAtMs ?? (this.movedAtMs = nowMs);
        if (this.restart) {
            this.movedAtMs = nowMs;
            return "alive";
        }
        const t = this.track();
        if (this.hidden() || (t != null && (t.readyState === "ended" || t.muted === true)))
            return "off";
        if (this.pictureStalled())
            return "stalled";
        return nowMs - this.movedAtMs > CAMERA_STALL_MS ? "stalled" : "alive";
    }
    stop() {
        if (this.vfcHandle != null && typeof this.video?.cancelVideoFrameCallback === "function")
            this.video.cancelVideoFrameCallback(this.vfcHandle);
        this.vfcHandle = null;
    }
}
/**
 * Starts the tick: one view at once (the early first tick, so the clock starts when the camera opens), then every intervalMs,
 * plus one extra view at the moment the forced rules fall due when that comes before the next interval (PulseDisplay.dueInMs),
 * so a forced number never waits for the timer's phase. stop() ends both.
 */
export function startDisplayTick(o) {
    const now = o.now ?? (() => performance.now());
    const every = o.intervalMs ?? DISPLAY_TICK_MS;
    const set = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    const clear = o.clearTimer ?? ((h) => clearTimeout(h));
    let stopped = false;
    let early = null;
    let regular = null;
    const tickNow = () => {
        if (stopped)
            return;
        const t = now();
        o.beforeView?.(t);
        o.onView(o.display.view(t, o.face(), o.camera(t)), t);
        if (early != null)
            clear(early);
        early = null;
        const due = o.display.dueInMs();
        // Due now: this view was the forced one (or nothing exists to force); never a zero-delay loop.
        if (due != null && due > 0 && due < every)
            early = set(() => { early = null; tickNow(); }, due);
    };
    const loop = () => {
        if (stopped)
            return;
        tickNow();
        regular = set(loop, every);
    };
    loop();
    return {
        tickNow,
        stop: () => {
            stopped = true;
            if (early != null)
                clear(early);
            if (regular != null)
                clear(regular);
        },
    };
}
