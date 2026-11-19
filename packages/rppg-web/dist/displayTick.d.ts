/**
 * The display's tick (SPEC-UNIVERSAL G1 and G2): one timer started when the camera opens, before any model loads, that asks
 * the display what the screen shows. Its clock is performance.now. Whether the camera is alive comes from the browser's own
 * frame counter, never from how fast the analysis keeps up, so the 30 s and 60 s deadlines count the person's time in front
 * of a delivering camera on any device, however slow.
 */
import type { CameraState, FaceState, PulseDisplay, PulseDisplayView } from "./pulseDisplay.js";
/** The tick's period: four views a second, so a deadline is met within a quarter second of its moment. */
export declare const DISPLAY_TICK_MS = 250;
/** A live camera whose frame counter has not moved for this long is stalled. */
export declare const CAMERA_STALL_MS = 2000;
/**
 * S2 F19: a state() call this long after the previous one (2 tick periods: the governor's GOV_VIEW_LATE_TICKS x 250 ms) finds
 * the page thread was away: only this much of the gap counts toward a stall, the rest is unknown (the camera may have delivered
 * frames nobody could count). Long-term mechanism: the page never blames the camera for its own absence (built in the meter).
 */
export declare const METER_LATE_MS = 500;
/** What the meter reads from a video element: any of these may be missing on an old engine. */
export type MeterVideo = {
    currentTime?: number;
    getVideoPlaybackQuality?: () => {
        totalVideoFrames?: number;
    };
    requestVideoFrameCallback?: (cb: (now: number, meta: {
        presentedFrames?: number;
    }) => void) => number;
    cancelVideoFrameCallback?: (handle: number) => void;
};
/** The camera track: readyState "ended" and muted are the browser's own word that no frames come. */
export type MeterTrack = {
    readyState?: string;
    muted?: boolean;
};
/**
 * The browser's frame counter, whichever exists first: presentedFrames from requestVideoFrameCallback, else
 * getVideoPlaybackQuality().totalVideoFrames, else currentTime. state() is "alive" while it advanced within CAMERA_STALL_MS,
 * "stalled" when it did not, "off" with the track ended or muted or the page hidden. restarting(true) marks a camera restart
 * the page itself makes: alive until restarting(false). pictureStalled (frameHealth.ts) turns a counter that moves over a
 * picture that does not change, or reads that fail, into "stalled" too.
 */
/** F2: a vouched step needs the frame counter to move at least one frame per this long of the step. */
export declare const VOUCH_FRAME_EVERY_MS = 2000;
export declare class CameraAliveMeter {
    private readonly hidden;
    private readonly pictureStalled;
    private presented;
    private unsub;
    private lastCount;
    private lastQuality;
    private movedAtMs;
    private restart;
    private lastCallMs;
    /** F2: page events (visibilitychange, freeze, pagehide) seen, and the samples state() took. */
    private events;
    private samples;
    private unlisten;
    private video;
    private track;
    constructor(video: MeterVideo | null, track?: () => MeterTrack | null, hidden?: () => boolean, pictureStalled?: () => boolean);
    /** F3: a camera restart the page made points the meter at the new video and track (one meter per page load). */
    retarget(video: MeterVideo | null, track?: () => MeterTrack | null): void;
    /**
     * S4-SPEC L3: the meter owns no frame callback. It subscribes to the video's one frame loop with a keep-alive (a frame at least
     * every CAMERA_STALL_MS / 2, however far the governor's next frame is) and reads the loop's presentedFrames.
     */
    private watch;
    /**
     * F2: whether the camera vouches for the step from `fromMs` to `toMs` (two state() calls): the page visible at both ends with
     * no visibilitychange, freeze or pagehide between, the track live and unmuted, the picture not stalled, and the frame counter
     * (presentedFrames or totalVideoFrames, either) moved at least one frame per VOUCH_FRAME_EVERY_MS of the step; with only
     * currentTime, it moved at least half the step. Uses only the browser's own counters, a timer and the visibility state.
     */
    vouch(fromMs: number, toMs: number): boolean;
    private sample;
    /** The frame count the browser reports now, or null when the engine gives none. */
    private count;
    private quality;
    restarting(on: boolean): void;
    state(nowMs: number): CameraState;
    private stopFrames;
    stop(): void;
}
/** F4 (G6 of SPEC-UNIVERSAL): a tick period over this is a broken "unread" bar (the screen not asked for that long). */
export declare const DEADLINE_UNREAD_MS = 2000;
/** F4: a bar broken at run time: "unread" (the tick's own period, ms) or "owed" (a forced number due and not set, ms owed so far). */
export type DeadlineMiss = {
    atMs: number;
    bar: "unread" | "owed";
    ms: number;
};
/** F4: the tick's own period: the last, the longest and how many periods were measured. */
/** S5 T14: `longs` holds [start, ms] of every period over TICK_LONG_MS (at most 200), so a reader takes the longest after any moment. */
export type TickTimer = {
    lastMs: number | null;
    maxMs: number | null;
    n: number;
    longs: [number, number][];
};
export declare const TICK_LONG_MS = 500;
export type DisplayTickOptions = {
    /** F4: called whenever a bar is broken at run time (deadline_miss rows). */
    onMiss?: (row: DeadlineMiss) => void;
    display: PulseDisplay;
    /** The camera now (a CameraAliveMeter's state, or the page's own). */
    camera: (nowMs: number) => CameraState;
    /** The face now: "unknown" until a finder answers. */
    face: () => FaceState;
    /** F2: whether the camera vouches for the step between two ticks (CameraAliveMeter.vouch); left out, no step is vouched. */
    vouch?: (fromMs: number, toMs: number) => boolean;
    /** Called before each view, for the page to push the session's reading on the same clock (optional). */
    beforeView?: (nowMs: number) => void;
    onView: (view: PulseDisplayView, nowMs: number) => void;
    now?: () => number;
    intervalMs?: number;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (handle: unknown) => void;
};
/**
 * Starts the tick: one view at once (the early first tick, so the clock starts when the camera opens), then every intervalMs,
 * plus one extra view at the moment the forced rules fall due when that comes before the next interval (PulseDisplay.dueInMs),
 * so a forced number never waits for the timer's phase. stop() ends both.
 */
export declare function startDisplayTick(o: DisplayTickOptions): {
    stop: () => void;
    tickNow: () => void;
    timerMs: () => TickTimer;
    lastViewMs: () => number | null;
};
//# sourceMappingURL=displayTick.d.ts.map