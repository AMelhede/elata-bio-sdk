/**
 * What the screen shows from the pulse check's shown numbers, so every app shows the same thing.
 *
 * The structure is Apple's: one number, accuracy chosen over availability, and the latest reading kept on screen with
 * its age when no fresh one comes (Apple, Heart rate, calorimetry and activity on Apple Watch, November 2024; other
 * wearables show the latest value the same way). Where it differs from Apple, it differs on our own measurement: Apple
 * shows the best reading of each 5 s block, and on this check's numbers that shows a value up to 10 s old, which was
 * right (within 5 bpm of a finger reference) 86.1% of the time on recorded webcam captures against 92.3% for the median
 * of the last 5 s updated every second. That median kept the accuracy of the newest number and jumped 3 bpm or more 1.6
 * times a minute, against 2.6 for Apple's block and 7.7 for the raw newest number.
 *
 * Changes no reading: it only decides which of the check's numbers is on screen and how it is labelled.
 */
/** Numbers within this long of the newest one form the median on screen (measured above). */
import type { ReadingSource } from "./pulseReading.js";
export declare const PULSE_DISPLAY_MEDIAN_MS = 5000;
/**
 * A number stays live this long after the newest one, as Apple keeps a value current for its 5 s block. Measured on
 * recorded webcam captures against a finger reference: live for 2 s, a number on 39.3% of seconds, 92.3% within 5 bpm;
 * 5 s, 44.6% and 90.1%; 10 s, 51.1% and 86.8%. 5 s is the longest that keeps 90 of 100 numbers within 5 bpm.
 */
export declare const PULSE_DISPLAY_LIVE_MS = 5000;
/** With `follow`, how recent the number on screen must be to be followed from: 15 s, three refreshes of 5 s. */
export declare const PULSE_DISPLAY_FOLLOW_FRESH_MS = 15000;
/**
 * With `hystBpm`: a change smaller than hystBpm shows once the new number has differed from the one on screen in the
 * same direction for this long, so a steady heart does not flicker by 1 bpm and a slow true drift still reaches the screen.
 */
export declare const PULSE_DISPLAY_HYST_HOLD_MS = 3000;
/**
 * With `smoothS`: the number on screen changes only when the smoothed value is this far from it (bpm), then goes to it.
 * 1 bpm gave 9.4 changes a minute on recorded lab webcam sessions, 3 bpm made every change a 3 bpm jump; 2 holds a
 * steady heart (70 +- 1) still and follows a 14 bpm step within 5 bpm in 3 s (evsave specs/SPEC-L2-DISPLAY.md).
 */
export declare const PULSE_DISPLAY_BAND_BPM = 2;
/**
 * Up to this long after the last number the value is shown greyed as recent; after it, as the last reading with its age.
 * At rest a true heart rate (finger reference) stays within 5 bpm of itself for 10 s in 85% of cases and for 30 s in 67%,
 * so past 10 s it is a past reading, not the current rate.
 */
export declare const PULSE_DISPLAY_RECENT_MS = 10000;
/**
 * How often the number on screen may change, as Apple Heart Rate updates while it measures. Replayed on real-device
 * recordings (the 30 s recent stage): changes of the number per minute on a laptop 8.2 to 4.1 and a phone 8.9 to 4.2,
 * seconds with a number and error against typed watch readings unchanged; on recorded lab webcam sessions 6.79 to 6.88 bpm
 * against a finger. Off (0) unless set: `new PulseDisplay({ showEveryMs: PULSE_DISPLAY_SHOW_EVERY_MS })`.
 */
export declare const PULSE_DISPLAY_SHOW_EVERY_MS = 5000;
/**
 * The display settings the received phone, laptop and Mac recordings chose (2026-10-30 and 31): a number on screen
 * changes at most every 5 s (as Apple Heart Rate updates while it measures), stays greyed as recent for 30 s after the
 * newest (more seconds with a number at an unchanged error against watch readings), and moves 60% of the way to each
 * new median (fewer jumps over 5 bpm on every device, every watch reading still within the bar). An app passes it as
 * is: `new PulseDisplay(PULSE_DISPLAY_RECOMMENDED)`. The constructor's own defaults stay the plain behaviour.
 */
