import type { FacePatches } from "./facePatches.js";
import { type PulseReading, type ReadingWindowLine } from "./pulseReading.js";
import { type Frame } from "./frameSource.js";
import { type OwnPulseVetoed } from "./pulseCheckCore.js";
import type { ToolboxFilter } from "./pulseCheckCore.js";
export type PulseCheckState = {
    /** "measured" while a pulse is proven; otherwise "not-measured" or "unknown". */
    verdict: "measured" | "not-measured" | "unknown";
    /** The proven rate, or null. */
    bpm: number | null;
    snrDb: number | null;
    /** Consecutive windows agreeing on the current rate. */
    streak: number;
    /**
     * The run of windows the early number counts (countingStreak): under rule clearWindows only the clear ones, so a
     * progress display driven by `streak` ran ahead of the number. Compare with streakNeeded.
     */
    countingStreak?: number;
    /** True while the wall beside the face carries the proven rate, so the rate is withheld. */
    wallMatch: boolean;
    /** Rule roomLight: true while the room (roomFromFrame) carries the proven rate, so it is withheld. */
    roomMatch?: boolean;
    /** Rule headMotion: the head kept time with the held rate (or half of it) in each of the last 4 windows. */
    headMatch?: boolean;
    /** Rule heldFrames: the newest window is a held picture (heldFrameShare at HELD_MAX_SHARE or more): not evidence. */
    heldFrames?: boolean;
    /** The room's strongest brightness line in the latest window (as wallLine), when the room was handed over. */
    roomLine?: {
        bpm: number;
        snrDb: number;
    } | null;
    /**
     * The latest one-second window as it is, proven or not: its rate and how far its line
     * stands above the noise. For diagnosis only; nothing decides on these two.
     */
    windowBpm?: number | null;
    windowSnrDb?: number | null;
    /** True until a full window (OWN_PULSE_WINDOW_S) has come in since the check started or last reset. */
    collecting?: boolean;
    /** How full that first window is, 0 to 1 (pulseProgress reads it). */
    windowFill?: number;
    /** How that window's pulse was read: "pos", or "greenMinusWall" for damaged colour. */
    windowMethod?: "pos" | "greenMinusWall" | null;
    /** That window's colour-damage measure, and whether the wall was seen through the whole window. */
    windowColourDamage?: number | null;
    windowWallSeen?: boolean;
    /**
     * That window's wall level as the camera saw it (R + G + B of the patch or patches read, each on
     * 0..1, before WallTracker's rescaling), which rule darkWall judges; null when the wall was not
     * seen throughout.
     */
    windowWallLevel?: number | null;
    /** That window's wall against the face (OwnPulseEstimate.wallToFace), which rule darkWall judges; null when the wall was not seen throughout. */
    windowWallToFace?: number | null;
    /** Diagnostic: the wall's strongest brightness line in this window (wallLine), or null. */
    wallLine?: {
        bpm: number;
        snrDb: number;
    } | null;
    /**
     * Frames in the last one-second step: with the wall seen, and without it because the face
     * left no room beside it or because every patch beside it looked like skin (wallMissReason).
     */
    wallFrames?: {
        seen: number;
        noRoom: number;
        skin: number;
    };
    /** How the shown rate was reached: the check's own streak, or null. */
    via?: "check" | null;
    /**
     * Rule moreReadings: while no proven rate is shown, the current streak's mean fine rate when the streak is at least
     * OWN_PULSE_STRONG_STREAK windows long at a mean SNR of at least OWN_PULSE_MIN_SNR_DB; else null.
     */
    buildingBpm?: number | null;
    /** Rule followRecent: a window rate close to a number shown moments ago, shown while nothing else is; else null. */
    followBpm?: number | null;
    /** Rule blinkGate: true while a rate would show but no blink has been seen since the face appeared. */
    waitingForBlink?: boolean;
    /** Rule coherentStart: true while a new number is withheld because the recent window rates do not agree with it. */
    startGated?: boolean;
    /** Rule moreReadings: true while a rate proven in the last RELOCK_MS can be returned to (re-lock is open). */
    relockOpen?: boolean;
    /**
     * The newest OWN_PULSE_SUPPORT_S line while a rate is proven and that line sits within OWN_PULSE_TRACK_BPM of
     * it (the value the shown rate follows), else null. For diagnosis.
     */
    followerBpm?: number | null;
    /** For diagnosis: the rate the check holds as proven (before the follower), or null. */
    heldBpm?: number | null;
    /** For diagnosis: equal light steps (equalLightStep) in the latest window, counted with rule screenLight on, else null. */
    windowScreenSteps?: number | null;
    /** True while rule screenLight holds the latest window's rate out of the evidence (SCREEN_STEPS_PER_WINDOW or more equal steps). */
    screenLight?: boolean;
    /** Rule tracker: the tracker's posterior mass within the bar of its mode (it shows at TRACKER_SHOW or more). */
    trackerMass?: number | null;
    /** Rule tracker, for offline tuning: the window's measured in-band spectrum and evidence flags the tracker took. */
    /**
     * The reading on screen (pulseReading.ts): every evaluation's best estimate with its tier, written at the end of each
     * evaluation; null with no line. `bpm` above keeps its meaning.
     */
    reading?: PulseReading | null;
    /** The window the reading reads: the growing window from READING_FIRST_S while the first window fills, then the full one. */
    windowLine?: ReadingWindowLine;
    /** Regions agreeing with that window's line, that window's length (s), and whether the head keeps time with its rate (rule headMotion). */
    windowAgreeing?: number;
    windowS?: number | null;
    windowHeadTimed?: boolean;
    /** Rule steadyLight: the window's light steps would hold a building number back. */
    steadyLightBlocked?: boolean;
    /** The window's line a rule set aside (fpsCeiling, slowDouble), or null. */
    vetoed?: OwnPulseVetoed | null;
    trackerIn?: {
        band: Array<[number, number]>;
        none: boolean;
        suppress: number[];
        capBpm: number | null;
        recent: Array<[number, number]>;
        seed: [number, number] | null; /** Diagnostic: each region's own line [bpm, SNR dB], and the combined line's margin over its runner-up (dB). Not read by the tracker. */
        regions?: Array<[number, number]>;
        lineMarginDb?: number | null;
    } | null;
};
/**
 * Following a proven rate. The windows that prove a rate span 16 s, so while the heart rate
 * moves the proven rate trails it. Once proven, the shown rate is the line in the newest 12 s
 * if it is within 4 bpm of the proven rate.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_TRACK_S = 12;
/**
 * A number on screen must be backed by fresh evidence. The proven rate is an average over 8+ windows
 * of 16 s, so it describes the last ~20 s; when the heart rate moves fast (after exercise, 72 -> 90 in
 * 10 s) the pulse drops out of every short window while the 16 s window, mostly old data, still reports
 * the old rate. So the rate shown follows the newest OWN_PULSE_SUPPORT_S seconds (replacing the 12 s
 * OWN_PULSE_TRACK_S window), and after OWN_PULSE_SUPPORT_MISS evaluations without it nothing is shown.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_SUPPORT_S = 8;
export declare const OWN_PULSE_SUPPORT_MISS = 3;
export declare const OWN_PULSE_TRACK_BPM = 4;
/** Why no wall was found beside the face this frame (see wallBesideFace). */
export type WallMiss = "no-room" | "skin";
type Rgb = {
    r: number;
    g: number;
    b: number;
};
/**
 * The pulse check's light rules, each behind its own switch so each can be tested alone (on unless
 * set to false). A switch turned off restores the behaviour from before that rule, nothing more.
 */
