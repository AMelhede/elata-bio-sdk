import { type ResolvedRppgFixSwitches, type RppgFixesOption } from "./fixSwitches.js";
import { Frame, FrameSource, type FrameSourceError } from "./frameSource.js";
import type { FaceLandmarkerLike } from "./mediapipeLoader.js";
import { type AsyncFaceFinder } from "./faceFinderWorker.js";
import { BackgroundDuty, type BackgroundFrameFeed, type BackgroundReadingMark } from "./backgroundFrames.js";
import { type RoiGeometryProfile } from "./roiProfile.js";
/**
 * Frame source backed by MediaPipe FaceLandmarker (tasks-vision). Each frame
 * carries the face ROI + forehead/cheek sub-ROIs (for rPPG) plus the raw
 * landmarks and blendshape coefficients (for affect / valence-arousal).
 *
 * Unlike the legacy FaceMesh (async send/onResults), FaceLandmarker.detectForVideo
 * is synchronous, so detection happens inline in the capture loop.
 */
/**
 * Widest frame the pipeline reads, in pixels. The pulse is the mean colour of a skin patch,
 * and camera noise in that mean falls with the square root of the pixel count, so past a few
 * thousand pixels per patch more resolution buys nothing: at 640 wide a cheek patch still
 * averages thousands of pixels, putting sensor noise far under a 0.5% pulse. Every later step
 * (skin mask, region means, fusion, the pulse check) costs time in proportion to pixels, so
 * reading a 1280x960 camera at full size cut the analysed frame rate to ~7 per second
 * (measured 2026-10-02, a laptop webcam and a 1280x960 test feed alike).
 */
export declare const MAX_ANALYSIS_WIDTH = 640;
/** Analysis frame size for a video size: same aspect, at most MAX_ANALYSIS_WIDTH wide. */
export declare function analysisSize(videoWidth: number, videoHeight: number): {
    width: number;
    height: number;
};
/**
 * Fix landmarkEveryOther: how many frames in a row reuse the last landmarks (the finder runs on every third frame), and
 * the oldest landmarks ever reused. Throttled 3x on a generated face (testbed bench/ka-cost.mjs, three runs each,
 * 2026-10-30): every third frame analysed a mean 8.5 frames a second against 7.1 for every other and showed a number
 * on 28 of 45 s in every run (6 to 20 for every other); every fourth was faster on average but collapsed in one run.
 * On received sessions a head moves a median 0.2% of the face's width in 133 ms (95th percentile under 5%; evidence
 * repo tools/headstep.mjs), inside the regions' own smoothing, so two reused frames keep the regions on the same skin.
 * 150 ms is two frames at 15 a second, the slowest the testers' laptops ran.
 */
export declare const LANDMARK_REUSE_FRAMES = 2;
export declare const LANDMARK_REUSE_MAX_MS = 150;
/**
 * A still face is reused for longer: once two finder runs in a row put the face within LANDMARK_STILL_SHIFT of its width
 * when projected over LANDMARK_STILL_REUSE_MAX_MS, up to LANDMARK_STILL_REUSE_FRAMES frames reuse it, none older than
 * that. The finder is about 71% of the page's CPU at every third frame (Chromium profile, 4x slowed, 2026-10-31), so
 * this hands frames back where most reading time is spent. A moving face keeps the limits above. Measured 2026-10-31:
 * on received sessions a face moves a median 0.5% of its width in 300 ms (90th percentile 3 to 6%, when people move, the
 * case this excludes); a moving face with a planted 72 bpm pulse, CPU slowed 2x: 8.4 frames analysed a second against 13.1
 * and 14.9 with the finder on every sixth frame, the same seconds with a rate (40/41 against 39/41) and error (0.4 against
 * 0.5 bpm); the generated no-pulse face made up no number in 4 runs each, with the blink gate on or off.
 */
