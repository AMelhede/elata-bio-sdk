import { type LightLevel } from "./lightLevel.js";
import { type FrameLoopCheck } from "./videoFrameLoop.js";
import type { FrameSource } from "./frameSource.js";
import { type LastRateStore, type LastReading } from "./lastRate.js";
import { type FaceLandmarkerLike } from "./mediapipeLoader.js";
import { FinderLadder, type LadderSelfCheck } from "./finderLadder.js";
import type { FrameHealthCheck } from "./frameHealth.js";
import { type F24Variant } from "./queueTurn.js";
import { type GovernorCheck, type JobWork } from "./governor.js";
import { SlowSwitch, type SlowSwitchRecord } from "./slowSwitch.js";
import { type DeviceKindInput, type KindDefaults } from "./kindDefaults.js";
import { type BlinkCheck, PulseCheck, type PulseCheckResume, type PulseCheckRules, type PulseCheckState, type ResolvedPulseCheckRules } from "./pulseCheck.js";
import { type PulseCheckRecording } from "./pulseCheckRecording.js";
import { ChestMotion, type ChestSample } from "./chestBreathing.js";
import { type PassiveOptions, type PassiveReader, type PassiveReading } from "./passiveReader.js";
import { type BackgroundBurst } from "./backgroundFrames.js";
import { type ResolvedRppgFixSwitches } from "./fixSwitches.js";
import { type CoachInput } from "./pulseGuide.js";
import { RppgProcessor, type Metrics, type RppgDebugIssueCode, type RppgDebugSnapshot, type RppgProcessorBackendFailure, type RppgTraceSnapshot } from "./rppgProcessor.js";
import { type Backend, type WasmImporter } from "./wasmBackend.js";
import { DemoRunner, type DemoRunnerDiagnostics, type DemoRunnerOptions } from "./demoRunner.js";
import type { BpmEvidenceQualityProvider, BpmTrackerConfigV1 } from "./bpmBayesTracker.js";
import { HrvRegionBuffer, type HrvWindowResult } from "./hrvTracking.js";
import type { RppgModelDiagnosticsV1, WaveformReconstructionV1, WaveformReconstructor } from "./waveformModel.js";
import { WaveformReconstructionController } from "./waveformReconstructionController.js";
export type RppgSessionBackendPreference = "auto" | "wasm";
export type RppgSessionBackendMode = "wasm" | "unavailable";
export type RppgSessionFaceTrackingMode = "face_mesh" | "video_frame";
export type RppgSessionIssueCode = RppgDebugIssueCode | "backend_unavailable" | "face_mesh_unavailable" | "processor_failed";
export type RppgSessionErrorCode = "backend_init_failed" | "face_mesh_init_failed" | "capture_error" | "processor_error";
export type RppgSessionStateStatus = "running" | "degraded" | "failed";
export type RppgSessionStatePhase = "none" | "startup" | "runtime";
export type RppgSessionStateReason = RppgSessionIssueCode | RppgSessionErrorCode | null;
export type RppgSessionError = {
    code: RppgSessionErrorCode;
    stage: "backend" | "face_mesh" | "capture" | "processor";
    message: string;
    timestampMs: number;
    cause?: unknown;
};
export type RppgSessionState = {
    status: RppgSessionStateStatus;
    phase: RppgSessionStatePhase;
    terminal: boolean;
    reason: RppgSessionStateReason;
    errorCode: RppgSessionErrorCode | null;
    errorStage: RppgSessionError["stage"] | null;
};
export type RppgSessionDiagnostics = DemoRunnerDiagnostics & {
    backendMode: RppgSessionBackendMode;
    estimationAvailable: boolean;
    faceTrackingMode: RppgSessionFaceTrackingMode;
    roiSource: DemoRunnerDiagnostics["lastRoiSource"];
    processorMethod: DemoRunnerDiagnostics["lastProcessorMethod"];
    totalSamplesReceived: number;
    windowSampleCount: number;
    windowDurationMs: number;
    lastSampleTimestampMs: number | null;
    lastSampleAgeMs: number | null;
    lastSample: RppgDebugSnapshot["lastSample"];
    processorIssues: RppgDebugIssueCode[];
    issues: RppgSessionIssueCode[];
    processorFailure: RppgProcessorBackendFailure | null;
    state: RppgSessionState;
    lastError: RppgSessionError | null;
    /**
     * No face has been in view for FACE_GONE_RESET_MS (face tracking on), so `getMetrics()` reports
     * no rate: the moment a status should say no face is in view. A shorter miss (a turned head, a
     * raised hand) leaves it false, as it leaves the rate; `lastDropReason` describes one frame only.
     */
    faceGone: boolean;
    /**
     * No frame has arrived for over FRAME_GAP_MS of wall-clock time while the session runs (fix
     * noFramesNoReading), so `getMetrics()` reports no rate: the moment a status should say the camera
     * has stopped sending (a frozen driver, an ended track, a hidden tab, a locked screen).
     */
    framesStopped: boolean;
    modelDiagnostics?: RppgModelDiagnosticsV1 | null;
};
export type CreateRppgSessionOptions = Omit<DemoRunnerOptions, "onDiagnostics" | "onError" | "pulseChecker" | "chestMotion" | "hrvRegions" | "slowSwitch"> & {
    video: HTMLVideoElement;
    /**
     * The real-pulse check (see pulseCheck.ts). ON by default in this test build. A heart rate
     * is reported only while the check has proven a real pulse (the forehead and both cheeks
     * agree on one rate, clearly above the noise, over 8 one-second windows, and the newest
     * 8 seconds still back it), and the reported rate is the one the check measured. HRV and
     * breathing are withheld while it is on. `false`: the SDK's own rate, as published, with
     * the fixes set by `fixes`. It needs face tracking: with `faceMesh: "off"` (or when the face
     * finder failed to load) there are no face regions to check, so no heart rate is reported.
     */
    pulseCheck?: boolean;
    /**
     * With `pulseCheck`, the light rules it runs, each on unless set to false (PulseCheckRules in
     * pulseCheck.ts). For testing one rule at a time; leave out in an app.
     */
    pulseCheckRules?: PulseCheckRules;
    /**
     * With `pulseCheck`: run the rules gated for this device kind, the operating system plus the browser engine
     * (kindDefaults.ts: the tracker and the face patches on Windows Chromium and iPhone WebKit, localSpread on the same
     * two, fpsCeiling on Android Chromium, the agreeing rules off on Mac Safari and Windows Firefox). The kind's rules sit
     * under `pulseCheckRules`, so an app's explicit rule wins. On unless false; false runs the plain library defaults
     * (for A/B runs and the `pulseCheck: false` comparisons). `getKindDefaults()` says which kind and rules were used.
     */
    kindDefaults?: boolean;
    /** With `kindDefaults`: the device the kind is read from, in place of `navigator` (tests and replays). */
    device?: DeviceKindInput;
    /**
     * With `pulseCheck` and its rule followRecent: the rate the previous session proved (its getPulseCheckResume),
     * when this session replaces it after a camera restart. The same heart then shows again about 6 s in instead of 16,
     * if it is within FOLLOW_BPM of that rate and that rate is at most FOLLOW_RESUME_MS old. Leave out otherwise.
     */
    pulseCheckResume?: PulseCheckResume | null;
    /**
     * With `pulseCheck`: keep the last proven rate on the device and start the next session from it (lastRate.ts), so
     * the first number comes sooner when the heart is near it, and `getLastReading()` gives it for the display. On
     * unless false; an object passes the app's own store (null keeps nothing). A `pulseCheckResume` given takes priority.
     */
    rememberRate?: boolean | {
        store: LastRateStore | null;
    };
    /**
     * With `pulseCheck`, read the forehead region from 49 small skin patches weighted toward the cleanest
     * (foreheadPool.ts) instead of one box; the cheeks stay boxes. On by default with the face mesh (set false to
     * turn it off), since 2026-11-02. Costs a pixel pass over the
     * forehead patches per frame and one small spectrum per patch per second.
     */
    foreheadPool?: boolean;
    /**
     * With `pulseCheck`, decide how much light the screen should put on the face (lightLevel.ts): `session.light()`
     * gives the level, 0, 1 or 0.5 in linear light, and the app reports what it rendered with `session.reportLight()`.
     * An app that cannot light the screen can ignore it: the reading is unchanged. Off unless true. Costs a pass over
     * every second pixel of the three face region boxes per frame.
     */
    light?: boolean;
    /**
     * With `pulseCheck`, also read a heart rate for a person who is not waiting for one (passiveReader.ts): every
     * 5 s, the newest 48 s of what the check is fed, kept only when its two halves and its newest 16 s agree on the
     * rate. `session.passiveReading()` gives the newest with its age, and `onPassiveReading` hears each one. Off
     * unless set; `true` uses the defaults, an object sets them. Changes no other output.
     */
    passive?: boolean | PassiveOptions;
    /**
     * The face finder in a Web Worker (faceFinderWorker.ts), so this thread reads the face regions of every frame instead
     * of waiting on the finder. Off unless true; where a worker cannot be made or fails to load the model, the session
     * keeps the finder on this thread. Being measured: frames analysed on slowed browsers and phones.
     */
    faceFinderWorker?: boolean;
    /**
     * Slow-device switch (slowSwitch.ts), off unless set: when fewer than SLOW_SWITCH_FPS frames a second reach the
     * check on average across the SLOW_SWITCH_WINDOW_S whole seconds of its analysis window, all in a row (face tracked,
     * page visible, after the first SLOW_SWITCH_WARMUP_MS), the session moves the face finder to its Web Worker (as `faceFinderWorker`) and the check
     * to SLOW_SWITCH_RULES, once and for the rest of the session, and calls `onSlowSwitch`. `{ remembered: true }`, for
     * a camera the app remembers as slow, starts switched. `getSlowSwitch()` gives what it did, for the saved file.
     */
    slowSwitch?: boolean | {
        remembered?: boolean;
    };
    /** With `slowSwitch`: called once when the measured rate switches the session (not when it starts switched). */
    onSlowSwitch?: (record: SlowSwitchRecord) => void;
    /**
     * Keep reading frames while the page is hidden (backgroundFrames.ts): the camera track is read in a Web Worker and
     * each frame handed to the same analysis, so the pulse check and the passive reader continue behind other tabs and
     * apps. Off unless true; with the face mesh only; where the browser cannot read the track in a worker (no
     * MediaStreamTrackProcessor) nothing changes. A visible page reads frames as without it.
     */
    backgroundFrames?: boolean;
    /**
     * S1c-SPEC F4: the analysis governor (governor.ts): a visible frame is taken no sooner than its predecessor's work W after
     * that work ended, and the finder share, then the analysis width, then the finder itself are shed while the median W is
     * over 125 ms (one rung back after 30 s under 40 ms). Off by default (every frame as before); the self-check logs it.
     * S1d F12: with it the session also does not wait for the WASM engine (frames and the pulse check start at once; the engine
     * takes the later frames once loaded; self-check `engine`).
     */
    governor?: boolean;
    /** S6 F24 with `governor`: "W1" (the default) tokens around every one-time piece and yielding start steps; "off" only as a test's red arm. */
    f24?: F24Variant;
    /**
     * With `backgroundFrames`: hidden frames are drawn at the analysis size and read in the feed's worker instead of on
     * the page's thread (Chromium; checked byte for byte against the page's own read on the first frames, and off for
     * good at one difference; backgroundFrames.ts). On unless false.
     */
    backgroundWorkerRead?: boolean;
    /**
     * With `backgroundFrames`: while hidden, measure in bursts every this many ms instead of all the time (BackgroundDuty
     * in backgroundFrames.ts, as a wrist reads heart rate in the day): each burst until a reading stands plus
     * `backgroundHoldMs`, at most `backgroundMaxBurstMs`; between bursts the camera stays open and no frame is analysed.
     * Left out or 0: all the time, as before.
     */
    backgroundEveryMs?: number;
    /** With `backgroundEveryMs`: the longest burst, ms (BACKGROUND_MAX_BURST_MS). */
    backgroundMaxBurstMs?: number;
    /** With `backgroundEveryMs`: how long a burst goes on after its first reading, ms (BACKGROUND_HOLD_MS). */
    backgroundHoldMs?: number;
    /** With `passive`, called with each passive reading as it is made. */
    onPassiveReading?: (reading: PassiveReading) => void;
    /**
     * With `pulseCheck`, keep what the check is fed (the face regions, the wall, the head, a lost face)
     * and every `getMetrics()` read, so the check
     * can be replayed offline with any rules (`replayPulseCheck`): `session.getPulseCheckRecording()`.
     * Off by default. `true` keeps the newest PULSE_CHECK_RECORDING_SECONDS (5 minutes); `{ seconds }`
     * sets that. `{ facePatches: true }` also keeps the 115 skin patches of every frame (facePatches.ts), so a finer
     * or steadier face region can be scored offline on the same seconds; it costs a little time per frame and about
     * 3 kB per frame in the file. Recording changes no output; see pulseCheckRecording.ts for the format and the memory bound.
     */
    recordPulseCheckInputs?: boolean | {
        seconds?: number;
        facePatches?: boolean;
    };
    /**
     * Experimental, off by default. Hands over HRV and breathing in their own box,
     * `getExperimentalVitals()`, labelled experimental, for research and testing, not for showing a
     * person as a measurement. HRV has not passed a check against a reference: against an ECG it read
     * several times too high. Breathing comes from the up-and-down motion of the chest and shoulders
     * in a box below the chin (chestBreathing.ts), not from the metrics' `respiration_rate`; it has so
     * far been checked only on still people against a reference
     * worked out from a finger sensor, not a breathing belt. HRV comes only while a face is in view and
     * not while the analysis may still hold samples from before the face last came back; with the
     * pulse check on, also only while the session reports a heart rate the check proved, from the
     * session's latest `getMetrics()` read. With `pulseCheck: false` it is the engine's own HRV, handed
     * over whether or not a heart rate is reported. With the pulse
     * check on, the session's own reads (`getMetrics()`, `getDebugSnapshot()`) withhold HRV and
     * breathing whether this option is on or off; `session.processor`, the raw engine, is not filtered, but with the
     * pulse check on it does not estimate breathing at all (its `respiration_rate` stays null), since no read hands it over.
     */
    experimentalVitals?: boolean;
    /**
     * Experimental, with `experimentalVitals` only. Which HRV `getExperimentalVitals()` hands over: "engine" (the
     * default, the engine's Hilbert-phase HRV as before) or "tracking", the tracking-band beat timer (hrvTracking.ts)
     * on the three face regions the pulse check reads, over the latest 60 s, given only when that window's SNR passes
     * the timer's gate, with its window in `hrvTracking`. Needs the pulse check on (its regions feed it). Against a
     * finger sensor on recorded webcam captures it read closer than the engine's method, still no better than a
     * constant, so it is for research and A/B only, never for showing a person.
     */
    experimentalHrv?: "engine" | "tracking";
    bpmTrackerConfig?: BpmTrackerConfigV1;
    bpmEvidenceQualityProvider?: BpmEvidenceQualityProvider;
    experimental?: {
        waveformReconstructor: WaveformReconstructor;
        inferenceIntervalMs?: number;
        /** Reserved for later validation; reconstructed BPM evidence is disabled. */
        useReconstructedBpmEvidence?: false;
    };
    sampleRate?: number;
    windowSec?: number;
    backend?: RppgSessionBackendPreference;
    /**
     * Face ROI mode.
     * - `"off"` — uses the full video frame as the ROI. No MediaPipe dependency,
     *   no extra download. Good enough when the face fills most of the frame.
     *   Best choice for quick integration or when minimizing bundle size.
     * - `"auto"` — loads MediaPipe FaceMesh (~3 MB) for a tighter face-crop ROI,
     *   which improves signal quality when the user moves or is smaller in frame.
     *   Falls back to `"off"` (video_frame mode) silently if MediaPipe fails to
     *   load. Check `diagnostics.faceTrackingMode` to confirm which mode is
     *   active: `"face_mesh"` means MediaPipe loaded; `"video_frame"` means it
     *   fell back.
     * - A `FaceLandmarkerLike` instance — bring your own pre-loaded FaceLandmarker.
     */
    faceMesh?: FaceLandmarkerLike | "auto" | "off";
    ensureVideoPlayback?: boolean;
    videoPlaybackTimeoutMs?: number;
    enableTracker?: boolean | {
        minBpm?: number;
        maxBpm?: number;
        numParticles?: number;
    };
    /**
     * Whether to start the session immediately after creation. Defaults to `true`.
     * Pass `false` to defer capture until you call `session.start()` manually —
     * useful when you want to show UI or request permissions before capture begins.
     */
    autoStart?: boolean;
    /**
     * URL of the wasm-bindgen JS glue file to load.
     * Defaults to `/pkg/rppg_wasm.js` and falls back to `/rppg_wasm.js`.
     * In a Vite app, use a `?url` import to avoid public-directory restrictions:
     * `import url from "@elata-biosciences/rppg-web/pkg/rppg_wasm.js?url"`
     */
    wasmJsUrl?: string;
    /**
     * URL of the `.wasm` binary file.
     * Only needed when the wasm-bindgen JS glue cannot infer the binary path
     * automatically (e.g. when using a `?url` import in Vite).
     * `import url from "@elata-biosciences/rppg-web/pkg/rppg_wasm_bg.wasm?url"`
     */
    wasmBinaryUrl?: string;
    /**
     * Custom WASM module importer. Replaces the default `import(url)` call.
     * Use this in Vite (which blocks dynamic imports from `/public`) by
     * statically importing the WASM JS bundle and returning it here:
     * ```ts
     * import * as rppgWasm from "@elata-biosciences/rppg-web/pkg/rppg_wasm.js";
     * wasmImporter: () => Promise.resolve(rppgWasm)
     * ```
     */
    wasmImporter?: WasmImporter;
    onDiagnostics?: (diagnostics: RppgSessionDiagnostics) => void;
    onError?: (error: RppgSessionError) => void;
};
type SessionInternals = {
    onDiagnostics?: (diagnostics: RppgSessionDiagnostics) => void;
    onError?: (error: RppgSessionError) => void;
    /**
     * getDiagnostics() inside onDiagnostics returns the object just handed to it (emitDiagnostics). Off with the engine's
     * rate tracker on: each engine read steps the tracker, so a skipped read would change its numbers.
     */
    reuseDiagnosticsInCallback?: boolean;
    backendDegraded?: boolean;
    /** S1d F12: the deferred engine's state (`governor`); absent when the engine was awaited before the session was made. */
    engine?: "loading" | "ready" | "failed";
    faceTrackingDegraded?: boolean;
    beforeStart?: () => Promise<void>;
    waveformController?: WaveformReconstructionController;
    /** Run once when the session is disposed (faceFinderWorker: the worker is closed with its session). */
    onDispose?: () => void;
    pulseCheck?: PulseCheck | null;
    /** With `passive`, the passive reader fed from the pulse check. */
    passive?: PassiveReader | null;
    /** The video the session reads, for the guide's light meter and the camera's exposure. */
    video?: HTMLVideoElement;
    /** S3-2: the frame source's last drawn picture (null before its first frame): the light meter reads it, not the video. */
    meterPicture?: () => HTMLCanvasElement | null;
    /** Where the last proven rate is kept (rememberRate), and the reading kept when the session started. */
    rateStore?: LastRateStore | null;
    lastReading?: LastReading | null;
    /** With `kindDefaults`: the device kind and the rules and display it gets; null with the table off. */
    kindDefaults?: KindDefaults | null;
    chestMotion?: ChestMotion | null;
    experimentalVitals?: boolean;
    /** The tracking-band timer's frames (experimentalHrv "tracking"); left out or null: the engine's HRV. */
    hrvRegions?: Pick<HrvRegionBuffer, "read"> | null;
    foreheadPool?: boolean;
    light?: boolean;
    /** With `slowSwitch`, the switch. */
    slowSwitch?: SlowSwitch | null;
    /** The face finder when it is a FinderLadder (finderLadder.ts): which rung answers, and whether the face is known. */
    ladder?: FinderLadder | null;
};
/**
 * What this session runs on, for a saved file (SPEC-UNIVERSAL self-check; no words on screen): the browser APIs a number may
 * need, the engine, the finder ladder's rung and changes, and the frame clock and picture checks (frameHealth.ts).
 */
