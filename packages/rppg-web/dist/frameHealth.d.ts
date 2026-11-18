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
 * The picture check: a picture with exactly zero change over PICTURE_FROZEN_MS and PICTURE_FROZEN_FRAMES frames or more is a
 * frozen camera (a driver that repeats one frame) only when the browser's own frame counter (presentedFrames, else
 * totalVideoFrames, else currentTime; a track frame's timestamp) has not advanced over the same PICTURE_FROZEN_MS either. A
 * bit-identical picture whose counter advances is a camera that delivers (a virtual camera showing a still, a photo held up)
 * and stays alive, so a face in it shows a number (a photo with a face shows a number). A counter the engine does not give
 * counts as not advancing. Reads that throw READ_FAILS_STALLED times in a row are a stopped camera as well. Either is
 * "stalled": the frames are not passed on, so the session's existing "no frames" path states it.
 */
export declare const FRAME_CLOCK_CHECK_MS = 5000;
export declare const FRAME_CLOCK_RATIO_MIN = 0.8;
export declare const FRAME_CLOCK_RATIO_MAX = 1.25;
export declare const FRAME_TIME_REPEATS = 3;
export declare const PICTURE_FROZEN_MS = 3000;
export declare const PICTURE_FROZEN_FRAMES = 3;
export declare const READ_FAILS_STALLED = 5;
/** Pixels compared per frame for the picture check (evenly spread, green channel): a cost that does not grow with the camera. */
export declare const PICTURE_SAMPLE_PIXELS = 4096;
export type FrameHealthCheck = {
    clock: "frame" | "own";
    /** The frame clock's rate against the callback's over the last full check window, or null before one. */
    clockRatio: number | null;
    clockSwitchedAtMs: number | null;
    pictureFrozen: boolean;
    readFails: number;
    stalled: boolean;
};
export declare class FrameHealth {
    private own;
    private switchedAtMs;
    private ratio;
    private refRaw;
    private refNow;
    private lastRaw;
    private repeats;
    private lastOut;
    private lastNow;
    private offset;
    private prevSample;
    private sameSinceMs;
    private sameFrames;
    private frozen;
    private fails;
    private lastCounter;
    private counterMovedMs;
    /** The time to give a frame: `raw` (the frame clock) until the check fails, then `nowMs` (the callback's) moved to continue it. */
    time(raw: number, nowMs: number): number;
    /**
     * One frame's pixels (RGBA) and the browser's frame counter for it (null when the engine gives none); true while the
     * picture is frozen (the frame is not to be passed on).
     */
    picture(nowMs: number, data: ArrayLike<number>, counter?: number | null): boolean;
    private lastPictureMs;
    /** A pixel read (draw or readback) threw. */
    readFailed(): void;
    stalled(): boolean;
    check(): FrameHealthCheck;
}
//# sourceMappingURL=frameHealth.d.ts.map