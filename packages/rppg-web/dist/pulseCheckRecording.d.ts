/**
 * The pulse check's inputs, recorded (`createRppgSession({ recordPulseCheckInputs: true })`), and
 * their replay (`replayPulseCheck`).
 *
 * Why: a rule of the check (such as the four dim-light candidates in PulseCheckRules) can only be
 * judged against a reference sensor on the seconds it ran. An app that saves only the number it
 * showed cannot say what a rule that was off would have shown. This keeps exactly what the check
 * was handed, in order, and the session's own reads of it, so any rule setting can be replayed
 * offline on the same seconds, through the same PulseCheck code.
 *
 * What it keeps, as events in the order they happened (PulseCheckInputEvent):
 * - every `push`: the frame's time, the colour of each face region handed over (forehead, left
 *   cheek, right cheek), the wall beside the face (on the tracker's continuous scale) and the same
 *   wall as the camera read it, why no wall was found, and the head's position (or that the face
 *   mesh found none, or that none was handed over);
 * - every `faceLost` (a frame with no forehead and cheeks);
 * - the session's slow-device switch (slowSwitch.ts), when it happened, so a replay switches at the same frame;
 * - every `getMetrics()` read of the session: the rate it showed, and the session's own reason for
 *   showing none whatever the check held ("no_face", "no_frames", "processor_failed").
 *
 * It changes nothing: it reads the arguments and then calls the check exactly as before. With the
 * option off the session builds a plain PulseCheck and none of this code runs.
 *
 * Memory is bounded: the newest `seconds` (PULSE_CHECK_RECORDING_SECONDS by default) are kept, and
 * at most PULSE_CHECK_RECORDING_EVENTS_PER_SECOND events per second of that, in a ring buffer.
 * Measured (Node 22, frames with wall, raw wall and head, one read per frame, 30 a second): 5 minutes
 * is 18,000 events, about 7 MB held and 3.6 MB as JSON; a longer session stays at that. `dropped`
 * counts events let go from the start.
 *
 * Exactness: a replay with the recording's own rules gives back every state and every shown number
 * of the live session, provided nothing was dropped (`dropped: 0`). A recording that let its start
 * go replays as a check that began at its first kept event; its first numbers can then differ from
 * what was shown, until the check's memory of the earlier frames would have run out.
 */
import type { PulseReading } from "./pulseReading.js";
import { type HeadPosition, type PulseCheckFrameDiag, PulseCheck, type PulseCheckResume, type PulseCheckRules, type PulseCheckState, type ResolvedPulseCheckRules, type WallMiss } from "./pulseCheck.js";
type Rgb = {
    r: number;
    g: number;
    b: number;
};
/** The `format` field of every recording. */
export declare const PULSE_CHECK_RECORDING_FORMAT = "rppg-web/pulse-check-inputs";
/** The `version` field: raised whenever the meaning of a field changes. A replay refuses other versions. */
export declare const PULSE_CHECK_RECORDING_VERSION = 1;
/** How many seconds a recording keeps by default: the newest 5 minutes. */
export declare const PULSE_CHECK_RECORDING_SECONDS = 300;
/**
 * The most events kept per second of `seconds`: a 60 frames a second camera with one session read
 * per frame. A faster stream keeps fewer seconds rather than more memory.
 */