export declare const PULSE_DISPLAY_RECOMMENDED: Readonly<{
    recentMs: 30000;
    showEveryMs: 5000;
    follow: 0.6;
}>;
/** How far a reading on screen can be trusted (pulseReading.ts): calibrated per device kind on received references. */
export type ReadingLevel = "low" | "medium" | "high";
/** The lowest tier (pulseReading.ts, 0 to 5) of each level; null: the kind has no such level. */
export type LevelCuts = {
    high: number | null;
    medium: number | null;
};
/** The cuts before any calibration: high is a proven number with no flag and a still head; medium a full window that agrees. */
export declare const UNCALIBRATED_LEVEL_CUTS: Readonly<LevelCuts>;
/**
 * Level v2 (SPEC-READING-2): the cuts of a kind with fewer than 5 proven references of its own, and of any unknown kind: the
 * pooled cuts without high (a proven number is medium, a window line low). No kind is high without 5 of its own.
 */
export declare const UNTESTED_LEVEL_CUTS: Readonly<LevelCuts>;
/** A number held on screen longer than this is a past reading: level low whatever it was (held 11 to 30 s, 38% within 5 bpm). */
export declare const READING_HELD_LOW_MS = 10000;
/** The level of a tier under a kind's cuts: high at cuts.high or more, medium at cuts.medium or more, else low. */
export declare function levelOf(tier: number, cuts?: Readonly<LevelCuts>): ReadingLevel;
/**
 * The display's state machine (copy of live heart-rate apps on watches and rings), on when
 * the caller passes the best current estimate with each push: MEASURING until the first number, LIVE while numbers are
 * fresh, HELD with the last number shown as current until a new one (forced at READING_FORCE_GAP_MS), NO FACE with
 * "Show your face" and the last number. `showAge` true asks the app to label the age (`ageText`): a number of this session
 * only from READING_AGE_LABEL_MS on the screen, in every state (NO FACE and PAUSED included; F22, GOALS.md 28,
 * 2026-11-19), counted from the moment it went on screen (`onScreenMs`); a reading stored by an earlier session (setLast)
 * from the first second while measuring or with no face; never while a face is in view (LIVE, HELD: the forced number
 * keeps every number under READING_FORCE_GAP_MS). The stored
 * reading is the session's rememberRate (localStorage on the device only, off with rememberRate false), via setLast.
 * PAUSED (READING_PAUSE_ON_GAP): the camera is stalled or off (CameraState), or no frame for over READING_FACE_STEP_MAX_MS with
 * the old "noFrames" reason: both clocks are paused and the last number stays with its age; the app says "Paused".
 */
export type DisplayState = "measuring" | "live" | "held" | "noFace" | "paused";
/**
 * The camera as the browser reports it (displayTick.ts CameraAliveMeter), never as our analysis keeps up with it: "alive", a
 * live unmuted track on a visible page whose frame counter advanced within CAMERA_STALL_MS; "stalled", live but no new frame for
 * that long (or a picture that does not change, or reads that fail: frameHealth.ts); "off", ended, muted or the page hidden.
 * A camera restart the page makes itself is alive: that time is ours, not the person's.
 */
export type CameraState = "alive" | "stalled" | "off";
/** A face: true or false from a finder that ran, "unknown" while no finder has answered (it counts as in view, never as no face). */
export type FaceState = boolean | "unknown";
/**
 * The deadline clock (G1, one clock): every step between two calls with the camera alive and a face not known to be gone counts
 * whole, however long our own analysis took; only a step over this is a hole (the return rule, READING_RETURN_RESTART_MS).
 */
export declare const READING_CLOCK_HOLE_MS = 10000;
/**
 * F2 (S1c-SPEC M2): the first this long of a camera stall counts on the deadline clock, since the person sat in
 * front of the camera all that time (u-stall3of10, 3 s of every 10 stalled: 74.3 s on the wall between numbers under the old
 * rule). No number is set while the camera is stalled; one that fell due is set at the first view with the camera alive. A
 * longer stall stops the clock from here on, as before.
 */
