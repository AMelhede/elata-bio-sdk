/** The callback's metadata (VideoFrameCallbackMetadata); any field may be missing. `pulled` marks a frame the loop read itself. */
export type VideoFrameMeta = {
    presentedFrames?: number;
    mediaTime?: number;
    captureTime?: number;
    expectedDisplayTime?: number;
    pulled?: boolean;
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
    pollMs?: number;
};
/** SPEC-S10 T25: how this loop posts its pull: the engine's priority task where it has one, else a timer. */
export type LoopPullBy = "postTask" | "timer";
/** The loop's self-check (S5 T14): delivered minus taken is the frames offered and not used; pulled the frames the loop read itself. */
export type FrameLoopCheck = {
    pullBy: LoopPullBy;
    armed: number;
    delivered: number;
    taken: number;
    pulled: number;
    keepAlive: number;
    workMs: number;
    presentedFrames: number | null;
    firstTakenMs: number | null;
    /** S7 T19 (record-only): page ms at which the first 3 taken frames' work was done (the third is the first number's frame floor). */
    doneAtMs: number[];
    /** K76: pulled frames whose mediaTime did not rise or sat more than one camera interval off the elapsed time. */
    pullStampBad: number;
};
type LoopVideo = {
    requestVideoFrameCallback?: (cb: (now: number, meta: VideoFrameMeta) => void) => number;
    cancelVideoFrameCallback?: (handle: number) => void;
    getVideoPlaybackQuality?: () => {
        totalVideoFrames?: number;
    };
    currentTime?: number;
    readyState?: number;
};
/** The loop's clock and task hooks (tests inject a fake thread; the browser's by default). */
export type FrameLoopDeps = {
    now: () => number;
    setTimer: (fn: () => void, ms: number) => unknown;
    clearTimer: (h: unknown) => void;
    /** A user-blocking task after `ms` (scheduler.postTask); absent where the engine has none (the pull is a timer there). */
    postTask?: ((fn: () => void, ms: number) => unknown) | null;
};
export declare class VideoFrameLoop {
    private readonly video;
    private subs;
    private taker;
    private handle;
    private pending;
    private timer;
    private inFrame;
    private armedAtMs;
    private lastDeliveredMs;
    private presented;
    /** presentedFrames minus totalVideoFrames at the last callback (a pulled frame's presentedFrames is on the callback's counter). */
    private countOffset;
    private lastTotal;
    private lastMediaTime;
    private lastStampMs;
    private recent;
    private firstTakenMs;
    private doneAtMs;
    private n;
    private onVisible;
    /** No callback on this engine: frameAdvance.ts decides a new frame (it trusts every read where the count is missing). */
    private gate;
    private readonly cb;
    private readonly deps;
    constructor(video: LoopVideo, deps?: Partial<FrameLoopDeps>);
    /** The pull's path on this engine (T25). */
    get pullBy(): LoopPullBy;
    /** Whether this engine has the callback (else the loop runs the pull path only). */
    get supported(): boolean;
    subscribe(fn: (f: LoopFrame) => void, opts?: {
        maxGapMs?: number;
    }): () => void;
    setTaker(t: FrameTaker | null): void;
    check(): FrameLoopCheck;
    /** S6 F24: the governor's turn of the queue ran: pull the newest frame now, inside that task (the next governed piece is pulled from it). */
    wake(): void;
    /** The browser's own presented-frame count as of the last delivered frame (null before one). */
    presentedFrames(): number | null;
    /** Start (or restart) the loop when nothing is armed: a callback where the engine has one, else a pull now. */
    private kick;
    private clearTimer;
    private request;
    private total;
    private onCallback;
    /** One delivered frame: the taker, the subscribers, then the arm rule, all inside this task. */
    private deliver;
    /** The median interval of the last 5 presented frames (null before 2 frames). */
    private intervalMs;
    /** The arm rule at the end of a delivered frame's task (S5-SPEC 3.1 item 1). */
    private arm;
    private pullAt;
    /** The pull task: the video's current frame, delivered when it is new; else one callback (push once). */
    private pull;
    private listen;
    /** No taker and no subscriber: cancel what is armed and stop listening. */
    private idleCheck;
}
/** The one loop of this video element (made on first use; `deps` only on that first call, for tests). */
export declare function frameLoopFor(video: object, deps?: Partial<FrameLoopDeps>): VideoFrameLoop;
export {};
//# sourceMappingURL=videoFrameLoop.d.ts.map