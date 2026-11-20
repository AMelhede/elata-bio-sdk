/**
 * The face finder ladder (SPEC-UNIVERSAL G3): a face finder whose last rung needs nothing, so a number never waits on a model
 * that is slow to load, cannot load (a blocked or slow network, no WebGL), throws or hangs.
 *
 * Rungs in order (the app hands them; the library's default is rung A, MediaPipe), then rung Z, the assumed box: the last box
 * any rung found this session, else a box in the centre of the picture ASSUMED_BOX_W of its width by ASSUMED_BOX_H of its
 * height, given as its four corners (whose percentile box is the box itself, so every region is placed on it as on a found
 * box). Every frame gets an answer: the highest ready rung's, else rung Z's.
 *
 * Watchdog. A rung is passed over while it is not ready LADDER_READY_MS after the first frame (a lazy rung below it then
 * starts loading; the rung still takes over the frame after it gets ready), and dropped for good when its load fails, it
 * throws LADDER_THROWS frames in a row (the frame that throws is answered by the next rung, so no frame goes without a box), or
 * an asynchronous rung gives no answer for LADDER_SILENT_MS. An asynchronous rung (one with latestAnswer) answers with its
 * newest finished result while that is at most max(LADDER_KEEP_MIN_MS, LADDER_KEEP_FACTOR times its median answer time) old,
 * capped at LADDER_KEEP_MAX_MS; past that and before it is dropped, rung Z answers.
 *
 * On rung Z the face is not known (faceKnown() false): a number comes, and "No face" is never said, since only a finder that
 * ran may say a face is gone (READING_ASSUME_FACE; false makes rung Z answer no face).
 *
 * S1c-SPEC F6, a finder that is alive but blind: "no face" from one finder cannot be told from a broken finder without a picture
 * whose answer is known. Long-term mechanism: every "no face" is checked against a known answer before it is believed (built
 * for synchronous rungs). The browser's word first: a rung whose finder reports its WebGL context lost (contextLost(), from
 * webglcontextlost or isContextLost()) is dropped at its next answer. Then the rung's own picture: the ladder keeps a copy
 * (LADDER_COPY_W wide at most, refreshed at most every LADDER_COPY_EVERY_MS) of the last frame in which the current rung found
 * a face; at the second no-face answer in a row the rung is asked once on that copy. No face there: the rung is blind and
 * dropped ("failed its own picture"), and the next rung answers the frame. A face there: the person left, the "no face"
 * stands, asked again every LADDER_RECHECK_MS while it lasts. A rung that never found a face and answers none for
 * LADDER_SECOND_OPINION ms gets one second opinion from the next rung (loaded once): a face there drops it. Open: a blind
 * asynchronous rung (latestAnswer) is not checked on its copy, only by its silence watchdog.
 *
 * S1d-SPEC F11, an unverified "no face" is unknown, never gone. Long-term mechanism: every "no face" is checked against a known
 * answer before it is believed (built for a rung that has found a face, its kept copy, and now for one that never has, by a
 * second finder; not built for a single finder that never found a face). A rung that never found a face this page load has no
 * picture with a known answer, so while a next rung can still be asked its "none" is unverified: the frame gets the assumed
 * box and faceKnown() is false ("Measuring", the deadline clock runs). After LADDER_SECOND_OPINION of it the next rung is loaded
 * once and asked: a face drops the first rung; LADDER_GONE_ANSWERS no-face answers spanning LADDER_GONE_SPAN_MS (or its load
 * failing) verify "gone", and faceGoneFromMs() gives the time of the first unverified none, so the display can set its clock
 * back to that moment. With no next rung (a single-rung ladder) the none stands at once, as before. Uses only the order of
 * answers: holds for every finder on every device.
 */