export declare const PULSE_CHECK_RECORDING_EVENTS_PER_SECOND = 120;
/** [r, g, b] as handed to the check. */
export type PulseCheckRgb = [number, number, number];
/** Why a session read showed no rate whatever the check held; null when the read is the check's. */
export type PulseCheckReadReason = "no_face" | "no_frames" | "processor_failed" | null;
/**
 * One event. Field `[1]` is always a time in ms on the frames' clock (for "o" and "r", the highest
 * frame time seen before it, which after a clock that stepped back is not the newest frame's; null
 * before any).
 *
 * - `["f", t, regions, wall, wallRaw, wallMiss, head]`: a `push`. `regions`: every region handed
 *   over, normally three. `wall`: the wall beside the face, or null when none was handed over.
 *   `wallRaw`: the wall as the camera read it, or null when not handed over. `wallMiss`: why no
 *   wall was found ("no-room", "skin"), or null. `head`: `[x, y, faceWidth]` (pixels), plus a fourth number,
 *   mouthOpen (share of face width), when the mesh gave the lips (from test.28), and from test.41 three more,
 *   yaw, pitch and roll in degrees (mouthOpen then written as null when absent), from the next build an eighth,
 *   the blink score (HeadPosition.blink, 0 open to 1 shut; absent fields before it null), `null` when
 *   the face mesh found no head that frame, or `false` when no head was handed over at all.
 *   From test.42 two more: the room (the frame's upper corners clear of the face, roomFromFrame;
 *   from test.44 [left, right], each [r, g, b, pixels] or null; test.42 and test.43 wrote one
 *   [r, g, b, pixels]), which rule roomLight reads, and the wall patch ([x, y, w, h, pixels]),
 *   recorded only; each null when none.
 * - `["l", t]`: a `faceLost`.
 * - `["s", t]`: from test.65, `switchToTracker` (session option slowSwitch): the check runs SLOW_SWITCH_RULES from here.
 *   The recording's `rules` are then the ones it started with.
 * - `["o", t, bpm]`: written only by builds before 0.15.0-test.25 (the removed agreement path); replay skips it.
 * - `["r", t, bpm, reason]`: a session `getMetrics()` read: the rate it showed (or null) and the
 *   session's own reason for showing none (PulseCheckReadReason). From 0.16, a 5th element: the engine's own rate at
 *   the read (or null), which the reading's tier 0 shows; a file without it replays with no tier 0.
 */
export type PulseCheckInputEvent = [
    "f",
    number,
    PulseCheckRgb[],
    PulseCheckRgb | null,
    PulseCheckRgb | null,
    WallMiss | null,
    [
        number,
        number,
        number
    ] | [number, number, number, number] | [number, number, number, number | null, number, number | null, number | null] | [number, number, number, number | null, number | null, number | null, number | null, number] | null | false,
    ([number, number, number, number] | [[number, number, number, number] | null, [number, number, number, number] | null] | null)?,
    ([number, number, number, number, number] | null)?,
    (PulseCheckRgb | null)?,
    [
        number | null,
        number | null,
        number,
        number
    ]?,
    (number[] | null)?
] | ["l", number] | ["s", number | null] | ["o", number | null, number | null] | ["r", number | null, number | null, PulseCheckReadReason] | ["r", number | null, number | null, PulseCheckReadReason, number | null];
/** A recording: what one session's pulse check was fed, with what it needs to be replayed. */
export type PulseCheckRecording = {
    format: typeof PULSE_CHECK_RECORDING_FORMAT;
    version: typeof PULSE_CHECK_RECORDING_VERSION;
    /** The build that made it (RPPG_WEB_BUILD_VERSION). */
    build: string;
    /** The rules the live check ran (every rule named); with an "s" event, the ones it ran until then. */
    rules: ResolvedPulseCheckRules;
    /** Written only by builds before 0.15.0-test.25 (the removed agreement path); ignored. */
    agreement?: boolean;
    /** The most seconds this recording keeps. */
    seconds: number;
    /** Only in a recording made with facePatches: the patch layout of event field [11] (FACE_PATCH_LAYOUT_ID). */
    facePatchLayout?: string;
    /** Only after a camera restart with pulseCheckResume: the rate handed over, on this recording's frame clock. */
    resume?: {
        bpm: number;
        t: number;
        maxAgeMs?: number;
    };
    /** Only when the session handed in the person's own rate (PulseCheck personalRate): that rate. */
    prior?: number;
    /** With prior, when the session handed in the person's own spread too. */
    priorSd?: number;
    /** Events let go from the start to stay within the bound; 0 means everything since the check was made. */
    dropped: number;
    events: PulseCheckInputEvent[];
};
/**
 * A PulseCheck that also keeps what it is fed (see the file comment). createRppgSession builds one
 * when `recordPulseCheckInputs` is set; an app that builds its own DemoRunner and RppgSession can
 * pass one as their check.
 */