export declare const READING_STALL_COUNTS_MS = 10000;
/** A number this fresh is LIVE: a new one every read, about every second (Apple's in-app rate), with a read's jitter. */
export declare const READING_LIVE_MS = 2000;
/** With a face in view this long and no number yet, the best current estimate is shown whatever its level. */
export declare const READING_FORCE_FIRST_MS = 30000;
/** With a face in view, never longer than this between new numbers: the best current estimate is shown at the lowest level. */
export declare const READING_FORCE_GAP_MS = 60000;
/**
 * A gap in the frames for the old "noFrames" reason and for rule S: no frame for longer than this is a gap (PAUSED with
 * "noFrames", a steady run broken). It is no longer the deadline clock's rule: a slow analysis with the camera alive counts
 * (READING_CLOCK_HOLE_MS), since the person's face was in front of a delivering camera all that time.
 */
export declare const READING_FACE_STEP_MAX_MS = 2000;
/**
 * The forced rules' margin (2026-11-18, r8 holes bench: 7 of 12 cells 0.1 to 0.7 face-s late): they fire when the next call
 * could pass the bound, and the next call's length is unknown, so the margin is READING_FORCE_MARGIN_FACTOR times the longest
 * step of the last READING_FORCE_MARGIN_CALLS steps (one step alone undershoots at any jitter: 0.3 s then 1.2 s), never more
 * than READING_FORCE_MARGIN_MAX_MS (a forced number never before 25 s of face time).
 */
export declare const READING_FORCE_MARGIN_CALLS = 10;
/**
 * G1: the margin also remembers every step of the last this long of calls, so one long step (a main thread stalled by a
 * slow analysis, every 20 s on a slow device) still sets the margin when the deadline comes 10 calls after it.
 */
export declare const READING_FORCE_MARGIN_WINDOW_MS = 30000;
export declare const READING_FORCE_MARGIN_FACTOR = 1.5;
export declare const READING_FORCE_MARGIN_MAX_MS = 5000;
/**
 * Product rule (2026-11-17): with the state machine on, a number at level low (an unproven reading) never goes on screen as it
 * comes; it is the best estimate the two forced rules show at READING_FORCE_FIRST_MS and READING_FORCE_GAP_MS of face time.
 * Medium and high numbers show live at once. So certain readings come fast and uncertain ones only at the forced points.
 * false: every tier shows as it comes (the C build of 2026-11-17). One constant.
 */
export declare const READING_LOW_WAITS = true;
/**
 * Frame gaps (2026-11-17, lane/lean/STALLS.md: 31 of 149 sessions have a frame gap over 10 s, 12 of the 22 attributable ones a
 * hidden page): with no frames for over READING_FACE_STEP_MAX_MS the forced clocks are paused (they count face time only) and the
 * view is PAUSED with the last number and its age, never a blank. false: such a view reads NO FACE, as before. One constant.
 */
export declare const READING_PAUSE_ON_GAP = true;
/**
 * Return after a long gap (2026-11-17, lane/lean/GAPS-CAUSE.md: most long gaps on one Android phone were a hidden page while
 * another app was read, 30 of 33): after this long without a frame with a face, the number on screen becomes the last reading with its age and the
 * 30 s first-number clock restarts on frames, whatever the number's age. A shorter gap resumes both clocks where they paused
 * (a number over READING_FORCE_GAP_MS old still retires, as before).
 */
export declare const READING_RETURN_RESTART_MS = 10000;
/**
 * The return moment (product rule 2026-11-18, SPEC-BG option 1): on every return of the page from hidden (document
 * visibilitychange to visible, or markReturn() from an app or a replay) the number on screen becomes the last reading and the
 * 30 s first-number clock restarts, whatever the number's age and whether frames kept coming while hidden (a background burst
 * reading through the return), so a new number is on screen within READING_FORCE_FIRST_MS of face time after every return.
 * (2026-11-18 bench: Chromium and Firefox with WebGL, a burst reading through the return, got no new number for 44.8 face-s;
 * a received return after 8.4 s hidden got one at 34 face-s.) The age label follows READING_AGE_LABEL_MS. false: as before.
 */
export declare const READING_RETURN_ON_VISIBLE = true;
/** At a return, the age label shows only on a number this old or older (product rule 2026-11-18: a held number under 60 s has no age label). A stored reading at a session start (setLast) keeps its label from the first second. */
export declare const READING_AGE_LABEL_MS = 60000;
/**
 * Rule S (SPEC-READING-3, candidate only): with low numbers waiting, a low best still shows early, at level low and not forced,
 * once every best over the last READING_LOW_STEADY_MS of face time is within READING_LOW_STEADY_BPM of it and no hole lies
 * inside. 0: off (every low number waits for the forced points).
 */
