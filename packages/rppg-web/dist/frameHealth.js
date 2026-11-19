/**
 * Frame health (SPEC-UNIVERSAL G4): an estimate exists whenever the pixels change, and a camera whose pixels do not change is
 * stated as stopped, never read as a pulse and never left silent.
 *
 * The clock check: a frame's time is the video callback's mediaTime when the engine gives one. On a virtual camera or a broken
 * driver that time can stand still or run at the wrong rate, and every rate read from it is wrong or missing (equal times give
 * a spectrum of span 0). So when, over FRAME_CLOCK_CHECK_MS of the callback's own clock, the frame clock moves under
 * FRAME_CLOCK_RATIO_MIN or over FRAME_CLOCK_RATIO_MAX times as far, or one time repeats FRAME_TIME_REPEATS frames in a row,
 * the frames are timed on the callback's own clock from then on, continuing from the last time given (no step).
 *
 * The picture check (S1c-SPEC F7, SPEC-UNIVERSAL G4 as written): a picture with detail and exactly zero change over
 * PICTURE_FROZEN_MS and PICTURE_FROZEN_FRAMES frames or more is a frozen camera, whatever the browser's frame counter does.
 * A live sensor has shot noise and read noise, so two frames of a picture with detail never match in all PICTURE_SAMPLE_PIXELS
 * sampled pixels; exact matches mean no new light was measured (a driver or a virtual camera repeating one buffer, which
 * also advances the counter: u-frozen@20 read on). A photo held to a real camera still differs frame to frame (the sensor's
 * noise), so a photo with a face shows a number. A flat picture (every sampled pixel within PICTURE_FLAT_LEVELS of the
 * others: a covered lens, a black frame) is never frozen: it goes on to the finder, which says "No face". The counter
 * argument is accepted and not read (callers unchanged). Reads that throw READ_FAILS_STALLED times in a row are a stopped
 * camera as well. Either is "stalled": the frames are not passed on, so the session's existing "no frames" path states it.
 * Long-term mechanism: frozen is decided by the measured light alone (built).
 */
export const FRAME_CLOCK_CHECK_MS = 5000;
export const FRAME_CLOCK_RATIO_MIN = 0.8;
export const FRAME_CLOCK_RATIO_MAX = 1.25;
export const FRAME_TIME_REPEATS = 3;
export const PICTURE_FROZEN_MS = 3000;
export const PICTURE_FROZEN_FRAMES = 3;
export const READ_FAILS_STALLED = 5;
/** Pixels compared per frame for the picture check (evenly spread, green channel): a cost that does not grow with the camera. */
export const PICTURE_SAMPLE_PIXELS = 4096;
/** F7: a picture whose sampled pixels all lie within this many levels of each other is flat (a covered lens), never frozen. */
export const PICTURE_FLAT_LEVELS = 2;
export class FrameHealth {
    constructor() {
        this.own = false;
        this.switchedAtMs = null;
        this.ratio = null;
        this.refRaw = null;
        this.refNow = 0;
        this.lastRaw = null;
        this.repeats = 0;
        this.lastOut = null;
        this.lastNow = 0;
        this.offset = 0;
        this.prevSample = null;
        this.sameSinceMs = null;
        this.sameFrames = 0;
        this.frozen = false;
        this.fails = 0;
        this.lastPictureMs = 0;
    }
    /** The time to give a frame: `raw` (the frame clock) until the check fails, then `nowMs` (the callback's) moved to continue it. */
    time(raw, nowMs) {
        if (!this.own) {
            this.repeats = this.lastRaw != null && raw === this.lastRaw ? this.repeats + 1 : 0;
            this.lastRaw = raw;
            let bad = this.repeats >= FRAME_TIME_REPEATS;
            if (this.refRaw == null) {
                this.refRaw = raw;
                this.refNow = nowMs;
            }
            else if (nowMs - this.refNow >= FRAME_CLOCK_CHECK_MS) {
                this.ratio = (raw - this.refRaw) / (nowMs - this.refNow);
                if (this.ratio < FRAME_CLOCK_RATIO_MIN || this.ratio > FRAME_CLOCK_RATIO_MAX)
                    bad = true;
                this.refRaw = raw;
                this.refNow = nowMs;
            }
            if (!bad) {
                this.lastOut = raw;
                this.lastNow = nowMs;
                return raw;
            }
            this.own = true;
            this.switchedAtMs = nowMs;
            this.offset = this.lastOut == null ? 0 : this.lastOut + Math.max(1, nowMs - this.lastNow) - nowMs;
        }
        const out = nowMs + this.offset;
        this.lastOut = out;
        this.lastNow = nowMs;
        return out;
    }
    /**
     * One frame's pixels (RGBA) and the browser's frame counter for it (null when the engine gives none); true while the
     * picture is frozen (the frame is not to be passed on).
     */
    picture(nowMs, data, _counter = null) {
        this.fails = 0;
        const px = Math.floor(data.length / 4);
        if (px === 0)
            return this.frozen;
        const n = Math.min(PICTURE_SAMPLE_PIXELS, px);
        const stride = Math.max(1, Math.floor(px / n));
        const s = new Uint8Array(n);
        let lo = 255;
        let hi = 0;
        for (let i = 0; i < n; i++) {
            const g = data[i * stride * 4 + 1];
            s[i] = g;
            if (g < lo)
                lo = g;
            if (g > hi)
                hi = g;
        }
        const flat = hi - lo <= PICTURE_FLAT_LEVELS;
        const prev = this.prevSample;
        let same = prev != null && prev.length === n;
        if (same && prev)
            for (let i = 0; i < n; i++)
                if (prev[i] !== s[i]) {
                    same = false;
                    break;
                }
        if (same) {
            this.sameSinceMs ?? (this.sameSinceMs = this.lastPictureMs);
            this.sameFrames += 1;
        }
        else {
            this.sameSinceMs = null;
            this.sameFrames = 0;
        }
        this.prevSample = s;
        this.lastPictureMs = nowMs;
        // sameFrames counts repeats, so the frozen run holds sameFrames + 1 frames.
        this.frozen = !flat && this.sameSinceMs != null && nowMs - this.sameSinceMs >= PICTURE_FROZEN_MS && this.sameFrames + 1 >= PICTURE_FROZEN_FRAMES;
        return this.frozen;
    }
    /** A pixel read (draw or readback) threw. */
    readFailed() {
        this.fails += 1;
    }
    stalled() {
        return this.frozen || this.fails >= READ_FAILS_STALLED;
    }
    check() {
        return {
            clock: this.own ? "own" : "frame",
            clockRatio: this.ratio,
            clockSwitchedAtMs: this.switchedAtMs,
            pictureFrozen: this.frozen,
            readFails: this.fails,
            stalled: this.stalled(),
        };
    }
}