export type PulseCheckRules = {
    /**
     * A window in which one light steps on all three face regions alike at least SCREEN_STEPS_PER_WINDOW
     * times (equalLightStep: a screen showing video, the wall dark) is not evidence of a pulse: it is not
     * counted toward the proof. It only withholds. Off: such windows count, as before.
     */
    screenLight?: boolean;
    /**
     * The low band, where a line counts only when all three regions carry it, starts at
     * OWN_PULSE_EDGE_BPM (52) instead of OWN_PULSE_LOW_BAND_BPM (58), so a resting rate of 52 to 57
     * seen by two regions counts like any other, if it also reaches OWN_PULSE_REST_BAND_MIN_SNR_DB
     * (-2 dB). Under 52 nothing changes (all three regions and the edge bar). Why: a tester at rest,
     * 58 bpm by a reference, the camera's line at 56 in two regions, was refused for most of 2 minutes.
     * On since 0.15.0-test.32: a pre-registered test on people and no-pulse captures it was not tuned on
     * added no invented and no wrong second; on one tester's resting captures it showed a rate 26 s
     * longer, every second within 5 bpm of a reference. Off: the 58 edge, as in 0.15.0-test.31.
     */
    restBand?: boolean;
    /**
     * OFF unless true, being measured (lane/wallroom): a rate the room carries is withheld, judged on the room
     * (roomFromFrame: the frame's upper corners clear of the face) exactly as the wall check judges the wall
     * beside the face (same window, same line test, same bar), as a taint on the window and over the last
     * windows. Only withholds. Needs the room handed to push (a recording's frame source computes it).
     */
    /**
     * More readings. OFF unless true, being measured (lane/confidence, lane/sessionbar). Two halves, always together
     * (merged from showBuilding and relock, 0.15.0-test.51: the page turned them on together and they were measured
     * together). Building: while no pulse is proven, a streak of at least OWN_PULSE_STRONG_STREAK counting windows
     * (the shortest streak the check ever accepts) whose mean SNR is at least OWN_PULSE_MIN_SNR_DB is shown as
     * `buildingBpm` (the streak's mean fine rate), and `shownPulseBpm` shows it. Re-lock: a streak of at least
     * RELOCK_STREAK counting windows at a mean SNR of at least RELOCK_MIN_SNR_DB (a dB under the proof's), within
     * OWN_PULSE_AGREE_BPM of a rate proven in the last RELOCK_MS,
     * is that rate again (verdict path "relock") instead of a new proof from nothing. Every taint still breaks the
     * streak, and the HRV gate still needs a proven pulse. On real photo steps it shows more numbers than the check
     * without it, so it is not to be turned on without a liveness check.
     */
    moreReadings?: boolean;
    /**
     * OFF unless true, being measured (lane/liveness): no rate at any level (proven, building, re-lock) until the eyes
     * have blinked once since the face appeared (BLINK_RISE), and again after the check resets. A photo does not
     * blink. Per session, not per window, because people at a screen blink about 4 times a minute (Patel 1991). Needs
     * the blink score in `push`'s head (HeadPosition.blink); with no blink scores handed over it withholds every rate.
     * Does not catch a video of a face on a screen, which blinks.
     */
    blinkGate?: boolean;
    /**
     * On unless false (lane fp52): the line is read from the regions' pulses added in time
     * (coherentSpectrum) instead of their spectra added, and with rule moreReadings the building number needs
     * COHERENT_BUILDING_STREAK agreeing windows. Reads a light that steps the whole face more often too.
     */
    coherentFusion?: boolean;
    /**
     * With rule moreReadings, the building number counts only windows whose line stands CLEAR_MARGIN_DB above its
     * runner-up 15 bpm or more away (pulseCheckCore.ts lineMargin): a window that cannot tell two rates apart is evidence
     * for neither. Proof and re-lock unchanged; without moreReadings nothing changes. Unless false.
     */
    clearWindows?: boolean;
    /**
     * With rule moreReadings the building number needs SHORT_BUILDING_STREAK agreeing windows, fewer than any other
     * rule asks. Proof and re-lock unchanged. Unless false (on by default from 2026-10-30: on every received session
     * with references, off cost phones a quarter of their referenced numbers and both devices seconds with a number,
     * at the same error; evidence repo tools/decide.mjs).
     */
    shortStreak?: boolean;
    /**
     * With rule moreReadings, the building number waits while the light on the face stepped STEADY_LIGHT_MAX_STEPS or
     * more times in its window (`windowScreenSteps`, rule screenLight's count): a screen light switching on, a lamp or
     * an exposure change inside the window reads as a slow pulse, and two agreeing windows are too few to tell. Proof
     * and re-lock unchanged; without moreReadings or screenLight nothing changes. Unless false.
     */
    steadyLight?: boolean;
    /**
     * On unless false (evidence repo tools/follow.mjs). A resting heart changes a few bpm over seconds,
     * so when nothing shows, a window rate within FOLLOW_BPM of a number shown in the last FOLLOW_MS, at a window SNR
     * of at least FOLLOW_MIN_SNR_DB, is shown as `followBpm`: the same heart, not a new proof. It follows only a number
     * the check proved (never a building one, never one it followed), so it cannot walk away from the proof. Every
     * taint, the blink gate and steadyLight still withhold it.
     */
    followRecent?: boolean;
    /**
     * A rate the room carries is withheld: the room is read from the frame's two upper corners clear of the face
     * (roomFromFrame) and judged exactly as the wall beside the face, on its own bar (ROOM_MIN_SNR_DB). On recorded lab
     * sessions under a lamp flickering at a heart-like rate it is the one rule that keeps the lamp's rate off the screen:
     * with it a real pulse under the lamps showed 0 wrong seconds and a no-pulse face 36 made-up seconds, without it 283
     * and 414 (it was deleted for a day on 2026-10-30 and added back on this evidence). Unless false.
     */
    roomLight?: boolean;
    /**
     * On unless false (passed on received recordings and on a held-out lab set, 2026-10-31). A new number (none shown in the last COHERENT_START_MS) shows only when at least
     * COHERENT_START_SHARE of the window rates of that span lie within COHERENT_START_BPM of it: a pulse stays put while
     * noise wanders (a dark phone run, 2026-10-31: windows 72, 45, 49, 94, 53, then a wrong 52 proven against a watch's
     * 72). Numbers already running are not judged. An output gate only (startGated): the check's own state is untouched.
     */
    coherentStart?: boolean;
    /**
     * On unless false: one region carrying a window's line counts toward the proof instead of two
     * (OWN_PULSE_ONE_REGION_MIN_AGREEING, where the measurements are). More readings at a wearable's accuracy; off: two
     * regions, as in 0.15.0-test.56.
     */
    oneRegion?: boolean;
    /**
     * On unless false: a rate the head's own movement keeps time with, at the rate or at half of it (a walk's stride
     * sway), is not a pulse (headMotion.ts): such a window does not count, a held number the head kept time with for
     * 4 windows is withheld, and nothing follows it. Needs the head handed to push (the session's face mesh does).
     * Off: as in 0.15.0-test.56, where a walking person's step rate showed as a heart rate.
     */
    headMotion?: boolean;
    /**
     * On unless false: a line under 52 bpm that fewer than three regions carry, which no rule can count, does not hide
     * the strongest line at or above 58 (pulseCheckCore OWN_PULSE_DRIFT_LINE_BPM, where the measurements are). Off: as in
     * 0.15.0-test.57 before 2026-11-01 evening, where such a drift line broke the streak of a true pulse.
     */
    driftLine?: boolean;
    /**
     * On unless false: a line at twice a slow line (30 to 47 bpm) that the spectrum itself supports, a real second
     * harmonic of a heart under the band, is withheld instead of shown as the double (pulseCheckCore lineIsSlowDouble,
     * where the measurements are). It never shows a slow rate. Off: as in 0.15.0-test.60 (before slowDouble).
     */
    slowDouble?: boolean;
    /**
     * On unless false: a window whose rate the wall beside the face carries (lineCarries) is the light's, not evidence of
     * a pulse, so it never counts toward a streak. Restored 2026-11-02: deleted on 2026-10-30 on a replay with
     * coherentFusion off; with it on (the testers' page) a 120 Hz mains clip built a streak on windows the wall carried
     * and showed 180 bpm the second the wall's line dipped, which wallMatch (every one of the last 4 windows) lets through.
     */
    lightTaint?: boolean;
    /**
     * On unless false: the dark entry (a camera slowed for light, 15 to 18 fps) proves from 12 agreeing windows at a mean of
     * -5 dB instead of 16 at -4.5, and a streak longer than 8 windows also proves when its newest 8 average -3 dB
     * (pulseCheckCore OWN_PULSE_QUICK_DARK_STREAK, where the measurements are). Off: as in 0.15.0-test.57 before
     * 2026-11-01 night.
     */
    quickerProof?: boolean;
    /**
     * On unless false, acts only with followRecent: across a break (frames stopped, as when the page is left to read a
     * watch), the rate proven before it stays the follow's anchor until the check proves a number again, while it is at
     * most FOLLOW_MS old, the blink gate is open again, FOLLOW_RESUME_REGIONS regions agree and the window reaches
     * OWN_PULSE_MIN_SNR_DB; and a blink seen before a break of at most FOLLOW_RESUME_MS still opens the refill across it.
     * Every received recording of the test page, its rules: seconds with a number per 100 phone 46.2 to 47.2 (shown
     * numbers within 5 bpm or 10% of the reference 90 of 100 unchanged), laptop 51.0 to 51.7; the added phone seconds sat
     * a median 2.6 bpm from the check's next proven number, none over 10. Public lab set unchanged by construction (no
     * breaks), its held-out half too (shown 53.7%, MAE 2.33, over 10 off 2.1%, no-pulse 2.28 per 100). Off: as in
     * 0.15.0-test.57 before 2026-11-01 night.
     */
    keptFollow?: boolean;
    /**
     * On unless false, acts only with followRecent: while the head is moving (headMotion.ts headMoving), a window follows
     * the number shown last at MOVING_FOLLOW_DB under FOLLOW_MIN_SNR_DB (where the measurements are). Off: as in
     * 0.15.0-test.57 before 2026-11-01 night.
     */
    movingFollow?: boolean;
    /**
     * On unless false: frames that stop for at most FRAME_BRIDGE_MS, with the same face on both sides (sameFaceAcrossGap),
     * are a freeze, not a break: the windows keep their samples and read across the hole (resample interpolates), instead
     * of the check starting over and spending a whole window collecting at every freeze of a camera that stalls. Needs
     * the head handed to push: with no head on either side the gap still resets. Off: every gap over FACE_GONE_MS
     * resets, as in 0.15.0-test.59.
     */
    bridgeGap?: boolean;
    /**
     * On unless false: a window in which HELD_MAX_SHARE or more of the frames sit in runs of HELD_RUN_FRAMES or more frames
     * whose three regions did not change (heldFrameShare) is not evidence of a pulse, and nothing follows on it. A camera's
     * own noise moves a region's mean every frame; a picture that holds still between updates is a video encoder's (a
     * phone or virtual camera sent at a low bitrate), whose update rhythm (a key frame every 2 s: 30, 60, 90 bpm) the
     * three regions share, and which the check could otherwise prove as a heart rate. Off: as in 0.15.0-test.59.
     */
    heldFrames?: boolean;
    /**
     * On unless false, from 2026-11-06: with coherentFusion, the line is read from the 115 face patches
     * (facePatches.ts), each patch's pulse at equal spread added in time, instead of the three regions; a patch counts in
     * a window when it has skin on 90% of its frames, and with fewer than 8 such patches the regions' line is read. Every
     * other rule still reads the three regions. A session with the face mesh computes the patches each frame while it is
     * on (about 0.5 ms a frame at 640x480). All-data harness: held-out lab people within 10 bpm 90.5 to 92.7 (Full HD),
     * received references on one laptop 67 to 80 and one phone 77 to 92 of 100, no-pulse line SNR unchanged on
     * average (pulseCheckCore patchPulses).
     */
    allPatches?: boolean;
    /**
     * OFF unless true, being measured (2026-11-10): a face patch or region whose fixed skin-colour test keeps under half
     * of its pixels (frameSource SKIN_FALLBACK_SHARE) is read from all its pixels: the face mesh already placed it on the
     * face, so the test is rejecting this camera's skin colour (evsave TRIED FB2a: 0-5% kept on a Mac). Patches need
     * patch layout v2 (all-pixel sums); a v1 recording replays as before. Named debt: deleted when skin is found from
     * the mesh's own skin colour (evsave QUEUE FB2-M long-term mechanism).
     */
    skinFallback?: boolean;
    /**
     * OFF unless true, being measured (2026-11-06): a window's line above 0.4 times its own frame rate (pulseCheckCore
     * FPS_CEILING_SHARE: past what the camera's frames resolve, where fast rates fold onto wrong ones) is not a line.
     * Changes nothing at 30 fps; acts only on slow cameras.
     */
    fpsCeiling?: boolean;
    /**
     * OFF unless true, being measured (2026-11-06): the one-model tracker (pulseTracker.ts) decides whether a number shows
     * and what it is, in place of the streak rules: a forward filter over heart-rate bins with a no-pulse state. The
     * existing evidence guards feed it instead of each withholding on its own: a held picture or a stepping light is no
     * evidence (heldFrames, screenLight), a rate the wall, room or head carries is not counted (lightTaint, roomLight,
     * headMotion), and the frame rate caps the band (fpsCeiling). Once it passes its acceptance cases and the full gate,
     * the rules it replaces are deleted.
     */
    tracker?: boolean;
    /**
     * OFF unless true, being measured (2026-11-11): with coherentFusion, the line is divided sample by sample by its own
     * spread over the 1.5 s around it before the spectrum (pulseCheckCore overLocalSpread), so the seconds of a window in
     * which the head moved or the camera re-adjusted, where the line is several times larger, no longer set the noise
     * floor of the whole window. Nothing is fitted and no reference is used; a window of even noise reads as before.
     */
    localSpread?: boolean;
    /**
     * OFF unless true, an test switch an app turns on for a trial (2026-11-13, evidence repo SPEC-LIVE-1 T3 and T5): rule blinkGate also counts a slow
     * blink (no BLINK_MAX_MS cap on the closure) and small blinks added up over BLINK_SMALL_WINDOW_MS (BlinkDetector with
     * smallBlinks). Off, the blink rule is the one before it, unchanged. Its held-out lab check failed on photos.
     */
    smallBlinks?: boolean;
    /**
     * OFF ("off") unless set, a test switch (PATCH, named debt, expires 2026-12-10; evidence repo lane/toolbox/engine): rPPG-Toolbox's
     * POS post-filter (pulseCheckCore pulseDetrend) before every spectrum the check reads: "replace" in place of our 1.5 s
     * detrend, "add" after it. Not a boolean, so not in PULSE_CHECK_RULE_NAMES (recordings store booleans; a recording
     * never carries it and replays with it off); counted by the rule ceiling as one rule.
     */
    toolboxFilter?: ToolboxFilter;
};
/**
 * Rule bridgeGap: the longest frame gap read across, set to take the camera stalls seen while the page stays visible
 * with room for one frame interval at a slow camera's rate; the hole is a small share of the OWN_PULSE_WINDOW_S window,
 * read as a straight line.
 */