export declare const READING_LOW_STEADY_MS = 0;
/**
 * The same reading rule: when a number is due and no fresh estimate exists (after a gap, or the engine has no rate), the newest best
 * estimate is shown whatever its age, at the lowest level, rather than nothing (it replaces G1's wait for a fresh run).
 */
export declare const READING_FORCE_ANY_BEST = true;
export declare const READING_LOW_STEADY_BPM = 3;
/**
 * The one age label of the SDK, in whole units: seconds under a minute ("20 s ago"), then "1 min ago", "2 h ago",
 * "3 days ago", "1 week ago", "5 months ago", "1 year ago". 75 s is "1 min ago", never "75 s".
 */
export declare function formatAge(ageMs: number): string;
/**
 * Where the number on screen came from (SPEC-R7 chain): the reading's own source (links 1 to 3), "last" (link 4: the last number
 * this display showed, or the stored last reading), null when unknown. No generic number exists (the
 * population rate was deleted, never a constant).
 */
export type DisplaySource = ReadingSource | "last" | null;
/**
 * With tiered pushes, `tier` and `level` say how far the number on screen can be trusted (null for a reading from setLast).
 * With the state machine, `atMs` is when the number on screen was set (a new number changes it) and `source` where it came from.
 */
type Levelled = {
    tier?: number | null;
    level?: ReadingLevel | null;
    state?: DisplayState;
    forced?: boolean;
    showAge?: boolean;
    ageText?: string;
    atMs?: number;
    source?: DisplaySource;
    faceKnown?: false;
};
export type PulseDisplayView = {
    kind: "measuring";
    reason?: "noFace" | "noFrames";
    state?: DisplayState;
    faceKnown?: false;
    held?: {
        bpm: number;
        atMs: number;
        agoS: number;
        showAge: boolean;
        ageText?: string;
    };
} | ({
    kind: "live";
    bpm: number;
} & Levelled) | ({
    kind: "recent";
    bpm: number;
    agoS: number;
} & Levelled) | ({
    kind: "last";
    bpm: number;
    agoS: number;
} & Levelled);
export declare class PulseDisplay {
    private numbers;
    /** F22 (S3-SPEC 2026-11-19): `onScreenMs`, stamped by the first view that returns the number; every age the person sees counts from it. `atMs` stays the estimate's time (fresh, the API, the page's new-number list). */
    private shown;
    private readonly recentMs;
    private readonly showEveryMs;
    private lastRefreshMs;
    private readonly follow;
    private readonly medianMs;
    private readonly hystBpm;
    /** With `hystBpm`: since when, and in which direction, the new number has differed by less than hystBpm, or null. */
    private hystPending;
    private last;
    private readonly smoothS;
    private readonly bandBpm;
    /** With `smoothS`: the smoothed number and the time of the push that set it, or null before the first number. */
    private smooth;
    /** With tiered pushes: the tier of the number on screen, or null; and whether any push carried a tier. */
    private shownTier;
    private tiered;
    private readonly levelCuts;
    /** The state machine (a push carried the best estimate): when the display began, the newest best estimate, a forced number. */
    private machine;
    private startMs;
    private best;
    /** The source of the number on screen, and the last number this display showed (link 4, kept across a restart). */
    private shownSource;
    private lastShownBpm;
    /** Rule S: the bests of the current steady run on face time (READING_LOW_STEADY_MS), and the face time it began. */
    private steadyRun;
    private steadyFromMs;
    private readonly lowSteadyMs;
    private forced;
    /** The deadline clock (READING_CLOCK_HOLE_MS): the total, the last call's time and whether it had a face, and the clock at the first-number clock's start and at the newest number. */
    private faceMs;
    private tickMs;
    private tickFace;
    /** READING_RETURN_ON_VISIBLE: the page returns this display has acted on, and a return marked by markReturn(). */
    private returnsSeen;
    private returnMarked;
    /** The last reading came from a return (onReturn), not from setLast: its label follows READING_AGE_LABEL_MS. */
    private lastFromReturn;
    /** The last READING_FORCE_MARGIN_CALLS steps between two calls (0 < step <= READING_CLOCK_HOLE_MS), for the forced rules' margin. */
    private steps;
    /** The last call with a face in view (a frame reached the check), for READING_PAUSE_ON_GAP. */
    private frameAtMs;
    private faceAtStartMs;
    private faceAtNewMs;
    /** S1d F11: the deadline clock at recent calls ({call time, faceMs}), so a verified "gone" can set it back (noteFaceGoneFrom). */
    private clockAt;
    private goneNoted;
    /** F2: the camera's word for the step that ends at atMs (noteCamera), the last camera a view stated, and the stall so far. */
    private camNote;
    private lastCamera;
    private stalledMs;
    /**
     * `recentMs`: how long a number stays on screen as recent after the newest, PULSE_DISPLAY_RECENT_MS by default. With
     * rule clearWindows the recent stage held 20 s on recorded lab webcam sessions at an error no higher than 10 s without
     * it, with more seconds on screen and fewer numbers on no-pulse copies.
     */
    /**
     * `follow`: at each refresh the shown number moves this share of the way from the number on screen to the new median
     * (1, the default, goes straight there). A smoothed number, as wearables show: with 0.6 on received recordings and a
     * public lab set with a finger sensor (2026-10-31) updates over 5 bpm fell from 23% to 10% on a Mac, 6% to 2% on laptops, 7% to 0% on
     * phones and 10.8% to 6.0% in the lab, every watch reference staying within the bar and lab within-bar 80.8% to 80.4%.
     * A number older than PULSE_DISPLAY_FOLLOW_FRESH_MS is not followed from: the median shows as it is.
     */
    /**
     * `medianMs`: the numbers within this long of the newest form the median, PULSE_DISPLAY_MEDIAN_MS by default; 0 shows
     * the newest number alone (for a check whose own tracker already smooths). `hystBpm`: at a refresh the number on
     * screen changes only when the new one differs from it by hystBpm or more, or has differed by less for
     * PULSE_DISPLAY_HYST_HOLD_MS in the same direction; 0, the default, is off. Both change nothing unless set.
     */
    constructor(options?: {
        recentMs?: number;
        showEveryMs?: number;
        follow?: number;
        medianMs?: number;
        hystBpm?: number;
        smoothS?: number;
        bandBpm?: number;
        /** The level cuts of the device kind (kindDisplayOptions); UNCALIBRATED_LEVEL_CUTS when left out. Read only with tiered pushes. */
        levelCuts?: Readonly<LevelCuts>;
        /** Rule S's steady run in face time (READING_LOW_STEADY_MS by default; 0 off). */
        lowSteadyMs?: number;
    });
    /**
     * One read of the check: the number it shows now (shownPulseBpm), or null when it shows none. With `tier` (the session's
     * `reading.tier`), a higher tier than the number on screen replaces it at once (the median and smoothing start over); a
     * lower one waits while the higher is at most PULSE_DISPLAY_LIVE_MS old, then takes over the same way; equal tiers go
     * the usual way. Without `tier` nothing changes.
     *
     * `best` (passing it, null included, turns on the state machine): the best current estimate whatever its level, the
     * session's `reading.bpm` or else the engine's rate (`metrics.bpm`). With a face in view it forces a number at
     * READING_FORCE_FIRST_MS when none has shown, and READING_FORCE_GAP_MS after the last new one, at the lowest level.
     * `source` (Metrics.reading.source): where the number came from; a "prior" never replaces a spectral best newer than
     * READING_FORCE_GAP_MS.
     */
    push(atMs: number, bpm: number | null, tier?: number | null, best?: number | null, source?: ReadingSource | null): void;
    /**
     * `smoothS`: one smoother and one band in place of the median, the refresh clock and follow (which it ignores). Each
     * number pulls the smoothed value by 1 - exp(-dt / smoothS), dt the seconds since the push before, so a number weighs
     * by the wall time it covers, whatever the frame rate (the page pushes on every read; repeats of one number compose to
     * one pull over the same time). The number on screen moves to the smoothed value, rounded, once that is `bandBpm` or
     * more away from it. A number more than PULSE_DISPLAY_FOLLOW_FRESH_MS after the one before starts afresh. Replayed
     * per read on received recordings (2026-11-12, smoothS 3, bandBpm 2): changes a minute 4.4 to 3.0 on Windows Chromium
     * and 2.9 to 2.4 on Android Chromium at the same references within the bar; lab MAE 2.61 to 2.42 bpm.
     */
    private pushSmooth;
    /**
     * `hystBpm`: the number a refresh puts on screen, given the one it would put there without the option. A smaller
     * change waits until it has held PULSE_DISPLAY_HYST_HOLD_MS in the same direction; a change of direction starts over.
     */
    private hysteresis;
    /**
     * The person's last reading from before this session (RppgSession.getLastReading), on the same clock as push and
     * view. Until this session shows a number of its own, the view is that reading with its age, as Apple's Heart Rate
     * app shows the latest reading and when it was taken while it measures. Null clears it.
     */
    setLast(last: {
        bpm: number;
        atMs: number;
    } | null): void;
    /**
     * What the screen shows at `nowMs` (one clock, performance.now-based from displayTick.ts). `face` false (a finder that ran
     * found none; the session's reading is null for no face): "measuring" with reason noFace, the one time a number is withheld;
     * the held number comes back with its age when the face returns. "unknown" (no finder has answered): in view, the view
     * carries `faceKnown: false`. `camera` (CameraState, "alive" when left out): "stalled" or "off" pause both clocks and the
     * view is PAUSED with the last number. The old third argument "noFrames" (with face false) still reads as before.
     */
    view(nowMs: number, face?: FaceState, camera?: CameraState | "noFrames"): PulseDisplayView;
    /**
     * How long until the forced rules are due on the deadline clock if the camera stays alive with a face (ms, 0 when due now,
     * null with nothing to force): a tick (displayTick.ts) calls view again at that moment, so a forced number never waits for
     * the interval's phase.
     */
    dueInMs(): number | null;
    /**
     * One call on the face clock: `face` true or false from a view, null from a push (which never starts or ends face time). A
     * view with a face after one without, or after a hole, is a return: a number on screen over READING_FORCE_GAP_MS old
     * becomes the last reading with its age and the first-number clock restarts, as at a session start.
     */
    private tick;
    /**
     * F2: the camera's word for the step that ends at `atMs`, before the pushes and the view at that moment (startDisplayTick
     * calls it with CameraAliveMeter.state and vouch). `vouched`: the browser says the camera delivered all through the step (page
     * visible at both ends with no visibilitychange, freeze or pagehide between, track live and unmuted, the frame counter moved
     * at least one frame per 2 s): such a step counts whole, whatever its length, and is neither a hole nor a return. A push at
     * the same moment then acts on this camera, not on the last view's.
     */
    noteCamera(atMs: number, camera: CameraState, vouched?: boolean): void;
    /**
     * S1d F11: a finder ladder verified "gone" from `fromMs` (Metrics.faceGoneFromMs, the same clock as the views): the span from
     * its first unverified "no face" to now was a wall, not a face, so the deadline clock goes back to its value at that moment
     * and an estimate made inside the span is dropped (as at any NO FACE). Once per value; a number set inside the span stays.
     */
    noteFaceGoneFrom(fromMs: number): void;
    /** A page return from hidden (READING_RETURN_ON_VISIBLE) for an app or a replay that knows it; the browser's own is counted already. */
    markReturn(): void;
    private onReturn;
    /** Rule S: a best joins the steady run; one more than READING_LOW_STEADY_BPM from it ends the run before it. */
    private steadyAdd;
    /** Rule S: the run has lasted READING_LOW_STEADY_MS of face time with no hole inside. */
    private steadyNow;
    /** The state machine's view: the two forced rules first, then the state of the number on screen. */
    private machineView;
    private plainView;
    /** A reading of another tier takes the screen: the median, the refresh clock, the hold and the smoother start over. */
    private restart;
    /** The time this display has counted (ms; READING_CLOCK_HOLE_MS), the clock the two forced rules run on, for a page's record and a scorer. */
    faceTimeMs(): number;
    /** The face time (faceTimeMs) at which the newest number went on screen, for a page's record and a scorer. */
    numberFaceMs(): number;
    /** The forced rules' margin: READING_FORCE_MARGIN_FACTOR times the longest of the recent steps, at most READING_FORCE_MARGIN_MAX_MS. */
    private forceMarginMs;
    reset(): void;
}
export {};
//# sourceMappingURL=pulseDisplay.d.ts.map