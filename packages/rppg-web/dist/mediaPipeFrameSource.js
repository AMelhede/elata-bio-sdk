import { frameAdvanceGate } from "./frameAdvance.js";
import { frameLoopFor } from "./videoFrameLoop.js";
export class MediaPipeFrameSource {
    constructor(video, opts = {}) {
        this.video = video;
        this.opts = opts;
        this.onFrame = null;
        this.onError = null;
        this.running = false;
        this.timer = null;
        this.loopTaken = false;
        this.lastError = null;
        // create an offscreen canvas
        this.canvas = document.createElement("canvas");
        this.canvas.width = video.videoWidth || video.width || 320;
        this.canvas.height = video.videoHeight || video.height || 240;
        const ctx = this.canvas.getContext("2d", {
            willReadFrequently: true,
        });
        if (!ctx)
            throw new Error("2D context unavailable");
        this.ctx = ctx;
    }
    async start() {
        if (this.running)
            return;
        this.running = true;
        const fps = this.opts.fps || 30;
        const interval = 1000 / fps;
        const loop = frameLoopFor(this.video);
        if (loop.supported) {
            // S4-SPEC L3: the library's one frame loop; this source has no governor, so its taker takes every frame.
            this.loopTaken = true;
            loop.setTaker({
                nextAtMs: () => -Infinity,
                frame: (now, meta) => {
                    if (!this.running)
                        return false;
                    this.captureFrame(now, meta);
                    return true;
                },
                settle: () => { },
            });
        }
        else {
            // A camera slower than the timer is read once per frame it presents, not once per tick (frameAdvance.ts).
            const advanced = frameAdvanceGate(this.video);
            this.timer = setInterval(
            // performance.now(), the clock requestVideoFrameCallback gives (Date.now() here froze the page).
            () => {
                if (advanced())
                    this.captureFrame(performance.now(), null);
            }, interval);
        }
    }
    async stop() {
        this.running = false;
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        if (this.loopTaken)
            frameLoopFor(this.video).setTaker(null);
        this.loopTaken = false;
    }
    getLastError() {
        return this.lastError;
    }
    captureFrame(now, metadata) {
        try {
            this.ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
            const img = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
            // Live MediaStream sources always report mediaTime: 0; prefer now for accurate windowing.
            const ts = typeof metadata?.mediaTime === "number" && metadata.mediaTime > 0
                ? metadata.mediaTime * 1000
                : typeof now === "number"
                    ? now
                    : performance.now();
            const frame = {
                data: img.data,
                width: this.canvas.width,
                height: this.canvas.height,
                timestampMs: ts,
            };
            if (this.onFrame)
                this.onFrame(frame);
        }
        catch (error) {
            this.reportError("capture_failed", "capture", error);
        }
    }
    reportError(code, stage, cause) {
        const message = cause instanceof Error
            ? cause.message
            : "Failed to capture a browser video frame.";
        const error = {
            code,
            stage,
            message,
            timestampMs: Date.now(),
            cause,
        };
        this.lastError = error;
        this.onError?.(error);
    }
}