import { type FaceLandmarkerLike, type FaceLandmarkerPoint, type FaceLandmarkerResult, type LoadFaceLandmarkerOptions } from "./mediapipeLoader.js";
export declare const LADDER_READY_MS = 8000;
export declare const LADDER_THROWS = 5;
export declare const LADDER_SILENT_MS = 3000;
export declare const LADDER_KEEP_MIN_MS = 300;
export declare const LADDER_KEEP_FACTOR = 3;
export declare const LADDER_KEEP_MAX_MS = 2000;
export declare const ASSUMED_BOX_W = 0.4;
export declare const ASSUMED_BOX_H = 0.5;
/** SPEC-UNIVERSAL section 6 item 1a: with no finder answer, a number from the assumed box at level low, faceKnown false. */
export declare const READING_ASSUME_FACE = true;
/** F6: the kept copy of the last frame with a found face: at most this wide, refreshed at most this often. */
export declare const LADDER_COPY_W = 256;
export declare const LADDER_COPY_EVERY_MS = 2000;
/** F6: while "no face" lasts, the rung is asked on its kept copy again this often. */
export declare const LADDER_RECHECK_MS = 10000;
/** F6: a rung that never found a face and answers none this long gets one second opinion from the next rung. */
export declare const LADDER_SECOND_OPINION = 5000;
/** F11: the second finder's no-face answers, and their span, that verify "gone" (as demoRunner FACE_GONE_ANSWERS, FACE_GONE_RESET_MS). */
export declare const LADDER_GONE_ANSWERS = 2;
export declare const LADDER_GONE_SPAN_MS = 1000;
/** An asynchronous rung's newest finished answer: when it was asked, how long it took, the landmarks found (null: no face). */
/** S8 F29: `blendshapes`, the worker's blink and expression scores for that picture (faceFinderWorker.ts), handed on with its landmarks. */
export type FinderAnswer = {
    atMs: number;
    tookMs: number;
    landmarks: FaceLandmarkerPoint[] | null;
    blendshapes?: {
        categoryName: string;
        score: number;
    }[];
};
/** A rung's finder: the library's face finder surface, plus latestAnswer for one that answers later than it is asked. */
export type LadderFinder = FaceLandmarkerLike & {
    latestAnswer?: () => FinderAnswer | null;
    /** F6: true once the finder's WebGL context is lost (webglcontextlost, or isContextLost()). */
    contextLost?: () => boolean;
    /** S3-2 K62: an asynchronous finder calls this with each picture as it is sent, and its send time (the answer's atMs). */
    onSend?: ((image: HTMLVideoElement | HTMLCanvasElement, atMs: number) => void) | null;
};
/** F6: makes the kept copy of a frame (default: a canvas LADDER_COPY_W wide at most); null when the frame cannot be copied. */
export type FrameCopier = (image: HTMLVideoElement | HTMLCanvasElement, reuse: HTMLCanvasElement | null) => HTMLCanvasElement | null;
export type LadderRung = {
    name: string;
    load: () => Promise<LadderFinder | null> | LadderFinder | null;
    /** Loaded only once every rung above it is dropped or not ready LADDER_READY_MS after the first frame. */
    lazy?: boolean;
    /**
     * S2 F15b: the same finder loaded and run off the page thread (a worker: an asynchronous finder with latestAnswer), used on a
     * slow thread. A rung without one is not loaded on a slow thread (dropped "page-thread load on a slow thread").
     */
    offThread?: () => Promise<LadderFinder | null> | LadderFinder | null;
};
export type LadderChange = {
    atMs: number;
    from: string;
    to: string;
    why: string;
};
export type LadderSelfCheck = {
    rung: string;
    faceKnown: boolean;
    changes: LadderChange[];
    /** Per rung: ms from the first frame to ready (negative: ready before it), or null; and why it was dropped. */
    rungs: {
        name: string;
        status: RungStatus;
        readyMs: number | null;
        dropped: string | null;
        medianAnswerMs: number | null;
    }[];
    /** F11: ms from the first frame to the first unverified "no face" in progress (null: none), and to the start of a verified one. */
    unverifiedMs?: number | null;
    goneFromMs?: number | null;
    /** F13: loads one at a time (a slow thread). */
    slowThread?: boolean;
    /** S2 F18: loads held until the thread is measured (holdLoads), and whether they are still held. */
    held?: boolean;
};
type RungStatus = "idle" | "loading" | "ready" | "dropped";
/** A box (normalised, x0 < x1, y0 < y1) as the four corners the library places regions on. */
export declare function boxCorners(x0: number, y0: number, x1: number, y1: number): FaceLandmarkerPoint[];
export declare class FinderLadder implements FaceLandmarkerLike {
    private rungs;
    private firstFrameMs;
    private lastBox;
    private current;
    private known;
    private changes;
    private closed;
    private readonly now;
    private readonly assumeFace;
    /** F5: when the answer behind the newest frame was asked (an asynchronous rung's answer can stand for several frames); null on rung Z. */
    private answerAt;
    /** F6: the kept copy, its time and the rung that found the face in it; the second opinion's state. */
    private copy;
    private copyAtMs;
    private copyBy;
    private readonly copier;
    private secondOpinion;
    /** F11: the first unverified none of the run in progress; the start of the verified one; the second finder's no-face run. */
    private unverifiedFrom;
    private goneFrom;
    private soNone;
    /**
     * S1d F13: on a slow thread (one measured fact per page load, set by the session: F15) loads run one at a time: a lazy rung
     * asked because the rung above is not ready, or for a second opinion, does not start while another load runs (a rung's,
     * or one outside the ladder: `otherLoading`, the engine's) unless a number is on screen (`numberOnScreen`). Off: as before.
     * Long-term mechanism: one load at a time where two would starve the number (built for the ladder's lazy rungs; the order
     * engine, then the first rung, needs the first rung's deferred load, F15, not built).
     */
    slowThread: boolean;
    otherLoading: (() => boolean) | null;
    numberOnScreen: (() => boolean) | null;
    /** S2 F20: each rung's load is reported as the one-off span `load:<rung>` (start to ready or drop), on the ladder's clock. */
    onSpan: ((name: string, startMs: number, endMs: number) => void) | null;
    /**
     * S2 F18: with holdLoads no rung loads until startLoads(slow) (the session calls it once the governor has measured the page
     * thread on its first frames, W_z5); until then rung Z answers. Long-term mechanism: every one-off load runs where the
     * operating system can interrupt it (not built: the page-thread finder stays on a thread measured fast, named debt expiring
     * 2026-12-10 with the slowSwitch fold-in). Off: loads start in the constructor, as before.
     */
    private held;
    /** S2 F15b: set by startLoads(true): the rungs run off the page thread, so no other worker finder is started beside them. */
    offThreadMode: boolean;
    constructor(rungs: LadderRung[], opts?: {
        now?: () => number;
        assumeFace?: boolean;
        copyFrame?: FrameCopier;
        holdLoads?: boolean;
    });
    /**
     * S2 F18/F15b: the page thread is measured (once per page load: a later call does nothing). Slow: every rung loads with its
     * off-thread loader, and a rung that has none is never loaded on this thread (dropped); with no rung left, rung Z answers for
     * the session (faceKnown false, never "No face"). Fast: as before.
     */
    startLoads(slow: boolean): void;
    /** Whether loads wait for startLoads. */
    loadsHeld(): boolean;
    /** Whether any rung is ready (the session starts a deferred engine on a slow thread once a finder is ready). */
    anyReady(): boolean;
    /** Whether a rung can still be ready (not every rung dropped). */
    anyAlive(): boolean;
    private load;
    private drop;
    /** F13: whether a lazy rung may start its load now (always, unless the thread is slow and another load runs with no number on screen). */
    private mayLoad;
    /** Lazy rungs start once every rung above them is dropped or overdue. */
    private wakeLazy;
    private keepMs;
    private found;
    /** One rung asked for this frame: its result, or undefined when it has no answer to give (the next rung answers). */
    /**
     * S3-2 K62: a picture an asynchronous rung was just sent: copied (LADDER_COPY_W wide) when the kept copy is due, so a face
     * its answer finds is kept on the picture it was found in. The copy check's own send is not copied.
     */
    private sentCopy;
    private ask;
    private lost;
    /** F6: a found face on rung r: the run of no-face answers ends, and the kept copy is refreshed when due. */
    private foundOn;
    /**
     * F6: a no-face answer from rung r. "dropped": r is blind (its kept copy shows no face, or its context is lost) and the next
     * rung answers the frame; "stands": the answer is believed; a result: the second opinion found a face (r is dropped).
     */
    private noFaceOn;
    /**
     * S2 F15b rule 6: an open copy check on an asynchronous rung: "unverified" while its answer is awaited (no frame is sent to it
     * meanwhile), "dropped" when the copy shows no face or no answer came for LADDER_SILENT_MS, "stands" when the copy shows the
     * face (the person left: the none is believed), null with no check open.
     */
    private copyCheck;
    /** F11: the second finder agreed (or could not load): "gone" is verified from the first unverified none; both rungs proven for none. */
    private verifiedGone;
    detectForVideo(image: HTMLVideoElement | HTMLCanvasElement, timestampMs: number): FaceLandmarkerResult;
    private whyOf;
    /** F4: the box rung Z would answer now (the last found face's region box, else the assumed box), for a frame with no finder call. */
    keptBox(): FaceLandmarkerPoint[];
    /** The rung that answered the newest frame ("Z": the assumed box). */
    rung(): string;
    /** F5: when the answer behind the newest frame was asked (on this ladder's clock), null on rung Z: a new value is a new answer. */
    answerAtMs(): number | null;
    /**
     * F11: the ladder-clock time of the first unverified "no face" of a "gone" a second finder has since verified (null: none). A
     * display sets its deadline clock back to this moment (PulseDisplay.noteFaceGoneFrom): the span was a wall, not a face.
     */
    faceGoneFromMs(): number | null;
    /** Whether a finder that ran answered the newest frame (false on rung Z, on an unverified none, and before the first frame). */
    faceKnown(): boolean;
    selfCheck(): LadderSelfCheck;
    close(): void;
}
/** F6: the default kept copy: the frame drawn into a canvas LADDER_COPY_W wide at most (null with no document or no 2D context). */
export declare function copyFrame(image: HTMLVideoElement | HTMLCanvasElement, reuse: HTMLCanvasElement | null): HTMLCanvasElement | null;
/**
 * F6: the canvas MediaPipe would make for itself (its own rule: an OffscreenCanvas where it exists, except Safari before 17,
 * else a canvas element), made here so the ladder hears webglcontextlost on it. Null where neither exists.
 */