export declare const FRAME_BRIDGE_MS = 2500;
/** Rule bridgeGap: the same face across a gap, the head's centre moved at most this share of its width ... */
export declare const BRIDGE_MAX_SHIFT = 0.3;
/** ... and its width changed by at most this share. */
export declare const BRIDGE_MAX_SCALE = 0.2;
/** Rule bridgeGap: the face after a frame gap is the face before it (BRIDGE_MAX_SHIFT, BRIDGE_MAX_SCALE). */
export declare function sameFaceAcrossGap(before: Pick<HeadPosition, "x" | "y" | "faceWidth"> | null | undefined, after: Pick<HeadPosition, "x" | "y" | "faceWidth"> | null | undefined): boolean;
/**
 * Rule heldFrames: a frame is held when no region's R, G or B changed by more than HELD_EPS of its value since the frame
 * before; held frames count in runs of HELD_RUN_FRAMES or more (a camera sending each of its 15 frames twice at 30 fps
 * makes runs of 2, not evidence of an encoder). HELD_MAX_SHARE of a window's frames held makes it not evidence: a camera's
 * own frames hold none, a low-bitrate encoder's windows well above it.
 */
export declare const HELD_EPS = 0.0001;
export declare const HELD_RUN_FRAMES = 4;
export declare const HELD_MAX_SHARE = 0.1;
/** Rule heldFrames: the share of the window's frames (OWN_PULSE_WINDOW_S up to atMs) held in runs (see HELD_EPS). */
export declare function heldFrameShare(samples: readonly (readonly number[])[], atMs: number): number;
export type ResolvedPulseCheckRules = Required<PulseCheckRules>;
export declare const PULSE_CHECK_RULE_NAMES: readonly ["screenLight", "restBand", "moreReadings", "blinkGate", "coherentFusion", "clearWindows", "shortStreak", "steadyLight", "roomLight", "followRecent", "coherentStart", "oneRegion", "headMotion", "driftLine", "slowDouble", "lightTaint", "quickerProof", "keptFollow", "movingFollow", "bridgeGap", "heldFrames", "allPatches", "skinFallback", "fpsCeiling", "tracker", "localSpread", "smallBlinks"];
/**
 * Rule moreReadings (re-lock): how long a proven rate stays the one a new streak may return to. Measured on recorded webcam sessions
 * (lane/sessionbar): 15, 30 and 60 s gave the same shown seconds and wrong rate, so the middle one; about two of the
 * check's 16 s windows.
 */