export declare const LANDMARK_STILL_REUSE_FRAMES = 5;
export declare const LANDMARK_STILL_REUSE_MAX_MS = 300;
export declare const LANDMARK_STILL_SHIFT = 0.02;
/**
 * Session option analysisRateFloor (off unless set): the pulse keeps its samples on any CPU. The pulse sample is the
 * mean colour of skin regions, read from the face box the finder last placed; the finder only says where the face is.
 * Where the finder takes longer than a camera frame, every run costs frames the camera delivered, and the fixed ages
 * above (150 and 300 ms) then end the reuse before it starts: the slowed bench analysed 4 to 9 of 15 frames a second,
 * each one a finder frame 200 to 330 ms apart (evsave TRIED 2026-11-12, L1). With the option, a finder run that the
 * schedule above asks for is put off, and the frame reads its regions from the held face, while ALL of these hold:
 *   1. the device is starved: with the finder frame as long as this device's last five took (their median, measured)
 *      and the camera's measured frame interval, the schedule above gives fewer than `fps` analysed frames a second
 *      (unheldRate: a prediction from two measurements, no window to fill, so it holds from the first second);
 *   2. a finder frame takes longer than the camera's frame interval (it costs frames; a slow camera on a fast CPU is
 *      left alone, holding would buy it nothing);
 *   3. the face is predicted to have moved under LANDMARK_STILL_SHIFT of its width since it was found, from its speed
 *      between the last two finds (the still-face rule above is this at 300 ms);
 *   4. it was found at most FACE_HOLD_MAX_MS ago (a head that starts to move is seen within that time, and the finder's
 *      own rhythm, one run per hold, stays under the pulse band);
 *   5. the check's blink gate is open (as for the still-face reuse: until then the finder keeps sampling the eyes).
 * A hold runs to limits 3 and 4, because a still face found again sooner tells the pulse nothing: the analysed rate
 * then follows the camera, less the one finder run every FACE_HOLD_MAX_MS. Nothing is latched and nothing is
 * remembered: a device over the floor never holds, and one that speeds up stops holding once three of its last five
 * finder frames say so.
 * `fps` comes from the band: a 180 bpm pulse is 3 Hz and the check trusts a line up to a third of the frame rate (rule
 * fpsCeiling's share), so 9 frames a second.
 *
 * A find that follows held frames moves the regions only when the face moved: when the new points lie within
 * `keepShift` of the face's width of the held ones on average, the held ones stay in use, so a still face is read from
 * the same pixels for as long as it stays, and the regions never re-snap at the finder's own rhythm (about once a
 * second on a slow device, inside the pulse band; testbed DECISIONS face-worker 2026-10-31).
 */
export declare const ANALYSIS_RATE_FLOOR_FPS = 9;
/**
 * The longest a found face is held, ms. From the band: one finder frame per hold is a rhythm in the samples, and it must
 * sit under the lowest rate the check reads (0.7 Hz, a period of 1429 ms), so the hold is the next half second above.
 * On the head tracks of 82 received files (evsave tools/headhold.mjs, a 267 ms finder frame on a 15 fps camera) the
 * frames held this way are more than 5% of the face's width from the held points in 5.3% (phones) and 5.8% (laptops)
 * of cases, against 7.4% and 6.8% for the plain 150 ms reuse every device runs today; 1000 ms gives 4.1% and 4.2% with
 * a rhythm inside the band, 2000 ms 6.1% and 6.3%.
 */
export declare const FACE_HOLD_MAX_MS = 1500;
export declare const FACE_HOLD_KEEP_SHIFT = 0.02;
/** Finder frames whose median time stands for this device's (one slow run, a collector's pause, does not start a hold). */
export declare const FINDER_COST_RUNS = 5;
/**
 * Frames a second that reach pulse analysis under the still-face schedule (a find, then up to
 * LANDMARK_STILL_REUSE_FRAMES frames no older than LANDMARK_STILL_REUSE_MAX_MS) when a finder frame takes
 * `finderFrameMs` and the camera delivers a frame every `frameMs`: the first frame after the finder returns is frame
 * k0, the frames up to the age limit reuse it, the next one is the next find. `reuse` false is the finder on every
 * frame (fix landmarkEveryOther off).
 */