export declare function finderCanvas(): {
    canvas: HTMLCanvasElement | OffscreenCanvas;
    lost: () => boolean;
} | null;
/** Rung A, the library's own finder: a face model preloadRppg started, else MediaPipe FaceLandmarker from its CDN (F6: on a canvas whose lost context the ladder hears). */
export declare function mediaPipeRung(options?: LoadFaceLandmarkerOptions): LadderRung;
/** S2 F15b: what asyncLadderFinder needs of a worker finder (faceFinderWorker.ts AsyncFaceFinder). */
export type AsyncFinderLike = {
    readonly busy: boolean;
    request(image: ImageBitmap | HTMLCanvasElement, atMs: number): void;
    take(): {
        atMs: number;
        landmarks: FaceLandmarkerPoint[] | null;
        blendshapes?: {
            categoryName: string;
            score: number;
        }[];
    }[];
    close(): void;
    readonly error: string | null;
};
/**
 * S2 F15b: a worker finder as a ladder rung that answers asynchronously (latestAnswer). Each ask hands the newest picture over
 * (one in flight, the newest waiting one wins); an answer carries the ladder-clock time its picture was sent and how long it
 * took. The page thread pays one bitmap a send. A worker error is thrown at the next ask (the ladder drops a rung that throws).
 */
export declare function asyncLadderFinder(f: AsyncFinderLike, opts?: {
    now?: () => number;
    bitmap?: (image: HTMLVideoElement | HTMLCanvasElement) => Promise<ImageBitmap | HTMLCanvasElement>;
}): LadderFinder;
export {};
//# sourceMappingURL=finderLadder.d.ts.map