export declare const RELOCK_MS = 30000;
/**
 * Rule followRecent: how recent the proven number must be, how close the window's rate, how strong the window. Chosen
 * on the received sessions, one score per typed reference (evidence repo tools/decide.mjs, 2026-10-30), anchored on
 * proven numbers only: 3 bpm added seconds at the same error and share over 10 off; 6 bpm added more again (windows 3 to
 * 6 bpm from a proven number within 30 s read 2 bpm from the reference, tools/notagree.mjs) at the same error, and on
 * the lab finger set and its no-pulse copies moved the share over 10 off and the no-pulse numbers by a few tenths.
 * Anchoring on building numbers too failed the lab. -5 dB is BUILDING_MIN_SNR_DB; 6 bpm is OWN_PULSE_AGREE_BPM, the
 * re-lock's own agreement. 60 s, not RELOCK_MS's 30 (test.57): a resting heart stays within the 6 bpm for a minute,
 * and the window must still land there; on the public lab set's held-out half unchanged (shown 52.7%, MAE 2.32), more
 * seconds with a number where a number lapses for longer.
 */
export declare const FOLLOW_MS = 60000;
export declare const FOLLOW_BPM = 6;
export declare const FOLLOW_MIN_SNR_DB = -5;
/**
 * Rule followRecent across a break: the page left (the watch app read on the same phone) resets the check, and the first
 * window then refills for 16 s with nothing shown (106 of about 190 open seconds of one recorded phone run, 2026-10-31,
 * five trips of 26 to 28 s). While it refills, once FOLLOW_RESUME_MIN_S of new data are in, the estimate over the data
 * so far is the same heart when it lands within FOLLOW_BPM of the number proven before the break, that number at most
 * FOLLOW_RESUME_MS old (a 26 to 28 s trip plus the data), at FOLLOW_MIN_SNR_DB with at least FOLLOW_RESUME_REGIONS
 * regions agreeing, and the blink gate open again. Recorded sessions: that phone run 62 to 105 seconds with a number,
 * laptop 48.5 to 49.5 and phone 46.4 to 48.0 per 100 over all files, every reference unchanged; each added second sat a
 * median 1.2 bpm (max 6.5) from the full check's next number; lab unchanged (no breaks).
 */
export declare const FOLLOW_RESUME_MS = 45000;
/**
 * Rule coherentStart: the span (30 s), the agreement (6 bpm, FOLLOW_BPM) and the share (0.5) a new number needs from
 * the window rates of that span. Chosen on a public lab set's tuning half (finger reference): shown 37.5% to 34.7%, over
 * 10 bpm off 6.2% to 4.4%, numbers on no-pulse videos 2.24 to 1.02 per 100 s; then scored once on its held-out half:
 * shown 47.1% to 45.0%, within 5 bpm or 10% 96.5% to 97.3%, over 10 off 2.2% to 1.5%, no-pulse 2.56 to 1.12.
 */
export declare const COHERENT_START_MS = 30000;
export declare const COHERENT_START_BPM = 6;
export declare const COHERENT_START_SHARE = 0.5;
export declare const FOLLOW_RESUME_MIN_S = 6;
export declare const FOLLOW_RESUME_REGIONS = 2;
/**
 * Rule movingFollow: how much weaker a window may be and still follow the number shown last while the head is moving
 * (headMoving): movement adds noise the pulse does not carry, so the same heart reads a few dB weaker. Every received
 * recording of the test page, its rules: seconds with a number per 100 Mac 39.7 to 41.6, laptop 50.0 to 51.0, phone 46.4
 * to 46.9; shown numbers within 5 bpm or 10% of the reference unchanged on the phone (90 of 100) and the Mac, laptop 95
 * to 94. Public lab set, finger reference: tuning half shown 39.9% to 40.9%, MAE 3.22 to 3.10, over 10 off 4.8% to
 * 5.0%; held-out half (scored once) shown 53.7% to 53.8%, no-pulse 2.28 to 2.30 per 100.
 */
export declare const MOVING_FOLLOW_DB = 2;
/**
 * Rule followRecent: the window's rate when it is the same heart as the number shown last (within FOLLOW_BPM, that
 * number at most FOLLOW_MS old, the window at FOLLOW_MIN_SNR_DB or more), else null. `blocked`: a taint, the blink
 * gate or steadyLight withholds it.
 */
export declare function followRate(lastShown: {
    bpm: number;
    t: number;
} | null, timestampMs: number, windowBpm: number | null | undefined, windowSnrDb: number | null | undefined, blocked: boolean): number | null;
/**
 * Rule moreReadings (re-lock): the shortest streak that returns to a proven rate. Two is the fewest windows that can agree with each
 * other; one and two measured alike, three lost most of the shorter gaps on the side webcams (lane/sessionbar).
 */
export declare const RELOCK_STREAK = 2;
/**
 * Rule moreReadings (re-lock): the mean SNR a returning streak needs, a dB under the first proof's bar
 * (OWN_PULSE_MIN_SNR_DB, -3). The gaps after a number are mostly windows just under -3 dB, and a rate proven seconds
 * ago is evidence of its own. Chosen on one set of recorded webcam sessions against a finger reference (-4, -5 and -6
 * tied; the highest taken) and scored once on others: right seconds per 100 rose from 43.1 to 45.8 on a good webcam
 * and 9.8 to 10.5 on weaker ones, within 5 bpm unchanged (95.8%) and made-up seconds on no-pulse copies 5.4 to 6.0 per
 * 100 s.
 */
export declare const RELOCK_MIN_SNR_DB = -4;
/**
 * Rule moreReadings (building): the mean SNR a streak needs before a first proof to show as the building number, two
 * dB under the proof's bar (OWN_PULSE_MIN_SNR_DB, -3). Wearables trade some accuracy for a number nearly always on
 * screen; seated against ECG their mean error runs from about 3.6 bpm (best wrist devices) to 8.0 (a ring), median
 * about 5 (Gielen 2026). Chosen on one set of recorded webcam sessions against a finger reference as the most numbers
 * on screen at a mean error no worse than the ring's, and scored once on others: seconds with a number rose by about
 * a third over three cameras (by half on the two weaker ones) at a mean error of 3.8 bpm against 3.3, while a number
 * showed on about three times as many seconds of block-shuffled no-pulse copies, which the blink gate is for.
 */
export declare const BUILDING_MIN_SNR_DB = -5;
/** Rule moreReadings (re-lock): a not-measured verdict whose streak agrees with a rate proven in the last RELOCK_MS becomes that rate. */
export declare function relockVerdict<V extends {
    verdict: string;
    bpm: number | null;
    snrDb: number | null;
    streak: number;
    path: unknown;
    streakBpm?: number | null;
    streakSnrDb?: number | null;
}>(v: V, lastProven: {
    bpm: number;
    t: number;
} | null, timestampMs: number): V;
/**
 * Rule coherentFusion: the building number's streak (whatever the forehead). With the coherent line, on recorded
 * webcam sessions of two sets of people against a finger reference, three windows gave about a fifth more seconds with a
 * number than today's building streak at a mean error around the wearables' median, and somewhat more numbers on
 * no-pulse copies and under a lamp flickering at a heart-like rate (lane fp52).
 */
export declare const COHERENT_BUILDING_STREAK: number;
/**
 * Rule shortStreak: the building number from 2 agreeing windows. On recorded lab webcam sessions (with
 * coherentFusion, the forehead pool and clearWindows) about a tenth more seconds with a number at an error still inside
 * the wearables' range at rest, and about a third more numbers on no-pulse copies; on real-device recordings more
 * seconds with a number on every device with the error against a typed watch unchanged.
 */
