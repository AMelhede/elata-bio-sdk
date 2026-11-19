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
/** The callback's metadata (VideoFrameCallbackMetadata); any field may be missing. */
export type VideoFrameMeta = {
    presentedFrames?: number;
    mediaTime?: number;
    captureTime?: number;
    expectedDisplayTime?: number;
    [k: string]: unknown;
};
/** One delivered frame, told to every subscriber: `taken` and `workMs` are the taker's (false and 0 without one). */
export type LoopFrame = {
    now: number;
    meta: VideoFrameMeta | null;
    armedAtMs: number;
    taken: boolean;
    workMs: number;
};
export type FrameTaker = {
    nextAtMs(): number;
    frame(now: number, meta: VideoFrameMeta | null): boolean;
    settle(startMs: number, afterMs: number): void;
};
/** The loop's self-check: the rule held when freeMs >= 0.8 x workMs. */
export type FrameLoopCheck = {
    armed: number;
    delivered: number;
    taken: number;
    keepAlive: number;
    workMs: number;
    busyMs: number;
    freeMs: number;
    presentedFrames: number | null;
};
type LoopVideo = {
    requestVideoFrameCallback?: (cb: (now: number, meta: VideoFrameMeta) => void) => number;
    cancelVideoFrameCallback?: (handle: number) => void;
};
/** The loop's clock and task hooks (tests inject a fake thread; the browser's by default). */
export type FrameLoopDeps = {
    now: () => number;
    setTimer: (fn: () => void, ms: number) => unknown;
    clearTimer: (h: unknown) => void;
    /** Queue `fn` as a task: the first task after the rendering update that ran the callback. */
    post: (fn: () => void) => void;
};
export declare class VideoFrameLoop {
    private readonly video;
    private subs;
    private taker;
    private handle;
    private pending;
    private timer;
    private inCallback;
    private settling;
    private armedAtMs;
    private lastDeliveredMs;
    private firstMs;
    private presented;
    private n;
    private onVisible;
    private readonly cb;
    private readonly deps;
    constructor(video: LoopVideo, deps?: Partial<FrameLoopDeps>);
    /** Whether this engine has the callback at all (else the loop is inert and the timer paths read the video). */
    get supported(): boolean;
    subscribe(fn: (f: LoopFrame) => void, opts?: {
        maxGapMs?: number;
    }): () => void;
    setTaker(t: FrameTaker | null): void;
    check(): FrameLoopCheck;
    /** The browser's own presented-frame count as of the last delivered frame (null before one). */
    presentedFrames(): number | null;
    /** The one arm rule: at = min(taker's nextAtMs, last delivered + smallest maxGapMs); at <= now arms now, else one timer to at. */
    private armAt;
    private request;
    private onFrame;
    private listen;
    /** No taker and no subscriber: cancel what is armed and stop listening. */
    private idleCheck;
}
/** The one loop of this video element (made on first use; `deps` only on that first call, for tests). */
export declare function frameLoopFor(video: object, deps?: Partial<FrameLoopDeps>): VideoFrameLoop;
export {};
//# sourceMappingURL=videoFrameLoop.d.ts.map