export type RppgSelfCheck = {
    wasm: boolean;
    webgl: boolean | null;
    worker: boolean;
    offscreen: boolean;
    rvfc: boolean;
    /** S4-SPEC L3: the video's one frame loop (videoFrameLoop.ts check()); null where the engine has no frame callback. */
    loop?: FrameLoopCheck | null;
    imageBitmap: boolean;
    backendMode: RppgSessionBackendMode;
    faceTrackingMode: RppgSessionFaceTrackingMode;
    finder: LadderSelfCheck | null;
    frame: FrameHealthCheck | null;
    faceKnown: boolean | null;
    /** S1c-SPEC F4: the analysis governor (rung, median work, every step); null without the `governor` option. */
    governor?: GovernorCheck | null;
    /** S1d F12: the WASM engine with `governor` (loaded beside the frames): "loading", "ready" or "failed"; absent without it. */
    engine?: "loading" | "ready" | "failed";
    /** S1d F14 rule 7: per governed job (`frame`, `finder`, the page's `sync`, `meter`, `selfcheck`): count, total, median, longest (ms). */
    work?: Record<string, JobWork>;
    /** S1d F14 rule 5: governed jobs whose median is over GOV_UNIT_MS. */
    overUnit?: string[];
    /** S8 T20: the blink gate's record (scores, scores a second, observable and stand-down seconds, first blink); absent without the pulse check. */
    blink?: BlinkCheck;
};
/** HRV and breathing as `experimentalVitals` hands them over: research outputs, not measurements. */
export type ExperimentalVitals = {
    experimental: true;
    /**
     * RMSSD in ms under the conditions on the `experimentalVitals` option (with the pulse check on, only
     * while the session reports a proven heart rate; with it off, the engine's own HRV); else null.
     */
    hrvRmssd: number | null;
    /**
     * Breathing from chest motion over the latest 32 s: `rate` in breaths a minute, and `share`, its
     * line's share of the band's power (1 a pure rhythm, near 0 noise). Null until the window is covered.
     */
    breathing: {
        rate: number;
        share: number;
    } | null;
    /**
     * With `experimentalHrv: "tracking"` only: the timer's latest window (null before it has one), whatever the
     * session's conditions; `hrvRmssd` is its `rmssdMs` under them.
     */
    hrvTracking?: ExperimentalHrvWindow | null;
};
/** The tracking-band timer's window as `getExperimentalVitals()` hands it over (see HrvWindowResult). */
export type ExperimentalHrvWindow = Pick<HrvWindowResult, "rmssdMs" | "sdnnMs" | "snrDb" | "centreBpm" | "kept" | "pairs" | "gated" | "reason">;
/** Whether a session runs the tracking-band HRV timer: experimentalVitals on, asked for, and the pulse check on. */
export declare function wantsHrvTracking(options: {
    experimentalVitals?: boolean;
    experimentalHrv?: "engine" | "tracking";
    pulseCheck?: boolean;
}): boolean;
/** Whether a session reads chest motion: only for `experimentalVitals`' breathing. */
export declare function wantsChestMotion(options: {
    experimentalVitals?: boolean;
}): boolean;
/** How often getGuideInput meters the picture (ms), and the side of the square it meters (the test page's measured 16). */
export declare const GUIDE_METER_MS = 500;
export declare const GUIDE_METER_SIZE = 16;
export declare class RppgSession {
    readonly source: FrameSource;
    readonly processor: RppgProcessor;
    readonly runner: DemoRunner;
    /** "unavailable" while a deferred engine loads (S1d F12, `governor`); "wasm" once it is ready. */
    backendMode: RppgSessionBackendMode;
    readonly faceTrackingMode: RppgSessionFaceTrackingMode;
    private readonly internals;
    private lastErrorValue;
    /** The engine read behind the latest getMetrics(), before any withholding (for getExperimentalVitals). */
    private lastEngineMetrics;
    /** The diagnostics being handed to onDiagnostics, while that callback runs (see emitDiagnostics). */
    private emitting;
    constructor(source: FrameSource, processor: RppgProcessor, runner: DemoRunner, 
    /** "unavailable" while a deferred engine loads (S1d F12, `governor`); "wasm" once it is ready. */
    backendMode: RppgSessionBackendMode, faceTrackingMode: RppgSessionFaceTrackingMode, internals?: SessionInternals);
    /** S1d F12: the deferred engine's state ("loading", "ready", "failed"), or null when it was awaited before the session. */
    engineState(): "loading" | "ready" | "failed" | null;
    /** S1d F12: the deferred engine settled: "ready" hands the processor its pipeline; "failed" is today's no-WASM path. */
    useEngine(r: {
        backend: Backend;
        mode: RppgSessionBackendMode;
        error?: RppgSessionError;
    }): void;
    get lastError(): RppgSessionError | null;
    get state(): RppgSessionState;
    getMetrics(): Metrics;
    /** With `recordPulseCheckInputs`, files this read with the check's inputs; returns the metrics unchanged. */
    private noteRead;
    /**
     * What the pulse check was fed, and every `getMetrics()` read, for replay with `replayPulseCheck`
     * (`recordPulseCheckInputs`); a copy, the newest events within the recording's bound. Null when the
     * option or the check is off.
     */
    getPulseCheckRecording(): PulseCheckRecording | null;
    /**
     * Switch `light`: the level the screen should light the face at (0, 1 or 0.5, linear light) and the face light it
     * was decided from; level 0 and nulls when the switch is off.
     */
    light(): {
        level: LightLevel;
        faceLuma: number | null;
        faceRedClip: number | null;
    };
    /** Switch `light`: the level the app actually rendered. Report every change; an app that cannot light never calls it. */
    reportLight(applied: LightLevel): void;
    private appliedLight;
    private meterCtx;
    private meterAt;
    private meterValue;
    private searchSince;
    /**
     * Everything PulseGuide decides from, gathered by the session itself: the picture's light (face, centre, room, metered
     * every GUIDE_METER_MS on a GUIDE_METER_SIZE square), whether a face is found, the light the app reported rendering,
     * head movement and the face's colour from the check's own frames, the check's cause and colour damage, the camera's
     * exposure (where the browser reports it) and how long a face has waited with no number. An app calls
     * `guide.next(now, session.getGuideInput(), numberOnScreen)` once per read.
     */
    getGuideInput(nowMs?: number): Omit<CoachInput, "hasNumber">;
    private meterVideo;
    /** The camera's exposure time now (Chrome's exposureTime, 100 microsecond units), or null where it is not reported. */
    exposureTime(): number | null;
    /** The person's last reading kept on the device when this session started (rememberRate), for the display; or null. */
    getLastReading(): LastReading | null;
    /**
     * The device kind this session read and the rules and display that kind gets (kindDefaults.ts), or null with
     * `kindDefaults: false`. The rules the check runs are getBuildSwitches().pulseCheckRules (the app's own win);
     * the display is the app's to build: `new PulseDisplay(session.getKindDefaults()?.display)`.
     */
    getKindDefaults(): KindDefaults | null;
    private keptAt;
    /** This session's name in the kept rates (its start): one entry per session in the person's own rate. */
    private readonly keptSession;
    /** A rate proven on this face (not itself a hand-over) is kept for the next session. */
    private keepLastRate;
    /** The rate to hand to the next session after a camera restart (its pulseCheckResume); null before a proven rate. */
    getPulseCheckResume(): PulseCheckResume | null;
    /** With `passive`, the newest passive reading and its age; null before the first, or with the option off. */
    passiveReading(): PassiveReading | null;
    /**
     * With `backgroundEveryMs`: the hidden bursts so far, oldest first (at most 64), each with its start and end
     * (performance.now() ms; the start also on the wall clock), when its reading stood and that reading; empty without
     * the option. Copies, so an app can save them.
     */
    backgroundBursts(): BackgroundBurst[];
    /**
     * With `slowSwitch`: what the switch did (when, the analysed rate before and after, whether it started switched from
     * memory), in the field names of a saved file's device.slow_switch; null while it has not switched or without the
     * option. A copy.
     */
    /** G4: the picture is frozen (its frame counter stopped too) or reads keep failing; false for a source without the check. */
    pictureStalled(): boolean;
    private webglProbe;
    /** The session's self-check (RppgSelfCheck): what it runs on now, for a saved file. */
    getSelfCheck(): RppgSelfCheck;
    /**
     * Whether the ladder says the face is not known. S1d F14: once the governor's worker rung has the worker answering, the
     * worker is the finder (the ladder is not asked on that path), so its answers decide. Named debt: the worker is not a
     * ladder rung and its "none" is not checked on a kept copy (F15 rules 3 and 6, not built; expiry 2026-12-10).
     */
    private ladderUnknown;
    /** S2 F20: the page's own one-off spans (a camera restart, an HD drop) into the governor's self-check; nothing without it. */
    oneOff(name: string, startMs: number, endMs: number): void;
    /** The page's synchronous one-off (its session start): S6 F24 a one-time piece (AnalysisGovernor.piece; the wall-time window is deleted). */
    held(name: string, startMs: number, endMs: number): void;
    private governorOf;
    /**
     * S1d F14: run a recurring page job through the session's governor (the share over every job, the view first, its period at
     * 10 times its median, `over_unit` over 500 ms). Returns whether it ran; without the `governor` option it always runs.
     */
    governed(name: string, fn: () => void): boolean;
    /** S1d F14 rule 3: the display's view (the tick's tickNow) and the time of its last run, run first by any job when late. */
    governView(run: () => void, lastViewMs: () => number | null, periodMs?: number): void;
    getSlowSwitch(): SlowSwitchRecord | null;
    /** State of the real-pulse check; null when `pulseCheck` is off. */
    getPulseCheck(): PulseCheckState | null;
    /** The chest motion kept (`experimentalVitals`), for recording and replay; empty when off. */
    getChestMotionSamples(): readonly ChestSample[];
    /**
     * HRV and breathing for research and testing (`experimentalVitals`), labelled experimental; null
     * when the option is off. Neither is a measurement yet (see the option).
     *
     * HRV is the engine's, from the session's latest `getMetrics()` read (reading the engine again here
     * would run another analysis, and move the engine's own rate). It is
     * given only while all of these hold: a face is in view; the pulse check (when on) has proven a
     * pulse and still shows its rate, as `getMetrics()` does (an HRV of something that is not a pulse
     * means nothing). The engine's window holds no samples from before the face last came back: the
     * runner starts the engine's signal afresh then (`resetSignal()`).
     */
    getExperimentalVitals(): ExperimentalVitals | null;
    /** Which fixes and checks this session runs, for logging results against a build. */
    getBuildSwitches(): {
        fixes: ResolvedRppgFixSwitches;
        pulseCheck: boolean;
        pulseCheckRules: ResolvedPulseCheckRules | null;
        experimentalVitals: boolean;
        experimentalHrv: "engine" | "tracking";
        foreheadPool: boolean;
        light: boolean;
    };
    /** Latest face blendshapes for affect estimation (null until a face is tracked). */
    getLastBlendshapes(): import("./demoRunner.js").LastBlendshapes | null;
    /** Latest normalized head box for framing guidance (null until a face is tracked). */
    getLastFaceBox(): import("./demoRunner.js").LastFaceBox | null;
    getDebugSnapshot(nowMs?: number): RppgDebugSnapshot;
    getTraceSnapshot(maxPoints?: number): RppgTraceSnapshot;
    getLatestWaveformReconstruction(): WaveformReconstructionV1 | null;
    getModelDiagnostics(): RppgModelDiagnosticsV1 | null;
    /**
     * No frame has arrived for over FRAME_GAP_MS by the wall clock while the session runs (fix
     * noFramesNoReading): what `getMetrics()` reports as `no_frames`. Cheap; it runs no analysis.
     */
    framesStopped(): boolean;
    /** The engine threw (the runner stops on that): the session can report nothing more. */
    private failed;
    getState(): RppgSessionState;
    getDiagnostics(nowMs?: number): RppgSessionDiagnostics;
    private computeDiagnostics;
    start(): Promise<void>;
    stop(): Promise<void>;
    dispose(): Promise<void>;
    recordError(error: RppgSessionError): void;
    /**
     * Hands this frame's diagnostics to onDiagnostics. An app that reads getDiagnostics() inside that callback (the
     * testers' page does, on every frame) gets the same object back instead of a second full analysis: the debug
     * snapshot re-reads the engine's metrics, 7.5 ms of an HD frame on a slowed laptop CPU and about a tenth of its main
     * thread (testbed cost bench, 2026-11-04, mom's laptop emulated). Nothing runs between the two calls, so every
     * value is the one a second call would compute, apart from the clock-read fields (lastSampleAgeMs, and faceGone and
     * framesStopped at their exact limit) a few microseconds apart. getDiagnostics(nowMs) with a time always computes.
     * Only with the engine's rate tracker off (reuseDiagnosticsInCallback): with it on, every engine read is a tracker
     * step (pipeline.rs get_metrics), so the skipped read would move the engine's own number.
     */
    emitDiagnostics(): void;
}
/**
 * Primary browser entrypoint for the rPPG pipeline: wires camera → ROI → WASM
 * backend → {@link RppgSession}. Configure WASM loading with `wasmImporter` or
 * `wasmJsUrl` / `wasmBinaryUrl` when your bundler cannot resolve default paths.
 */
export declare function createRppgSession(options: CreateRppgSessionOptions): Promise<RppgSession>;
/**
 * The pulse check a session runs with these options: none with `pulseCheck: false`; one that also
 * records its inputs with `recordPulseCheckInputs` (RecordingPulseCheck); else a plain PulseCheck,
 * so with recording off the session runs exactly the check it ran before the option existed.
 */
/** The rule settings a session with the face mesh starts from; an app's own settings win. */
export declare function meshRuleDefaults(rules: PulseCheckRules | null | undefined): PulseCheckRules;
export declare function sessionPulseCheck(options: Pick<CreateRppgSessionOptions, "pulseCheck" | "pulseCheckRules" | "recordPulseCheckInputs" | "foreheadPool" | "pulseCheckResume"> & {
    personalRate?: number | null;
    personalSpread?: number | null;
}): PulseCheck | null;
export {};
//# sourceMappingURL=rppgSession.d.ts.map