export declare const SHORT_BUILDING_STREAK = 2;
/**
 * Rule steadyLight: the building number waits while its window holds this many light steps or more. On a recorded
 * Android phone session a building number of 51 against a ring's 68 came from 2 windows holding 6 to 8 steps, right after the
 * screen light switched on. Replayed on every received recording and on recorded lab sessions, 3 removed it and the
 * phone's error against typed references fell from 6.6 to 4.0 bpm, at no cost in seconds with a number on the laptop,
 * half a point on the phone and 0.2 on lab webcams, and slightly fewer numbers on no-pulse copies (2.3 to 2.1 per 100);
 * 1 cut numbers on no-pulse copies further (1.7) but cost about 0.7 points of seconds everywhere.
 */
export declare const STEADY_LIGHT_MAX_STEPS = 3;
/** Rule steadyLight: whether a building number may show with this many light steps in its window. */
export declare function steadyLightAllows(windowScreenSteps: number | null | undefined, rules: Pick<ResolvedPulseCheckRules, "steadyLight">): boolean;
/** The building streak under the rules running. */
/** The run of windows the early number counts: the clear windows under rule clearWindows, else every agreeing one. */
export declare function countingStreak(v: {
    streak: number;
    clearStreak?: number;
}, rules: Pick<ResolvedPulseCheckRules, "clearWindows">): number;
export declare function buildingStreak(rules: ResolvedPulseCheckRules): number;
/**
 * Rule moreReadings: the rate a streak may show while no proven rate is shown, or null. Only while nothing withholds
 * the window, and only for a streak at least `minStreak` windows long (OWN_PULSE_STRONG_STREAK, the shortest
 * streak the check ever accepts) whose mean SNR reaches
 * BUILDING_MIN_SNR_DB (two dB under the proof's bar).
 */
export declare function buildingRate(v: {
    verdict: string;
    streak: number;
    streakBpm?: number | null;
    streakSnrDb?: number | null;
    clearStreak?: number;
    clearBpm?: number | null;
    clearSnrDb?: number | null;
}, withheld: boolean, minStreak?: number, 
/** Rule clearWindows: count only the streak's clear windows (clearStreak, clearBpm, clearSnrDb). */
clear?: boolean): number | null;
/** The rate a check's state shows: the proven rate when one is shown, else (rule moreReadings) the building streak's
 * rate, else null. A proven rate whose newest windows no longer back it falls back to the building rate, so a proof
 * (or a re-lock) never shows less than the streak behind it would. */
/**
 * Rule blinkGate: how far the blink score must rise above its own median of the previous BLINK_BASE_MS to start a
 * blink. Set on one set of people at rest at the log midpoint between the largest rise any photo of them reached (a
 * frozen copy and a hand-held photo of each) and the 5th percentile of their real blink rises, then held out on
 * people it was not set on: no photo passed, and everyone blinked (evidence repo lane/liveness). A fixed bar failed:
 * a photo caught with half-shut eyes shakes across it.
 */
export declare const BLINK_RISE = 0.1574;
/** Rule blinkGate: the window whose median is the eyes' own open level. */
export declare const BLINK_BASE_MS = 2000;
/**
 * Rule blinkGate: how long a rate the gate withheld may still show once the eyes blink, a third of the window
 * (OWN_PULSE_WINDOW_S), so it still describes most of the window the check is reading.
 */
export declare const BLINK_HOLD_MS = 5000;
/** Rule blinkGate: a blink ends within this long (a real blink lasts about 100 to 400 ms, Caffier 2003). Rule smallBlinks lifts it. */
export declare const BLINK_MAX_MS = 500;
/**
 * Rule blinkGate, small blinks added up (evidence repo SPEC-LIVE-1 T5): a blink-shaped rise smaller than BLINK_RISE still
 * counts, as min(1, rise / BLINK_RISE) ^ BLINK_SMALL_POWER, and the eyes have blinked once the rises of the last
 * BLINK_SMALL_WINDOW_MS add up to 1. A rise counts from max(BLINK_SMALL_FLOOR, BLINK_SMALL_K x the 2 s score noise), at most
 * BLINK_RISE, so one blink of today's size is 1 alone. A face seen from below starts half shut and blinks small, its rises
 * just under BLINK_RISE, so with one bar it never opens; added up, its small blinks open the gate. Photos stay shut at every
 * score rate tested (the numbers are in the evidence repo, SPEC-LIVE-1 T5).
 */
export declare const BLINK_SMALL_FLOOR = 0.07;
export declare const BLINK_SMALL_K = 3;
export declare const BLINK_SMALL_POWER = 4;
export declare const BLINK_SMALL_WINDOW_MS = 30000;
/**
 * Rule blinkGate: a blink detector over blink scores in time order. Feed every frame's score; `seen` turns true once a
 * score rises BLINK_RISE above the median of the previous BLINK_BASE_MS and falls back under that level plus BLINK_RISE
 * within BLINK_MAX_MS. Needs half of BLINK_BASE_MS covered before it judges (about 1 s at 30 frames a second).
 * With rule smallBlinks (off unless true, an test switch an app turns on for a trial): no BLINK_MAX_MS cap on the closure, so a slow blink counts
 * and eyes that stay shut still never fall back, and the gate also opens once the small blinks of the last
 * BLINK_SMALL_WINDOW_MS add up (`riseSum` reaches 1). Its held-out lab check failed on photos (evidence repo SPEC-LIVE-1).
 */
export declare class BlinkDetector {
    readonly smallBlinks: boolean;
    private scores;
    private start;
    /** The small-blink rise under way: its 2 s median, the bar it crossed and its largest rise so far. */
    private small;
    /** The rises of the last BLINK_SMALL_WINDOW_MS: [time it fell back, largest rise]. */
    private rises;
    seen: boolean;
    /** smallBlinks (rule smallBlinks, off unless true): no BLINK_MAX_MS cap, and small blinks added up. Off: the rule as before it. */
    constructor(smallBlinks?: boolean);
    /** The rises of the last BLINK_SMALL_WINDOW_MS added up, min(1, rise / BLINK_RISE) ^ BLINK_SMALL_POWER each. */
    get riseSum(): number;
    push(t: number, score: number): void;
    /** The blink rule before smallBlinks (test.66), unchanged: one rise of BLINK_RISE that falls back within BLINK_MAX_MS. */
    private pushCapped;
    /**
     * S8 F30: whether the eyes can be seen at all at t: at least BLINK_BASE_MS / BLINK_MAX_MS (4) scores lie in
     * (t - BLINK_BASE_MS, t]. A blink is a rise and a fall within BLINK_MAX_MS, so a sampler slower than one score per
     * BLINK_MAX_MS cannot hold both edges: below this rate the detector is blind, never "no blink". No new constant.
     */
    observable(t: number): boolean;
    reset(): void;
}
/** S8 T20: the blink gate's own record for the self-check (seconds of frames since the check started, all faces). */
export type BlinkCheck = {
    /** Blink scores handed over. */
    scores: number;
    /** Scores a second of frames with a face. */
    perS: number;
    /** Seconds the detector could see the eyes (observable). */
    observableS: number;
    /** Seconds the gate stood down: rule on, no blink seen, the eyes not observable (the rate shows, F30). */
    standDownS: number;
    /** Seconds from the first frame to the first blink seen, or null. */
    firstSeenS: number | null;
};
/**
 * Why a state shows no rate, the check's first blocking cause in a fixed priority (spec SPEC-reading-state.md in the
 * testbed, section 4), so an app's one instruction comes from what the check itself saw: no face, a flickering light
 * (wall, room, screen or face-flicker rule), the head moving at the rate, no rate in the window (colour damaged and
 * the wall too dim for the backup method), a window under the SNR bar, a signal over the bar whose regions do not yet
 * agree, the blink gate waiting, or shown. `faceInView`: the app's own face tracking this second.
 */
export type PulseCheckCause = "noFace" | "lightFlicker" | "collecting" | "noRate" | "weakSignal" | "agreeing" | "waitingForBlink" | "headMotion" | "shown";
export declare function pulseCheckCause(state: PulseCheckState, faceInView: boolean): PulseCheckCause;
/**
 * Whether the check's latest window found the camera's colour damaged, by its own measure: read by the
 * damaged-colour method, or colour damage at its switch (OWN_PULSE_COLOUR_SWITCH). An app names light (white light,
 * a night-light filter) as the fix for a weak signal only then, or when the face is measurably dark.
 */