export declare function unheldRate(finderFrameMs: number, frameMs: number, reuse?: boolean): number;
/** What the option did this session, in the field names of a saved file's device.rate_floor. */
export type RateFloorRecord = {
    /** The floor, frames a second. */
    fps: number;
    /** The mean shift under which a find after held frames keeps the held points (share of face width; 0 = never). */
    keep_shift: number;
    /** The oldest find a frame may be read from, ms. */
    hold_ms: number;
    /** Frames that read their regions from the held face where the schedule asked for the finder. */
    held_frames: number;
    /** Finder runs on this thread, and how many of them kept the held points. */
    finder_runs: number;
    kept_finds: number;
    /** Median time of a frame the finder ran on, ms (null before the first). */
    finder_ms_median: number | null;
    /** The camera's frame interval as last measured, ms (null before it was). */
    camera_frame_ms: number | null;
    /** The analysed rate the schedule would give without holding, from those two (null before both are known). */
    unheld_fps: number | null;
    /** The oldest face a frame was read from, ms. */
    max_age_ms: number;
};
/** Mean distance between two finds' points, as a share of the newer face's width. */
export declare function landmarkShift(a: readonly {
    x: number;
    y: number;
}[], b: readonly {
    x: number;
    y: number;
}[]): number;
export declare class MediaPipeFaceFrameSource implements FrameSource {
    private video;
    private faceLandmarker;
    private fps;
    private roiGeometryProfile;
    onFrame: ((frame: Frame) => void) | null;
    onError: ((error: FrameSourceError) => void) | null;
    private running;
    private canvas;
    private ctx;
    private vfcHandle;
    private smoothedFaceRoi;
    private lastError;
    /**
     * Session option faceFinderWorker: the face finder in a Web Worker (faceFinderWorker.ts), or null for the finder on
     * this thread. With it, every frame's regions are read here from the newest landmarks the worker returned.
     */
    asyncFinder: AsyncFaceFinder | null;
    /** A frame is on its way to the worker (the bitmap is being made), so no second one is sent. */
    private finderSending;
    /** Blendshapes from a worker result not yet attached to a frame (each result's go out once). */
    private pendingBlendshapes;
    /** Fix landmarkEveryOther: the last landmarks the face finder found and when, and how many frames in a row have reused them since. */
    private lastFound;
    private reuseRun;
    /** The two finder runs in a row put the face still (LANDMARK_STILL_SHIFT), so its landmarks may be reused for longer. */
    private faceStill;
    /**
     * Whether the check's blink gate is satisfied (PulseCheck.blinkGateOpen, wired by DemoRunner): the longer reuse
     * waits for it, so the finder samples the eyes at least every LANDMARK_REUSE_MAX_MS until the gate has its blink (a
     * blink lasts about 100 to 400 ms; sampling every 200 ms held the gate for 11 and 15 s in 2 of 4 runs, and a private
     * blink detector in this source disagreed with the check's and held it for 27 s, 2026-10-31). A photo never blinks,
     * so it never gets the longer reuse. Without a check, never.
     */
    blinkGateOpen: () => boolean;
    /**
     * Session option analysisRateFloor (see ANALYSIS_RATE_FLOOR_FPS): null for off. Acts on the finder on this thread and
     * on visible frames only; the worker finder and the hidden-page feed keep their own schedules.
     */
    rateFloor: {
        fps: number;
        keepShift: number;
        holdMs: number;
    } | null;
    /** The clock a finder run is timed on (a test hands its own). */
    clock: () => number;
    /** How long the last FINDER_COST_RUNS frames the finder ran on took on this thread, draw to handed on, ms. */
    private finderCosts;
    /** The camera's frame interval as frameIntervalMs last gave it, for the record. */
    private lastFrameMs;
    /** The callbacks of about the last second with the camera's own frame count, for its frame interval. */
    private presented;
    /** The newest find's centre, width and time, and the face's speed between the last two finds (share of width per ms). */
    private lastSpan;
    private facePerMs;
    /** A frame since the last finder run read a held face. */
    private heldSinceFind;
    private floorStats;
    /**
     * Session option backgroundFrames (backgroundFrames.ts): while the page is hidden, frames come from the camera track
     * read in a worker instead of the video element, which gets no frame callbacks hidden. Set before start().
     */
    backgroundFrames: boolean;
    /**
     * Session option backgroundWorkerRead (on with backgroundFrames unless false): hidden frames drawn at the analysis size
     * and read in the feed's worker, checked byte for byte against this source's own read first (backgroundFrames.ts).
     */
    backgroundWorkerRead: boolean;
    /** A test or app may hand its own feed; otherwise start() makes the worker feed from the video's track. */
    backgroundFeed: BackgroundFrameFeed | null;
    private onVisibility;
    /** Frames analysed from the background feed (diagnostics). */
    backgroundFramesRead: number;
    /**
     * Session option backgroundEveryMs (BackgroundDuty in backgroundFrames.ts): while hidden, frames are analysed in
     * bursts and dropped in the worker between them. Set before start(), with `backgroundReadingMark` (the session's).
     */
    backgroundDuty: BackgroundDuty | null;
    backgroundReadingMark: () => BackgroundReadingMark;
    private dutyTimer;
    /**
     * The two paths' clocks are not assumed to agree (the track's frame timestamps against the video's mediaTime), so at
     * each switch the new path's clock is moved to continue the old one by the wall time that passed.
     */
    private clockPath;
    private clockOffset;
    private lastTs;
    private lastTsWall;
    constructor(video: HTMLVideoElement, faceLandmarker: FaceLandmarkerLike, fps?: number, roiGeometryProfile?: RoiGeometryProfile, fixes?: RppgFixesOption);
    start(): Promise<void>;
    private hidden;
    private backgroundActive;
    private startBackground;
    /** Visible: the video path, no schedule. Hidden: the feed, all the time or (backgroundDuty) a burst from now. */
    private backgroundVisibility;
    /** After each frame in a burst: end the burst once its reading stood long enough, or at its longest. */
    private dutyStep;
    /** The schedule's timer came: a burst at its longest ends, a rest that is over starts the next burst. */
    private dutyWake;
    /** Set the one timer for the schedule's next moment: the worker's (keeps its time hidden), else the page's. */
    private dutyArm;
    /** The frame's time on the source's one clock: the path's own clock, continued across a switch of path. */
    private frameClock;
    stop(): Promise<void>;
    getLastError(): FrameSourceError | null;
    /** Switches this source honours (analysisWidth). */
    readonly fixes: ResolvedRppgFixSwitches;
    /** Canvas size for a video size: capped at MAX_ANALYSIS_WIDTH with analysisWidth on, else full size as published. */
    private frameSize;
    private detectAndEmit;
    /**
     * analysisRateFloor: whether this frame, for which the schedule asks for the finder, reads the held face instead
     * (the five conditions at ANALYSIS_RATE_FLOOR_FPS).
     */
    private holdFace;
    /** The median time of the last FINDER_COST_RUNS frames the finder ran on, ms; null until that many were timed. */
    private finderFrameMs;
    /** The video frame callback's count of frames the camera has delivered (read or not), kept for about a second. */
    private notePresented;
    /**
     * The camera's frame interval, ms: from the frames the video presented over about the last second, else (the timer
     * path, or the first callback) from the rate the source was started at.
     */
    private frameIntervalMs;
    /** analysisRateFloor: what it did this session (device.rate_floor of a saved file), or null without the option. */
    rateFloorRecord(): RateFloorRecord | null;
    private landmarksToROI;
    private smoothRoi;
    private reportError;
}
//# sourceMappingURL=mediaPipeFaceFrameSource.d.ts.map