export declare class RecordingPulseCheck extends PulseCheck {
    private readonly recSeconds;
    private readonly recCap;
    /** A fixed-size circular buffer: `recCount` events from index `recHead`, oldest first. */
    private recRing;
    /** The clock each kept event is filed under: the newest frame time seen when it arrived (or the first one, for events before it). */
    private recFiled;
    private recHead;
    private recCount;
    private recDropped;
    /** The newest finite frame time seen, the clock that events without their own time are filed under. */
    private recLastT;
    /** Built with facePatches; the patches are kept then, and whenever the check itself reads them (rule allPatches). */
    private readonly recPatchesAsked;
    private get recPatches();
    /** The rules the check started with: a switch later changes this.rules, and a replay starts from these. */
    private readonly recStartRules;
    private recSwitched;
    constructor(opts?: {
        rules?: PulseCheckRules;
        seconds?: number;
        facePatches?: boolean;
        resumeFrom?: PulseCheckResume | null;
        now?: () => number;
        personalRate?: number | null;
        personalSpread?: number | null;
    });
    push(timestampMs: number, regions: readonly Rgb[], wall?: Rgb, wallMiss?: WallMiss, head?: HeadPosition | null, wallRaw?: Rgb, diag?: PulseCheckFrameDiag): void;
    /** True: a recording keeps the per-frame diagnostics, so a frame source should compute them. */
    get wantsDiagnostics(): boolean;
    /** The switch, kept as an event in its place, so a replay switches between the same two frames. */
    switchToTracker(): void;
    /** True when built with facePatches, or while rule allPatches is on: the frame source then computes the 115 patches. */
    get wantsFacePatches(): boolean;
    faceLost(timestampMs: number): void;
    /** A session read: the rate it showed, and its own reason for showing none (RppgSession.getMetrics calls this). */
    noteRead(bpm: number | null, reason: PulseCheckReadReason, engineBpm?: number | null): void;
    /** A copy of what is kept now, oldest event first. */
    getRecording(): PulseCheckRecording;
    private keep;
    private dropOldest;
}
/** One session read, replayed. */
export type PulseCheckReplayRead = {
    /** The newest frame time before the read (ms), or null. */
    t: number | null;
    /** The rate the session would have shown with the replay's rules, or null. */
    bpm: number | null;
    /** The rate the live session showed. */
    live: number | null;
    /** The session's own reason for showing none, as recorded. */
    reason: PulseCheckReadReason;
    /** The replayed check's state at the read. */
    state: PulseCheckState;
    /** The reading the session would have reported (null with a reason); tier 0 only where the read recorded the engine's rate. */
    reading: PulseReading | null;
    /** Whether the read recorded the engine's own rate (the event's 5th element): without it tier 0 is not replayable. */
    engineRecorded: boolean;
    /** The session's face in view at the read (Metrics.faceInView): false with a recorded reason (no face, no frames, failed). */
    faceInView: boolean;
};
/** One evaluation of the replayed check (about one a second while frames arrive). */
export type PulseCheckReplayEvaluation = {
    /** The time of the frame that brought it (ms). */
    t: number;
    /** The rate the check shows (shownPulseBpm): its `bpm` while the verdict is "measured", else its building rate under rule moreReadings, else null. */
    bpm: number | null;
    state: PulseCheckState;
};
export type PulseCheckReplay = {
    /** One per recorded session read, in order: what the session would have shown. */
    reads: PulseCheckReplayRead[];
    /** One per evaluation of the check, in order. */
    evaluations: PulseCheckReplayEvaluation[];
};
/**
 * Replays a recording through a fresh PulseCheck, the same code the session runs.
 *
 * `rules`: as the session option `pulseCheckRules` (each rule left out takes its default); left out,
 * the rules the recording was made with, and a rule the recording does not name is off: it did not
 * exist in the build that made it, so its check ran without it. With the recording's own rules and
 * `dropped: 0`, every read's `bpm` equals its `live`. `slowSwitch`: "recorded" (default) applies a recorded slow-device
 * switch where it happened; "ignore" leaves it out, so the same file can be scored with and without it.
 */
export declare function replayPulseCheck(recording: PulseCheckRecording, options?: {
    rules?: PulseCheckRules;
    personalRate?: number | null;
    personalSpread?: number | null;
    slowSwitch?: "recorded" | "ignore";
}): PulseCheckReplay;
/** A recording as JSON text, every number kept exactly (see parsePulseCheckRecording). */
export declare function serializePulseCheckRecording(recording: PulseCheckRecording): string;
/** Reads a recording written by serializePulseCheckRecording; throws on another format or version. */
export declare function parsePulseCheckRecording(text: string): PulseCheckRecording;
export {};
//# sourceMappingURL=pulseCheckRecording.d.ts.map