export declare function pulseCheckColourDamaged(state: PulseCheckState): boolean;
/**
 * The streak the running rules need before a rate shows: the proof's OWN_PULSE_STREAK, or with moreReadings its
 * building bar OWN_PULSE_STRONG_STREAK, and RELOCK_STREAK while re-lock is open (`state.relockOpen`). An app's
 * progress toward a number counts toward this, never toward a fixed 8.
 */
export declare function streakNeeded(rules: ResolvedPulseCheckRules, relockOpen: boolean): number;
/**
 * How close the check is to a number, 0 to 1, for a progress ring every app draws the same way: the first window filling
 * (0 to 0.5), then the counting streak toward the windows the rules need (0.5 to 1); 0.95 when the count is complete but
 * a rule still holds the number, 1 with a number shown. It follows the check both ways: held at its best it read as nearly
 * there while the check had slipped (a tester saw it stuck short of full for about 10 s).
 */
export declare function pulseProgress(state: PulseCheckState, rules: ResolvedPulseCheckRules): number;
export declare function shownPulseBpm(state: {
    verdict: string;
    bpm: number | null;
    buildingBpm?: number | null;
    followBpm?: number | null;
    startGated?: boolean;
}): number | null;
/** Every rule resolved to true or false; left out means on. */
export declare function resolvePulseCheckRules(rules?: PulseCheckRules | null): ResolvedPulseCheckRules;
/**
 * Face-mesh landmarks on bone, not on skin that moves with expression: nose bridge and tip, forehead,
 * chin, outer eye corners, cheekbones (MediaPipe face mesh indices).
 */
export declare const HEAD_LANDMARKS: readonly number[];
/** The head this frame, as the headMotion rule reads it (headCentre). */
export type HeadPosition = {
    /** The centre of HEAD_LANDMARKS, in pixels. */
    x: number;
    y: number;
    /** The face's width in pixels, cheekbone to cheekbone: a movement is judged by its size against it. */
    faceWidth: number;
    /**
     * The inner-lip gap (face mesh 13 to 14) as a share of faceWidth: how open the mouth is. Recorded only, for an
     * app's talking step (a guided test confirms the tester talked); no rule of this check reads it.
     */
    mouthOpen?: number;
    /**
     * Head angles in degrees from the mesh's own depth (z), recorded only, for an app's pose steps (a guided test
     * confirms the tester turned or looked down); no rule of this check reads them. Yaw: the cheekbone line's angle in
     * the x-z plane; pitch: the forehead-to-chin line's angle in the y-z plane; roll: the cheekbone line's angle in the
     * image. Absolute values carry the mesh's own bias, so an app compares them against the same person's straight-on
     * step, never against a fixed number. Absent when the mesh gives no depth.
     */
    yawDeg?: number;
    pitchDeg?: number;
    rollDeg?: number;
    /**
     * How closed the eyes are, 0 open to 1 shut: the mean of the face landmarker's eyeBlinkLeft and eyeBlinkRight
     * scores (eyeBlink). Recorded only, so a liveness test (a photo does not blink) can be built and scored offline on
     * real recordings; no rule of this check reads it. Absent when the landmarker gave no blink scores.
     */
    blink?: number;
};
/** The mean of the eyeBlinkLeft and eyeBlinkRight scores, or null when either is missing (HeadPosition.blink). */
export declare function eyeBlink(blendshapes: readonly {
    categoryName: string;
    score: number;
}[] | null | undefined): number | null;
/**
 * Yaw, pitch and roll in degrees from three mesh lines (headCentre). MediaPipe gives z on roughly the scale of x
 * (normalised by the image width), so z is scaled by the width. Null when any point lacks a finite z.
 */
export declare function headAngles(points: readonly {
    x: number;
    y: number;
    z?: number;
}[], width: number, height: number): {
    yawDeg: number;
    pitchDeg: number;
    rollDeg: number;
} | null;
/**
 * The head's position this frame: the centre of HEAD_LANDMARKS in pixels, and the face's width
 * (cheekbone to cheekbone, in pixels), or null if the mesh lacks a landmark or the frame has no size.
 */
export declare function headCentre(points: readonly {
    x: number;
    y: number;
    z?: number;
}[], width: number, height: number): HeadPosition | null;
/** One frame of the head as the check keeps it: [time ms, x, y, face width], pixels (headCentre). */
export type { HeadRow } from "./headMotion.js";
import type { HeadRow } from "./headMotion.js";
export declare function wallLine(wall: [number, number, number, number][], atMs: number, bandEdge?: boolean): {
    bpm: number;
    snrDb: number;
} | null;
/**
 * Whether the wall carries `bpm` the way a light would: the strongest line (band floor up) of its
 * BRIGHTNESS (R + G + B), within OWN_PULSE_AGREE_BPM of the rate or of a LIGHT_FAMILY multiple of it,
 * and WALL_MIN_SNR_DB above its
 * noise. Brightness, not colour: a lamp scales a grey wall's R, G and B alike, which is exactly
 * the change the colour method cancels; and a heartbeat never changes a wall's brightness.
 */
export declare function wallCarries(wall: [number, number, number, number][], atMs: number, bpm: number, rules?: ResolvedPulseCheckRules): boolean;
/**
 * The room's own bar for rule roomLight. A room has no pulse, so its line only has to clear the room's own noise, not
 * the wall's bar: the bar sits at the room line's noise level on recorded captures without a lamp, so the room vetoes
 * a face rate only when it plainly carries a light at that rate.
 *
 * Value chosen by measurement on recorded captures without a lamp, checked on captures with one.
 */
export declare const ROOM_MIN_SNR_DB = 2.458;
/** Whether the room's line carries the face's rate (rule roomLight): within OWN_PULSE_AGREE_BPM, at or over ROOM_MIN_SNR_DB. */
export declare function roomCarries(line: {
    bpm: number;
    snrDb: number;
} | null, bpm: number): boolean;
/** Equal steps in one window that make it not evidence: the most that left real captures' readings unchanged. */
export declare const SCREEN_STEPS_PER_WINDOW = 10;
/**
 * A step counts only if its new level holds: within SCREEN_LEVEL_HOLD_MS no region gives back
 * SCREEN_LEVEL_REVERSAL of it. A screen or a switched light moves the face to a new level that stays
 * (200 ms or more on the generated screens); mains flicker filmed with uneven frame drops moves every
 * region together too, but reverses on the next kept frame, so it is not a screen and a pulse under it
 * is still read.
 */
export declare const SCREEN_LEVEL_HOLD_MS = 100;
export declare const SCREEN_LEVEL_REVERSAL = 0.5;
export declare function levelHolds(samples: readonly (readonly number[])[], k: number): boolean;
/** Whether the change from sample `a` to sample `b` is one light stepping on all three regions alike. */
export declare function equalLightStep(a: readonly number[], b: readonly number[]): boolean;
/** Equal light steps in the OWN_PULSE_WINDOW_S window ending at `atMs`. */
export declare function screenSteps(samples: readonly (readonly number[])[], atMs: number): number;
/**
 * A proven rate handed from one check to the next across a camera restart (the camera ended while the page was hidden,
 * a lower resolution, a switch to another camera): the rate and the wall-clock time (Date.now) it was last proven. The
 * new camera's frames run on a new clock, so the time is on the wall clock. Read with resumePoint, given back with
 * createRppgSession's pulseCheckResume; the new check uses it as followRecent uses a break that kept the camera.
 */
