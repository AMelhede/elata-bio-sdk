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
/** An asynchronous rung's newest finished answer: when it was asked, how long it took, the landmarks found (null: no face). */
export type FinderAnswer = {
    atMs: number;
    tookMs: number;
    landmarks: FaceLandmarkerPoint[] | null;
};
/** A rung's finder: the library's face finder surface, plus latestAnswer for one that answers later than it is asked. */
export type LadderFinder = FaceLandmarkerLike & {
    latestAnswer?: () => FinderAnswer | null;
};
export type LadderRung = {
    name: string;
    load: () => Promise<LadderFinder | null> | LadderFinder | null;
    /** Loaded only once every rung above it is dropped or not ready LADDER_READY_MS after the first frame. */
    lazy?: boolean;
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
    constructor(rungs: LadderRung[], opts?: {
        now?: () => number;
        assumeFace?: boolean;
    });
    private load;
    private drop;
    /** Lazy rungs start once every rung above them is dropped or overdue. */
    private wakeLazy;
    private keepMs;
    private found;
    /** One rung asked for this frame: its result, or undefined when it has no answer to give (the next rung answers). */
    private ask;
    detectForVideo(image: HTMLVideoElement | HTMLCanvasElement, timestampMs: number): FaceLandmarkerResult;
    private whyOf;
    /** The rung that answered the newest frame ("Z": the assumed box). */
    rung(): string;
    /** F5: when the answer behind the newest frame was asked (on this ladder's clock), null on rung Z: a new value is a new answer. */
    answerAtMs(): number | null;
    /** Whether a finder that ran answered the newest frame (false on rung Z, and before the first frame). */
    faceKnown(): boolean;
    selfCheck(): LadderSelfCheck;
    close(): void;
}
/** Rung A, the library's own finder: a face model preloadRppg started, else MediaPipe FaceLandmarker from its CDN. */
export declare function mediaPipeRung(options?: LoadFaceLandmarkerOptions): LadderRung;
export {};
//# sourceMappingURL=finderLadder.d.ts.map