export type PulseCheckResume = {
    bpm: number;
    atEpochMs: number;
    /**
     * How old the rate may be and still open the confirmation, FOLLOW_RESUME_MS unless set. An app may hand over the
     * person's last reading from earlier the same day with a longer limit: the rate only gates (the number shown is the
     * face's own window, within FOLLOW_BPM of it), so a rate that no longer fits simply opens nothing.
     */
    maxAgeMs?: number;
};
export declare class PulseCheck {
    constructor(opts?: {
        rules?: PulseCheckRules;
        /** The rate proven by the check before a camera restart (resumePoint of that check). */
        resumeFrom?: PulseCheckResume | null;
        /** The wall clock, Date.now unless a test sets it. */
        now?: () => number;
        /** For replay only: a hand-over already placed on the recording's frame clock (PulseCheckRecording.resume). */
        resumeAt?: {
            bpm: number;
            t: number;
            maxAgeMs?: number;
        } | null;
        /**
         * Rule tracker: the person's own usual rate (lastRate.ts readPersonalRate), the filter's prior whenever it starts
         * with nothing recent from this face (pulseTracker.ts TRACKER_PRIOR_*). Null or left out: a hand-over older than
         * a short break serves instead, else none.
         */
        personalRate?: number | null;
        /** Rule tracker: the person's own spread around personalRate (readPersonalPrior), or null for TRACKER_PRIOR_SD_BPM. */
        personalSpread?: number | null;
    });
    private readonly now;
    /** A hand-over not yet placed on this check's frame clock (placed at the first frame). */
    private resumeFrom;
    /** The wall-clock time of followKept, for resumePoint. */
    private keptEpochMs;
    /** How old followKept may be for the break rule: FOLLOW_RESUME_MS, or a hand-over's own maxAgeMs until a proof here. */
    private keptMaxAgeMs;
    /** The hand-over as placed on this check's frame clock, kept for the recording; null when none was given. */
    resumeSeed: {
        bpm: number;
        t: number;
        maxAgeMs?: number;
    } | null;
    /** A hand-over was given and no frame has placed it yet. */
    get resumePending(): boolean;
    /**
     * Green over red and blue over red of the three face regions over the last `windowMs` of frames, for telling a warm
     * screen filter from a dark picture (PulseGuide); null without frames.
     */
    faceColour(windowMs?: number): {
        greenOverRed: number;
        blueOverRed: number;
    } | null;
    /** The head rows of the last `windowMs` (time, x, y, face width), for the guide's movement measure. */
    headRows(windowMs: number): readonly HeadRow[];
    /** The rate to hand to the check after a camera restart: the last proven rate and when, or null before one. */
    resumePoint(): PulseCheckResume | null;
    /** Which light rules this check runs (see PulseCheckRules); fixed, except switchToTracker turns two on. */
    get rules(): ResolvedPulseCheckRules;
    private rulesNow;
    /**
     * Session option slowSwitch (slowSwitch.ts): from the next frame on, the check runs the tracker on the face patches
     * (SLOW_SWITCH_RULES), as if it had started with them; the evidence it holds is kept. One way.
     */
    switchToTracker(): void;
    /** The least wall against the face for green minus the wall: any wall seen (rule darkWall deleted 2026-10-30). */
    private get swapMinWall();
    private samples;
    /** Rule allPatches: each frame's face patches as colour means (PatchSample), kept as long as the samples. */
    private patchRows;
    private wall;
    /** The room (roomFromFrame) as handed over, for rule roomLight, kept as long as the wall. */
    private room;
    private head;
    /** A head argument (a position or null) has reached push since the last reset: the movement is judged. */
    private headHandedOver;
    private history;
    private held;
    /** Rule blinkGate: the blinks seen since the face appeared. */
    private blinks;
    /** S8 T20: the gate's record across faces (never reset): frames, scores, observable and stand-down time. */
    private blinkTally;
    /** S8 F30: the blink gate is in force only while its own detector can see the eyes. */
    private get blinkGateInForce();
    private lastBlinkT;
    /** Rule moreReadings (re-lock): the latest proven rate and when it was proven, or null. */
    private lastProven;
    /** Rule followRecent across a break: the last proven number, kept through a reset (FOLLOW_RESUME_MS). */
    private followKept;
    /** Rule followRecent: the last number the check proved, with its time. */
    private lastShown;
    /** Rule keptFollow: a blink was seen before the break that reset the check (cleared by every other reset). */
    private blinkCarried;
    /** Rule blinkGate: the latest rate the gate withheld, and when; shown once when the gate opens (BLINK_HOLD_MS). */
    private gateHeld;
    /** The newest in-band follower value, or null (the state's followerBpm). */
    private followerBpm;
    private lastEvalMs;
    private lostSinceMs;
    /** The first frame since the check started or last reset (a face in view since then), for the reading's engine tier. */
    private faceSinceMs;
    private lastFrameMs;
    private wallTally;
    private state;
    /**
     * Whether a caller should compute push's diagnostics: when rule roomLight needs the room, and always in a
     * RecordingPulseCheck, which keeps them. Otherwise they are skipped, at no cost.
     */
    get wantsDiagnostics(): boolean;
    /**
     * Rule blinkGate is satisfied: a blink has been seen since the face appeared, or the rule is off. The face frame
     * source reuses a still face's landmarks for longer only then, so the gate is never starved of blink samples.
     */
    get blinkGateOpen(): boolean;
    /** Whether a caller should compute the 115 face patches for push's diagnostics: only a recording built to keep them. */
    get wantsFacePatches(): boolean;
    /**
     * One frame: mean RGB of forehead, left cheek and right cheek, at the frame's timestamp,
     * and optionally the mean RGB of a patch of wall beside the face (see the wall check), on one
     * continuous scale across patches (WallTracker).
     */
    push(timestampMs: number, regions: readonly Rgb[], wall?: Rgb, wallMiss?: WallMiss, 
    /**
     * The head this frame (headCentre), for the headMotion rule; null when the face mesh found no
     * head this frame (a window it leaves uncovered is then not evidence). Leave it out on every
     * frame when the frames carry no face mesh: the movement is then not checked.
     */
    head?: HeadPosition | null, 
    /**
     * The same wall as the camera read it this frame, before WallTracker's rescaling (its `raw`):
     * rule darkWall judges the wall's brightness on it. Leave it out when `wall` is read from one
     * patch and never rescaled; `wall` is then taken as read.
     */
    wallRaw?: Rgb, 
    /** Recorded (RecordingPulseCheck); the check reads only `room`, and only under rule roomLight. */
    diag?: PulseCheckFrameDiag): void;
    /** The reading of this evaluation (pulseReading.ts), from the window it read and the flags the rules raised. */
    private setReading;
    /** How long a face has been in view (frames since the check started or last reset), ms, at the newest frame; 0 with none. */
    faceInViewMs(): number;
    /**
     * The reading the session reports (SPEC-R7 chain, links 1 to 3; the first that exists): 1, the latest evaluation's, or with
     * no line the engine's own rate (tier 0) once a face has been in view READING_FALLBACK_S, or the window's strongest peak from
     * READING_FIRST_S of frames; 2, the argmax of whatever spectrum exists (strongestPeakBpm from READING_ARGMAX_MIN_FRAMES frames
     * over READING_ARGMAX_MIN_SPAN_S, source "argmax"); 3, the person's own rate (personalRate, readPersonalPrior, source "prior"),
     * only with no usable samples at all (never a generic number). With rule tracker on and a personal
     * rate (the kinds where the personal prior is on), the peak and the argmax are weighted by that prior. All of 2 and 3 are
     * tier 0. Null only before any frame reached the check, or with none of them.
     */
    readingWith(engineBpm: number | null | undefined): PulseReading | null;
    /**
     * The highest rate the last 16 s of frames resolve when they run under 6 fps (30 f - 30 / 16 bpm, f = 1 / the median frame
     * interval), or null at 6 fps and up (the engine's rate is not capped there). The engine's rate above it is no reading.
     */
    frameCapBpm(): number | null;
    /** Rule tracker: the one-model tracker (pulseTracker.ts). */
    private tracker;
    /** Rule tracker: a reset (or a resume point) happened; seed the filter from followKept at the next window. */
    private trackerSeedPending;
    /** Rule tracker: the person's own rate as handed in (constructor personalRate), or null. */
    readonly personalRate: number | null;
    /** Rule tracker: the person's own spread, or null. */
    readonly personalSpread: number | null;
    /** Rule tracker: one window into the tracker, and the shown number from it alone (replaces the streak's decision). */
    private trackerDecides;
    /** Rule coherentStart: the window rates of the last COHERENT_START_MS, and when a number last went out. Kept through a reset. */
    private startHist;
    private lastOutMs;
    /** Rule coherentStart (see the rule): marks startGated on a new number the recent window rates do not back. */
    private gateStart;
    /** Consecutive evaluations in which the newest OWN_PULSE_SUPPORT_S seconds did not carry the proven rate. */
    private unsupported;
    /**
     * The rate to show once one is proven: the line in the newest OWN_PULSE_SUPPORT_S seconds when it sits
     * within OWN_PULSE_TRACK_BPM of the proven rate, else the proven rate, and nothing once the newest
     * window has not carried it for OWN_PULSE_SUPPORT_MISS evaluations in a row. The proof itself
     * (this.held, the verdict, the hold) is unchanged.
     */
    private shownRate;
    /** A frame in which no face (no forehead and cheeks) was found. */
    faceLost(timestampMs: number): void;
    getState(): PulseCheckState;
    /**
     * How many times the check has judged a window (about once a second while frames arrive), counting
     * from its creation; a reset does not clear it. A replay reads it to know which pushes produced a new
     * state. Nothing in the check reads it.
     */
    get evaluations(): number;
    private evaluationCount;
    /** S8 T20: time each frame (capped at FACE_GONE_MS) to observable or stood down. */
    private tallyBlink;
    /** S8 T20: the blink gate's record (BlinkCheck), for the session's self-check. */
    blinkCheck(): BlinkCheck;
    reset(): void;
}
/**
 * How far the wall patch sits from the face's points, as a share of the face's width, tried in
 * this order. 0.15 clears hair on a face seen from the front. A side camera sees a turned head,
 * whose cheek, ear and neck reach well past the points, so the farther distances find wall
 * where the nearest patch is all skin.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const WALL_GAPS: readonly [0.15, 0.4, 0.7, 1];
/**
 * The wall beside the face: the first of WALL_GAPS whose patch is mostly not skin, starting from
 * `preferIndex` (the distance that worked last frame), so the wall stays one patch while it can
 * and its brightness does not step between patches. Null when every distance shows skin.
 */
export declare function wallBesideFace(points: readonly {
    x: number;
    y: number;
}[], frame: Frame, preferIndex: number): {
    rgb: Rgb;
    gapIndex: number;
    patch: WallPatchDiag;
} | null;
/**
 * The wall beside the face as ONE signal, although the patch it is read from may move between
 * the distances in WALL_GAPS from frame to frame. Two patches of wall differ in brightness (one
 * nearer a window, one in shadow), so a raw switch between them is a step in the wall's
 * brightness, and a step puts power at every rate: it hides a lamp's rhythm from the wall check
 * and corrupts green minus the wall. So when the patch changes, the new patch is scaled to start
 * exactly where the old one left off, and that scale is kept while it stays: a lamp's swing,
 * shared by every patch, passes through unchanged. The wall's rhythm checks are blind to its
 * absolute level (the wall check judges a signal-to-noise ratio, green minus the wall a least-
 * squares share of normalised signals), so the rescaled wall serves them. Its brightness is not
 * kept: after a switch the carried-on level is the old patch's, not what the camera sees, so the
 * tracker also hands back each patch as read (`raw`), which rule darkWall judges.
 */
export declare class WallTracker {
    private gapIndex;
    private current;
    private gain;
    private last;
    /** The wall this frame on one continuous scale, and as read (see track), or null when none was found. */
    next(points: readonly {
        x: number;
        y: number;
    }[], frame: Frame): {
        rgb: Rgb;
        raw: Rgb;
        gapIndex: number;
        patch?: WallPatchDiag;
    } | null;
    /**
     * Patch `gapIndex` read as `rgb`: `rgb` on one continuous scale (continuous), for the wall's
     * rhythm, and `raw`, the patch as read, for its brightness. PulseCheck.push takes both.
     */
    track(gapIndex: number, rgb: Rgb): {
        rgb: Rgb;
        raw: Rgb;
        gapIndex: number;
    };
    /** `rgb` from patch `gapIndex`, rescaled at a change of patch so the signal does not step. */
    continuous(gapIndex: number, rgb: Rgb): Rgb;
}
/** One upper corner of the room: mean RGB (0..1, to 7 decimals) of its non-skin pixels, and how many it averaged. */
export type RoomCorner = {
    rgb: Rgb;
    n: number;
};
/** The room, each upper corner on its own: a face reaching one corner changes only that corner's pixel set. */
export type RoomCorners = {
    left: RoomCorner | null;
    right: RoomCorner | null;
};
/**
 * What a recording keeps beside each frame's inputs (lane/wallroom). Rule roomLight (off by default) reads the room;
 * replay feeds the recorded room to it. The patch is recorded only.
 */
export type PulseCheckFrameDiag = {
    room?: RoomCorners | null;
    patch?: WallPatchDiag | null;
    /**
     * Switch foreheadPool: the forehead box the pool replaced this frame (the region the check would have read without
     * the pool), recorded only, so a recording can be replayed both ways on the same seconds. Absent without the pool.
     */
    foreheadBox?: Rgb | null;
    /**
     * Session switch light: the face's light (lightLevel.ts) this frame, the level asked for and the level the app said it
     * rendered, recorded only. Absent without the switch.
     */
    light?: {
        face: {
            luma: number;
            redClip: number;
        } | null;
        wanted: number;
        applied: number;
    } | null;
    /**
     * The 115 skin patches (facePatches.ts) this frame, only when the check keeps them (`wantsFacePatches`), recorded
     * only; null when the frame had no mesh.
     */
    facePatches?: FacePatches | null;
};
/** The wall patch as read this frame, for the recording only: x, y, w, h in pixels and how many non-skin pixels it averaged. */
export type WallPatchDiag = [number, number, number, number, number];
/** The room as one signal: the corners' pixel-weighted mean, or the one corner there is, or null. */
export declare function combineRoom(room: RoomCorners | null | undefined): Rgb | null;
/** Share of the frame's width and height each upper-corner patch of the room spans (roomFromFrame). */
export declare const ROOM_CORNER_SHARE = 0.2;
/** How far clear of the face box, as a share of the face's width, a room pixel must lie (roomFromFrame). */
export declare const ROOM_FACE_CLEAR = 0.5;
/**
 * roomFromFrame reads every ROOM_STRIDE-th pixel across and down. Measured (lane/wallroom, real frames with a 1% lamp,
 * dark, after VP9): the lamp's line against its noise was 95.6 reading every pixel, 77.6 at 2, 67.5 at 3, 62.6 at 4;
 * the room's noise is mostly shared between pixels, so a quarter of the pixels keeps 81% of it at a quarter of the
 * cost (an independent review measured the full read at about 1 to 3 ms a frame on a mid-range phone).
 */
export declare const ROOM_STRIDE = 2;
/**
 * The room: for each of the frame's two upper corners (each ROOM_CORNER_SHARE of the width and height), the mean RGB
 * (0..1, to 7 decimals) of its non-skin pixels, leaving out every pixel within ROOM_FACE_CLEAR face widths of the face
 * box, with how many pixels it averaged; a corner is null under 25 qualifying pixels or a tenth of those looked at, and
 * the whole is null when both are. Reads every ROOM_STRIDE-th pixel. The corners are kept apart because the face box
 * follows the mesh every frame: when a face reaches a corner, that corner's pixel set changes and its level can step,
 * while the other corner stays a constant set. Rule roomLight (off by default) reads it, combined (combineRoom).
 */
export declare function roomFromFrame(frame: Frame, points: readonly {
    x: number;
    y: number;
}[] | null | undefined): RoomCorners | null;
/**
 * Why wallBesideFace found nothing: "no-room" when no distance leaves a patch inside the frame
 * (the face fills it), otherwise "skin" (every patch looked like skin: an ear or neck, or a
 * beige or wooden wall, or warm light making the wall skin-coloured).
 */
export declare function wallMissReason(points: readonly {
    x: number;
    y: number;
}[], width: number, height: number): WallMiss;
/**
 * A patch of wall beside the face for the wall check, in pixels, or null when there is no
 * room for one (a face that fills the frame). At cheek height (the middle third of the face),
 * a quarter of the face wide, `gap` of the face's width clear of its edge (WALL_GAPS), on
 * whichever side has more room. The face's edges are taken at the 5th and 95th percentile of
 * the points across and the 3rd and 97th down, so a single stray point cannot move the patch.
 */
export declare function wallPatchFromLandmarks(points: readonly {
    x: number;
    y: number;
}[], width: number, height: number, gap?: number): {
    x: number;
    y: number;
    w: number;
    h: number;
} | null;
//# sourceMappingURL=pulseCheck.d.ts.map