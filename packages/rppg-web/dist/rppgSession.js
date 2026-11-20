import { LIGHT_CLIP_MAX } from "./lightLevel.js";
import { frameLoopFor } from "./videoFrameLoop.js";
import { MediaPipeFaceFrameSource } from "./mediaPipeFaceFrameSource.js";
import { MediaPipeFrameSource } from "./mediaPipeFrameSource.js";
import { defaultLastRateStore, lastReadingResume, readLastReading, readPersonalPrior, writeLastReading, } from "./lastRate.js";
import { loadFaceLandmarker } from "./mediapipeLoader.js";
import { FinderLadder } from "./finderLadder.js";
import { createWorkerFaceFinder } from "./faceFinderWorker.js";
import { f24For, sessionFirstNumber } from "./queueTurn.js";
import { AnalysisGovernor, GOV_FIRST_WIDTH } from "./governor.js";
import { wireThreadLoads } from "./threadLoads.js";
import { preloadedEngine, takePreloadedFaceModel } from "./rppgPreload.js";
import { SLOW_SWITCH_RULES, SlowSwitch } from "./slowSwitch.js";
import { kindDefaults, MESH_RULE_DEFAULTS } from "./kindDefaults.js";
import { PulseCheck, pulseCheckCause, pulseCheckColourDamaged, shownPulseBpm, } from "./pulseCheck.js";
import { RecordingPulseCheck, } from "./pulseCheckRecording.js";
import { ChestMotion } from "./chestBreathing.js";
import { passiveReaderFor, } from "./passiveReader.js";
import { BackgroundDuty } from "./backgroundFrames.js";
import { resolveFixSwitches, } from "./fixSwitches.js";
import { ensureVideoPlaying } from "./videoPlayback.js";
import { cameraStarved, MOVE_WINDOW_MS, meter, movementOf, MOVE_NOW_WINDOW_MS, } from "./pulseGuide.js";
import { RppgProcessor, withoutReading, } from "./rppgProcessor.js";
import { loadWasmBackend, createUnavailableBackend, } from "./wasmBackend.js";
import { DemoRunner, FACE_GONE_RESET_MS, FRAME_GAP_MS, } from "./demoRunner.js";
import { WaveformFeatureWindowBuilder } from "./waveformFeatureWindow.js";
import { HrvRegionBuffer } from "./hrvTracking.js";
import { WaveformReconstructionController } from "./waveformReconstructionController.js";
/** Whether a session runs the tracking-band HRV timer: experimentalVitals on, asked for, and the pulse check on. */
export function wantsHrvTracking(options) {
    return options.experimentalVitals === true && options.experimentalHrv === "tracking" && options.pulseCheck !== false;
}
/** Whether a session reads chest motion: only for `experimentalVitals`' breathing. */
export function wantsChestMotion(options) {
    return options.experimentalVitals === true;
}
const WITHHELD_VITALS = {
    hrv_rmssd: null,
    respiration_rate: null,
    respiration_confidence: null,
};
/**
 * Metrics with no reading in them (withoutReading): every estimate cleared, not only the headline
 * rate, and every figure describing the sample window (agreement, signal quality, the skin, motion
 * and clip means), which would otherwise keep describing the last face or the engine's last
 * window. The rolling baseline, calibration state, tracker configuration and capture fields stay.
 * `reason` says why, added once.
 */
function clearedMetrics(metrics, reason) {
    const cleared = withoutReading(metrics, reason);
    const already = metrics.reason_codes?.includes(reason) ||
        (reason === "processor_failed" &&
            metrics.reason_codes?.includes("backend_failed"));
    return already ? { ...cleared, reason_codes: metrics.reason_codes } : cleared;
}
/** How often getGuideInput meters the picture (ms), and the side of the square it meters (the test page's measured 16). */
export const GUIDE_METER_MS = 500;
export const GUIDE_METER_SIZE = 16;
export class RppgSession {
    constructor(source, processor, runner, 
    /** "unavailable" while a deferred engine loads (S1d F12, `governor`); "wasm" once it is ready. */
    backendMode, faceTrackingMode, internals = {}) {
        this.source = source;
        this.processor = processor;
        this.runner = runner;
        this.backendMode = backendMode;
        this.faceTrackingMode = faceTrackingMode;
        this.internals = internals;
        this.lastErrorValue = null;
        /** The engine read behind the latest getMetrics(), before any withholding (for getExperimentalVitals). */
        this.lastEngineMetrics = null;
        /** The diagnostics being handed to onDiagnostics, while that callback runs (see emitDiagnostics). */
        this.emitting = null;
        this.appliedLight = 0;
        this.meterCtx = null;
        this.meterAt = Number.NEGATIVE_INFINITY;
        this.meterValue = null;
        this.searchSince = null;
        this.keptAt = null;
        /** This session's name in the kept rates (its start): one entry per session in the person's own rate. */
        this.keptSession = Date.now();
        this.webglProbe = undefined;
    }
    /** S1d F12: the deferred engine's state ("loading", "ready", "failed"), or null when it was awaited before the session. */
    engineState() {
        return this.internals.engine ?? null;
    }
    /** S1d F12: the deferred engine settled: "ready" hands the processor its pipeline; "failed" is today's no-WASM path. */
    useEngine(r) {
        if (this.internals.engine !== "loading")
            return;
        if (r.mode === "wasm") {
            this.processor.useBackend(r.backend);
            this.backendMode = "wasm";
            this.internals.engine = "ready";
            return;
        }
        this.internals.engine = "failed";
        this.internals.backendDegraded = true;
        if (r.error)
            this.recordError(r.error);
    }
    get lastError() {
        return this.lastErrorValue;
    }
    get state() {
        return this.getState();
    }
    getMetrics() {
        // Judged before this read's own analysis: no frame can arrive while it runs, so its time is not
        // the camera's (on a slow phone one analysis can take most of a second).
        const stopped = this.framesStopped();
        const metrics = this.processor.getMetrics();
        this.lastEngineMetrics = metrics;
        // The engine failed: the runner has stopped, so no frame reaches the engine or the pulse
        // check again and both keep their last state. Their last numbers are not a reading.
        if (this.failed())
            return this.noteRead({ ...clearedMetrics(metrics, "processor_failed"), reading: null, faceInView: false, faceState: "unknown" }, "processor_failed");
        // No frame for over a second (fix noFramesNoReading): the engine and the check have seen nothing
        // since, so their last numbers describe the past, however long the frames stay away.
        if (stopped)
            // F5: a stopped camera is the meter's to state (CameraAliveMeter); the face is not known, never "gone".
            return this.noteRead({ ...clearedMetrics(metrics, "no_frames"), reading: null, faceInView: false, faceState: "unknown" }, "no_frames");
        // F5: the face is gone only on finder answers (DemoRunner.faceState: FACE_GONE_ANSWERS no-face answers over a second);
        // a runner without it (an older wrapper) keeps the old rule, no box for FACE_GONE_RESET_MS.
        const boxless = (this.runner.faceAbsentMs?.() ?? 0) >= FACE_GONE_RESET_MS;
        const word = typeof this.runner.faceState === "function" ? this.runner.faceState() : boxless ? "gone" : "in";
        if (word === "gone") {
            const gf = this.internals.ladder?.faceGoneFromMs?.() ?? null;
            return this.noteRead({ ...clearedMetrics(metrics, "no_face"), reading: null, faceInView: false, faceState: "gone", ...(gf != null ? { faceGoneFromMs: gf } : {}) }, "no_face");
        }
        // No box for a second with no finder saying the face left (a slow or stale finder): nothing is read, and the face is not known.
        if (boxless)
            return this.noteRead({ ...clearedMetrics(metrics, "no_face"), reading: null, faceInView: false, faceState: "unknown" }, "no_face");
        const check = this.internals.pulseCheck;
        if (!check)
            return metrics;
        this.keepLastRate(check);
        // With the check on, `bpm` is the heart rate the check proved, or none. The engine's own
        // estimates (the other *_bpm fields) and its confidence pass through as diagnostics.
        // Breathing rate and HRV are withheld always: neither yet passes a known answer, even with
        // the pulse proven (synthetic face, rate proven at 70, no breathing in the video: breathing
        // read 14 to 21 in 42 of 42 seconds). Each comes back when it has a check of its own.
        const state = check.getState();
        // The reading (pulseReading.ts): the check's best estimate with its tier, or the engine's own rate as tier 0.
        // A check handed in that only reports its state (tests, older wrappers) gives the reading its state carries.
        // F8: from the first no-face finder answer on, no reading: a number is new only if it holds a frame with a face newer than the last.
        const noFaceNow = typeof this.runner.noFaceAnswered === "function" && this.runner.noFaceAnswered();
        const r = noFaceNow ? null : typeof check.readingWith === "function" ? check.readingWith(metrics.bpm ?? null) : (state.reading ?? null);
        const unknownToLadder = this.ladderUnknown();
        const known = word === "in" && !unknownToLadder;
        return this.noteRead({
            ...metrics,
            bpm: shownPulseBpm(state),
            reading: r ? { bpm: r.bpm, tier: r.tier, source: r.source, ...(r.maxBpm != null ? { maxBpm: r.maxBpm } : {}) } : null,
            faceInView: true,
            faceState: known ? "in" : "unknown",
            ...(unknownToLadder ? { faceKnown: false } : {}),
            hrv_rmssd: null,
            respiration_rate: null,
            respiration_confidence: null,
        }, null);
    }
    /** With `recordPulseCheckInputs`, files this read with the check's inputs; returns the metrics unchanged. */
    noteRead(metrics, reason) {
        const check = this.internals.pulseCheck;
        if (check instanceof RecordingPulseCheck)
            check.noteRead(metrics.bpm ?? null, reason, this.lastEngineMetrics?.bpm ?? null);
        return metrics;
    }
    /**
     * What the pulse check was fed, and every `getMetrics()` read, for replay with `replayPulseCheck`
     * (`recordPulseCheckInputs`); a copy, the newest events within the recording's bound. Null when the
     * option or the check is off.
     */
    getPulseCheckRecording() {
        const check = this.internals.pulseCheck;
        return check instanceof RecordingPulseCheck ? check.getRecording() : null;
    }
    /**
     * Switch `light`: the level the screen should light the face at (0, 1 or 0.5, linear light) and the face light it
     * was decided from; level 0 and nulls when the switch is off.
     */
    light() {
        return this.internals.light === true
            ? this.runner.getLight()
            : { level: 0, faceLuma: null, faceRedClip: null };
    }
    /** Switch `light`: the level the app actually rendered. Report every change; an app that cannot light never calls it. */
    reportLight(applied) {
        this.appliedLight = applied;
        if (this.internals.light === true)
            this.runner.setAppliedLight(applied);
    }
    /**
     * Everything PulseGuide decides from, gathered by the session itself: the picture's light (face, centre, room, metered
     * every GUIDE_METER_MS on a GUIDE_METER_SIZE square), whether a face is found, the light the app reported rendering,
     * head movement and the face's colour from the check's own frames, the check's cause and colour damage, the camera's
     * exposure (where the browser reports it) and how long a face has waited with no number. An app calls
     * `guide.next(now, session.getGuideInput(), numberOnScreen)` once per read.
     */
    getGuideInput(nowMs = Date.now()) {
        const d = this.runner.getDiagnostics();
        const faceGone = (this.runner.faceAbsentMs?.() ?? 0) >= FACE_GONE_RESET_MS;
        const faceFound = !faceGone &&
            d.lastDropReason !== "no_face" &&
            (d.lastRoiSource === "multi_roi" || d.lastRoiSource === "face_roi");
        const check = this.internals.pulseCheck ?? null;
        const state = check ? check.getState() : null;
        if (faceGone || (state && shownPulseBpm(state) != null))
            this.searchSince = null;
        else if (faceFound)
            this.searchSince ?? (this.searchSince = nowMs);
        const colour = faceFound && check ? check.faceColour() : null;
        const rows = check ? check.headRows(MOVE_WINDOW_MS) : [];
        const movement = faceFound && rows.length
            ? movementOf(rows.map(([t, x, y, w]) => ({ t_ms: t, x, y, w })), rows[rows.length - 1][0])
            : null;
        const movementNow = faceFound && rows.length
            ? movementOf(rows.map(([t, x, y, w]) => ({ t_ms: t, x, y, w })), rows[rows.length - 1][0], MOVE_NOW_WINDOW_MS)
            : null;
        const exposure = this.exposureTime();
        return {
            light: this.meterVideo(nowMs),
            faceFound,
            lampOn: this.appliedLight > 0,
            movement,
            movementNow,
            warmth: colour?.greenOverRed ?? null,
            blueWarmth: colour?.blueOverRed ?? null,
            cause: state ? pulseCheckCause(state, faceFound) : null,
            colourDamaged: state ? pulseCheckColourDamaged(state) : false,
            starved: cameraStarved(exposure),
            exposureKnown: exposure != null,
            burnt: (this.light().faceRedClip ?? 0) >= LIGHT_CLIP_MAX,
            searchingMs: this.searchSince == null ? 0 : nowMs - this.searchSince,
        };
    }
    meterVideo(nowMs) {
        if (nowMs - this.meterAt < GUIDE_METER_MS)
            return this.meterValue;
        this.meterAt = nowMs;
        const video = this.internals.video;
        try {
            if (!video || !video.videoWidth || typeof document === "undefined")
                return this.meterValue;
            if (!this.meterCtx) {
                const c = document.createElement("canvas");
                c.width = GUIDE_METER_SIZE;
                c.height = GUIDE_METER_SIZE;
                this.meterCtx = c.getContext("2d", { willReadFrequently: true });
            }
            if (!this.meterCtx)
                return this.meterValue;
            // S3-2 (S3-SPEC section 5 row 1): the analysed picture when there is one. Drawing the video here was a second read of
            // the camera frame on the page thread (a GPU readback on Chromium), 8 to 12% of a one-core cell's run inside the frame job.
            const pic = this.internals.meterPicture?.() ?? null;
            this.meterCtx.drawImage(pic && pic.width > 0 && pic.height > 0 ? pic : video, 0, 0, GUIDE_METER_SIZE, GUIDE_METER_SIZE);
            this.meterValue = meter(this.meterCtx.getImageData(0, 0, GUIDE_METER_SIZE, GUIDE_METER_SIZE)
                .data, GUIDE_METER_SIZE);
        }
        catch {
            /* a frame that cannot be read keeps the last meter */
        }
        return this.meterValue;
    }
    /** The camera's exposure time now (Chrome's exposureTime, 100 microsecond units), or null where it is not reported. */
    exposureTime() {
        try {
            const stream = this.internals.video?.srcObject;
            const e = stream?.getVideoTracks?.()[0]?.getSettings?.()?.exposureTime;
            return typeof e === "number" && Number.isFinite(e) ? e : null;
        }
        catch {
            return null;
        }
    }
    /** The person's last reading kept on the device when this session started (rememberRate), for the display; or null. */
    getLastReading() {
        return this.internals.lastReading ?? null;
    }
    /**
     * The device kind this session read and the rules and display that kind gets (kindDefaults.ts), or null with
     * `kindDefaults: false`. The rules the check runs are getBuildSwitches().pulseCheckRules (the app's own win);
     * the display is the app's to build: `new PulseDisplay(session.getKindDefaults()?.display)`.
     */
    getKindDefaults() {
        return this.internals.kindDefaults ?? null;
    }
    /** A rate proven on this face (not itself a hand-over) is kept for the next session. */
    keepLastRate(check) {
        const store = this.internals.rateStore;
        if (!store)
            return;
        const r = check.resumePoint();
        if (!r || r.maxAgeMs !== undefined || r.atEpochMs === this.keptAt)
            return;
        this.keptAt = r.atEpochMs;
        writeLastReading(store, { bpm: r.bpm, atEpochMs: r.atEpochMs }, this.keptSession);
    }
    /** The rate to hand to the next session after a camera restart (its pulseCheckResume); null before a proven rate. */
    getPulseCheckResume() {
        return this.internals.pulseCheck?.resumePoint() ?? null;
    }
    /** With `passive`, the newest passive reading and its age; null before the first, or with the option off. */
    passiveReading() {
        return this.internals.passive?.reading() ?? null;
    }
    /**
     * With `backgroundEveryMs`: the hidden bursts so far, oldest first (at most 64), each with its start and end
     * (performance.now() ms; the start also on the wall clock), when its reading stood and that reading; empty without
     * the option. Copies, so an app can save them.
     */
    backgroundBursts() {
        const src = this.source;
        return (src.backgroundDuty?.bursts ?? []).map((b) => ({ ...b }));
    }
    /**
     * With `slowSwitch`: what the switch did (when, the analysed rate before and after, whether it started switched from
     * memory), in the field names of a saved file's device.slow_switch; null while it has not switched or without the
     * option. A copy.
     */
    /** G4: the picture is frozen (its frame counter stopped too) or reads keep failing; false for a source without the check. */
    pictureStalled() {
        const s = this.source;
        return typeof s.pictureStalled === "function" ? s.pictureStalled() : false;
    }
    /** The session's self-check (RppgSelfCheck): what it runs on now, for a saved file. */
    getSelfCheck() {
        const g = globalThis;
        const src = this.source;
        const video = this.internals.video;
        // WebGL is probed once a session (a context made on every call would push the finder's own context out), then released.
        if (this.webglProbe === undefined) {
            this.webglProbe = null;
            try {
                if (typeof document !== "undefined") {
                    const c = document.createElement("canvas");
                    const gl = (c.getContext?.("webgl2") ?? c.getContext?.("webgl"));
                    this.webglProbe = !!gl;
                    gl?.getExtension?.("WEBGL_lose_context")?.loseContext();
                }
            }
            catch {
                this.webglProbe = false;
            }
        }
        const webgl = this.webglProbe;
        const gov = this.source.getGovernor?.() ?? null;
        const ladder = this.internals.ladder ?? null;
        return {
            wasm: typeof g.WebAssembly === "object" && g.WebAssembly != null,
            webgl,
            worker: typeof g.Worker === "function",
            offscreen: typeof g.OffscreenCanvas === "function",
            rvfc: typeof video?.requestVideoFrameCallback === "function",
            loop: video && typeof video.requestVideoFrameCallback === "function" ? frameLoopFor(video).check() : null,
            imageBitmap: typeof g.createImageBitmap === "function",
            backendMode: this.backendMode,
            faceTrackingMode: this.faceTrackingMode,
            finder: ladder ? ladder.selfCheck() : null,
            frame: typeof src.getFrameHealth === "function" ? src.getFrameHealth() : null,
            faceKnown: ladder ? ladder.faceKnown() : null,
            governor: gov,
            ...(this.internals.engine ? { engine: this.internals.engine } : {}),
            ...(gov?.work ? { work: gov.work, overUnit: gov.overUnit ?? [] } : {}),
            ...(this.internals.pulseCheck ? { blink: this.internals.pulseCheck.blinkCheck() } : {}),
        };
    }
    /**
     * Whether the ladder says the face is not known. S1d F14: once the governor's worker rung has the worker answering, the
     * worker is the finder (the ladder is not asked on that path), so its answers decide. Named debt: the worker is not a
     * ladder rung and its "none" is not checked on a kept copy (F15 rules 3 and 6, not built; expiry 2026-12-10).
     */
    ladderUnknown() {
        const ladder = this.internals.ladder;
        if (!ladder || ladder.faceKnown())
            return false;
        const src = this.source;
        return !(src.asyncFinder && src.governor && src.governor.where() === "worker");
    }
    /** S2 F20: the page's own one-off spans (a camera restart, an HD drop) into the governor's self-check; nothing without it. */
    oneOff(name, startMs, endMs) {
        this.governorOf()?.oneOff(name, startMs, endMs);
    }
    /** The page's synchronous one-off (its session start): S6 F24 a one-time piece (AnalysisGovernor.piece; the wall-time window is deleted). */
    held(name, startMs, endMs) {
        this.governorOf()?.piece(name, startMs, endMs);
    }
    governorOf() {
        return this.source.governor ?? null;
    }
    /**
     * S1d F14: run a recurring page job through the session's governor (the share over every job, the view first, its period at
     * 10 times its median, `over_unit` over 500 ms). Returns whether it ran; without the `governor` option it always runs.
     */
    governed(name, fn) {
        const g = this.governorOf();
        if (!g) {
            fn();
            return true;
        }
        return g.run(name, fn);
    }
    /** S1d F14 rule 3: the display's view (the tick's tickNow) and the time of its last run, run first by any job when late. */
    governView(run, lastViewMs, periodMs) {
        this.governorOf()?.setView(run, lastViewMs, periodMs);
    }
    getSlowSwitch() {
        return this.internals.slowSwitch?.record() ?? null;
    }
    /** State of the real-pulse check; null when `pulseCheck` is off. */
    getPulseCheck() {
        return this.internals.pulseCheck?.getState() ?? null;
    }
    /** The chest motion kept (`experimentalVitals`), for recording and replay; empty when off. */
    getChestMotionSamples() {
        return this.internals.chestMotion?.getSamples() ?? [];
    }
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
    getExperimentalVitals() {
        if (!this.internals.experimentalVitals)
            return null;
        const faceGone = this.failed() ||
            this.framesStopped() ||
            (this.runner.faceAbsentMs?.() ?? 0) >= FACE_GONE_RESET_MS;
        const state = this.internals.pulseCheck?.getState();
        const proven = !state || (state.verdict === "measured" && state.bpm != null);
        const breathing = this.internals.chestMotion?.rate() ?? null;
        if (this.internals.hrvRegions) {
            const w = this.internals.hrvRegions.read();
            const hrvTracking = w
                ? { rmssdMs: w.rmssdMs, sdnnMs: w.sdnnMs, snrDb: w.snrDb, centreBpm: w.centreBpm, kept: w.kept, pairs: w.pairs, gated: w.gated, reason: w.reason }
                : null;
            const rm = hrvTracking?.rmssdMs;
            return {
                experimental: true,
                hrvRmssd: !faceGone && proven && rm != null && Number.isFinite(rm) ? rm : null,
                breathing,
                hrvTracking,
            };
        }
        const hrv = this.lastEngineMetrics?.hrv_rmssd;
        return {
            experimental: true,
            hrvRmssd: !faceGone && proven && Number.isFinite(hrv) ? hrv : null,
            breathing,
        };
    }
    /** Which fixes and checks this session runs, for logging results against a build. */
    getBuildSwitches() {
        const fixes = this.runner.fixes ??
            resolveFixSwitches();
        const procFixes = this.processor
            .fixes;
        const srcFixes = this.source
            ?.fixes;
        return {
            fixes: {
                ...fixes,
                colourProjectionFix: procFixes?.colourProjectionFix ?? fixes.colourProjectionFix,
                noRateDoubling: procFixes?.noRateDoubling ?? fixes.noRateDoubling,
                analysisWidth: srcFixes?.analysisWidth ?? fixes.analysisWidth,
            },
            pulseCheck: this.internals.pulseCheck != null,
            pulseCheckRules: this.internals.pulseCheck?.rules ?? null,
            experimentalVitals: this.internals.experimentalVitals === true,
            experimentalHrv: this.internals.hrvRegions ? "tracking" : "engine",
            foreheadPool: this.internals.foreheadPool === true &&
                this.internals.pulseCheck != null,
            light: this.internals.light === true,
        };
    }
    /** Latest face blendshapes for affect estimation (null until a face is tracked). */
    getLastBlendshapes() {
        return this.runner.getLastBlendshapes();
    }
    /** Latest normalized head box for framing guidance (null until a face is tracked). */
    getLastFaceBox() {
        return this.runner.getLastFaceBox();
    }
    getDebugSnapshot(nowMs = Date.now()) {
        const snapshot = this.processor.getDebugSnapshot(nowMs);
        // With the pulse check on, HRV and breathing are withheld here too, as in getMetrics: a debug
        // feed an app displays is a screen like any other. Of the session's reads, experimentalVitals is
        // their one way out.
        if (!this.internals.pulseCheck)
            return snapshot;
        return {
            ...snapshot,
            backendMetrics: { ...snapshot.backendMetrics, ...WITHHELD_VITALS },
        };
    }
    getTraceSnapshot(maxPoints = 300) {
        return this.processor.getTraceSnapshot(maxPoints);
    }
    getLatestWaveformReconstruction() {
        return this.internals.waveformController?.getLatest() ?? null;
    }
    getModelDiagnostics() {
        return this.internals.waveformController?.getDiagnostics() ?? null;
    }
    /**
     * No frame has arrived for over FRAME_GAP_MS by the wall clock while the session runs (fix
     * noFramesNoReading): what `getMetrics()` reports as `no_frames`. Cheap; it runs no analysis.
     */
    framesStopped() {
        return (this.runner.framesAbsentMs?.() ?? 0) > FRAME_GAP_MS;
    }
    /** The engine threw (the runner stops on that): the session can report nothing more. */
    failed() {
        return (this.processor.getBackendFailure?.() != null ||
            this.lastErrorValue?.code === "processor_error");
    }
    getState() {
        const lastError = this.lastErrorValue;
        const terminal = this.failed();
        if (terminal) {
            return {
                status: "failed",
                phase: "runtime",
                terminal: true,
                reason: lastError?.code ?? "processor_failed",
                errorCode: lastError?.code ?? "processor_error",
                errorStage: lastError?.stage ?? "processor",
            };
        }
        if (lastError) {
            const startupFailure = lastError.code === "backend_init_failed" ||
                lastError.code === "face_mesh_init_failed";
            return {
                status: "degraded",
                phase: startupFailure ? "startup" : "runtime",
                terminal: false,
                reason: lastError.code,
                errorCode: lastError.code,
                errorStage: lastError.stage,
            };
        }
        if (this.internals.backendDegraded) {
            return {
                status: "degraded",
                phase: "startup",
                terminal: false,
                reason: "backend_unavailable",
                errorCode: null,
                errorStage: null,
            };
        }
        if (this.internals.faceTrackingDegraded) {
            return {
                status: "degraded",
                phase: "startup",
                terminal: false,
                reason: "face_mesh_unavailable",
                errorCode: null,
                errorStage: null,
            };
        }
        return {
            status: "running",
            phase: "none",
            terminal: false,
            reason: null,
            errorCode: null,
            errorStage: null,
        };
    }
    getDiagnostics(nowMs) {
        // Called from inside onDiagnostics without a time: the object that callback was just handed, computed for this
        // same frame, instead of the whole analysis again (see emitDiagnostics).
        if (this.emitting != null && nowMs === undefined && this.internals.reuseDiagnosticsInCallback)
            return this.emitting;
        return this.computeDiagnostics(nowMs ?? Date.now());
    }
    computeDiagnostics(nowMs) {
        // Before the debug snapshot's analysis, for the reason given in getMetrics.
        const framesStopped = this.framesStopped();
        const runnerDiagnostics = this.runner.getDiagnostics();
        const debugSnapshot = this.processor.getDebugSnapshot(nowMs);
        const processorFailure = this.processor.getBackendFailure();
        const state = this.getState();
        const issues = new Set(debugSnapshot.issues);
        if (this.internals.backendDegraded)
            issues.add("backend_unavailable");
        if (this.internals.faceTrackingDegraded)
            issues.add("face_mesh_unavailable");
        if (state.status === "failed")
            issues.add("processor_failed");
        return {
            ...runnerDiagnostics,
            backendMode: this.backendMode,
            estimationAvailable: this.backendMode === "wasm" && processorFailure == null,
            faceTrackingMode: this.faceTrackingMode,
            roiSource: runnerDiagnostics.lastRoiSource,
            processorMethod: runnerDiagnostics.lastProcessorMethod,
            totalSamplesReceived: debugSnapshot.totalSamplesReceived,
            windowSampleCount: debugSnapshot.windowSampleCount,
            windowDurationMs: debugSnapshot.windowDurationMs,
            lastSampleTimestampMs: debugSnapshot.lastSampleTimestampMs,
            // On the runner's wall clock: the processor's own subtracts the frames' clock (page time,
            // or the video's) from `nowMs` (Date.now() by default), about 55 years on most browsers.
            lastSampleAgeMs: this.runner.sampleAgeMs?.() ?? debugSnapshot.lastSampleAgeMs,
            lastSample: debugSnapshot.lastSample,
            processorIssues: debugSnapshot.issues,
            issues: Array.from(issues),
            processorFailure,
            state,
            lastError: this.lastErrorValue,
            faceGone: (this.runner.faceAbsentMs?.() ?? 0) >= FACE_GONE_RESET_MS,
            framesStopped,
            modelDiagnostics: this.getModelDiagnostics(),
        };
    }
    async start() {
        await this.internals.beforeStart?.();
        await this.runner.start();
        this.emitDiagnostics();
    }
    async stop() {
        await this.runner.stop();
        await this.internals.waveformController?.stop();
        this.emitDiagnostics();
    }
    async dispose() {
        const onDispose = this.internals.onDispose;
        this.internals.onDispose = undefined;
        onDispose?.();
        await this.stop();
        await this.internals.waveformController?.dispose();
        this.processor.dispose();
    }
    recordError(error) {
        if (this.lastErrorValue?.code === "processor_error") {
            return;
        }
        this.lastErrorValue = error;
        this.internals.onError?.(error);
        this.emitDiagnostics();
    }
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
    emitDiagnostics() {
        // No callback, no analysis, as before (onDiagnostics?.(...) never evaluated its argument).
        const cb = this.internals.onDiagnostics;
        if (!cb)
            return;
        const diagnostics = this.computeDiagnostics(Date.now());
        const outer = this.emitting;
        this.emitting = diagnostics;
        try {
            cb(diagnostics);
        }
        finally {
            this.emitting = outer;
        }
    }
}
/**
 * Primary browser entrypoint for the rPPG pipeline: wires camera → ROI → WASM
 * backend → {@link RppgSession}. Configure WASM loading with `wasmImporter` or
 * `wasmJsUrl` / `wasmBinaryUrl` when your bundler cannot resolve default paths.
 */
export async function createRppgSession(options) {
    var _a;
    const sampleRate = options.sampleRate ?? 30;
    const windowSec = options.windowSec ?? 10;
    const backendPreference = options.backend ?? "auto";
    const enableTracker = options.enableTracker ?? true;
    const pendingErrors = [];
    // Built first: a bad recordPulseCheckInputs length throws here, before a face finder or an
    // engine exists, so a refused call leaves nothing running that the caller has no session to dispose.
    const rateStore = options.rememberRate === false
        ? null
        : typeof options.rememberRate === "object"
            ? options.rememberRate.store
            : defaultLastRateStore();
    const lastReading = options.pulseCheck === false
        ? null
        : readLastReading(rateStore, Date.now());
    // slowSwitch: a camera remembered as slow starts with the switched rules (and below, the finder in its worker).
    const slowRemembered = typeof options.slowSwitch === "object" && options.slowSwitch?.remembered === true;
    // kindDefaults: the gated rules of this device kind under the app's own (kindDefaults.ts); off, the app's rules alone.
    const kind = options.kindDefaults === false ? null : kindDefaults(options.device ?? {});
    const appRules = kind ? { ...kind.rules, ...options.pulseCheckRules } : options.pulseCheckRules;
    const startRules = slowRemembered
        ? { ...appRules, ...SLOW_SWITCH_RULES }
        : appRules;
    const checkOptions = {
        ...options,
        pulseCheckRules: startRules,
        pulseCheckResume: options.pulseCheckResume ?? lastReadingResume(lastReading),
        // The person's own rate on this device (lastRate.ts), the tracker's prior at each start (rule tracker).
        ...(() => { const p = options.pulseCheck === false ? null : readPersonalPrior(rateStore, Date.now()); return { personalRate: p?.bpm ?? null, personalSpread: p?.sd ?? null }; })(),
    };
    let pulseCheck = sessionPulseCheck(checkOptions);
    // S6 F24 item 2: every await between start steps resolves through a turn of the queue (a chain of resolved promises is one task).
    const f24 = f24For(options);
    // S7 F28: none of these waits before the session's first number (queueTurn.ts FirstNumber, set where the display stamps it).
    const firstNumber = sessionFirstNumber();
    const startTurn = () => (f24 !== "off" ? firstNumber.startTurn() : Promise.resolve());
    await startTurn();
    const faceMeshResult = await resolveFaceMesh(options.faceMesh);
    await startTurn();
    if (faceMeshResult.error)
        pendingErrors.push(faceMeshResult.error);
    // With the face mesh (it gives the blink scores and the forehead's patches), the check runs the setup tested with
    // people: moreReadings with blinkGate. Without it blinkGate would withhold every rate, so they stay off. Rebuilt
    // before any frame, so nothing is lost; an app's own rule settings win. (Testbed DECISIONS.md#library-defaults.)
    if (pulseCheck && faceMeshResult.faceMesh)
        pulseCheck = sessionPulseCheck({ ...checkOptions, pulseCheckRules: meshRuleDefaults(startRules) });
    // Passive readings made (option backgroundEveryMs reads it to know a burst's reading stood).
    let passiveMade = 0;
    const passive = passiveReaderFor({
        ...options,
        onPassiveReading: (r) => {
            passiveMade += 1;
            options.onPassiveReading?.(r);
        },
    }, pulseCheck);
    const faceTrackingMode = faceMeshResult.faceMesh
        ? "face_mesh"
        : "video_frame";
    const source = faceMeshResult.faceMesh
        ? new MediaPipeFaceFrameSource(options.video, faceMeshResult.faceMesh, sampleRate, options.roiGeometryProfile, options.fixes)
        : new MediaPipeFrameSource(options.video, { fps: sampleRate });
    // faceFinderWorker: the worker loads its model in the background and takes over once ready; until then the finder on
    // this thread runs, so a session never waits seconds for a phone to load a second model. The worker closes with the
    // session, so a restart never leaves a second model running.
    let workerClosed = false;
    let closeWorker;
    if (options.governor === true && source instanceof MediaPipeFaceFrameSource)
        source.governor = new AnalysisGovernor({ firstWidth: GOV_FIRST_WIDTH, f24, firstNumber });
    // S2 F20: one-off spans (each ladder rung's load, the worker start, the engine load) go to the governor's self-check, so a
    // long task is named by the span it falls in. Restart and HD drop are the page's: it calls governor.oneOff itself.
    const govSpan = (name, t0, t1) => {
        if (source instanceof MediaPipeFaceFrameSource)
            source.governor?.oneOff(name, t0, t1);
    };
    if (faceMeshResult.faceMesh instanceof FinderLadder)
        (_a = faceMeshResult.faceMesh).onSpan ?? (_a.onSpan = govSpan);
    if (options.backgroundFrames === true && source instanceof MediaPipeFaceFrameSource) {
        source.backgroundFrames = true;
        source.backgroundWorkerRead = options.backgroundWorkerRead !== false;
        if ((options.backgroundEveryMs ?? 0) > 0) {
            source.backgroundDuty = new BackgroundDuty({
                everyMs: options.backgroundEveryMs,
                maxBurstMs: options.backgroundMaxBurstMs,
                holdMs: options.backgroundHoldMs,
            });
            const check = pulseCheck;
            source.backgroundReadingMark = () => {
                const st = check?.getState();
                return {
                    evaluations: check?.evaluations ?? 0,
                    measured: st?.verdict === "measured" && st.bpm != null,
                    passive: passiveMade,
                    checkBpm: st?.bpm ?? null,
                    passiveBpm: passive?.reading()?.bpm ?? null,
                };
            };
        }
    }
    // One way to start the worker, for faceFinderWorker at the start and for the slow-device switch later.
    const startWorker = () => {
        if (closeWorker || !(source instanceof MediaPipeFaceFrameSource))
            return;
        // S2 F15b: a ladder running its finders off the page thread already holds the worker finder.
        if (faceMeshResult.faceMesh instanceof FinderLadder && faceMeshResult.faceMesh.offThreadMode)
            return;
        closeWorker = () => {
            workerClosed = true;
            source.asyncFinder?.close();
            source.asyncFinder = null;
        };
        const w0 = performance.now();
        void createWorkerFaceFinder().then((finder) => {
            govSpan(finder ? "worker start" : "worker start (failed)", w0, performance.now());
            if (!finder) {
                // S1d F14: no worker after all: the governor's worker rungs go.
                source.governor?.workerFailed();
                return;
            }
            if (workerClosed)
                finder.close();
            else
                source.asyncFinder = finder;
        });
    };
    const slowSwitch = options.slowSwitch === true || typeof options.slowSwitch === "object"
        ? new SlowSwitch({ remembered: slowRemembered })
        : null;
    const governed = source instanceof MediaPipeFaceFrameSource && source.governor != null;
    // S2 F18: with the governor the worker waits for the thread's measure (threadLoads.ts); without it, as before.
    if (!governed && (options.faceFinderWorker === true || slowRemembered))
        startWorker();
    if (slowSwitch && !slowRemembered)
        slowSwitch.onSwitch = (record) => {
            startWorker();
            pulseCheck?.switchToTracker();
            options.onSlowSwitch?.(record);
        };
    // S1d F12: with `governor` the engine is not on the number's path (the number is the pulse check's, plain JavaScript on the
    // frames' regions), so the session does not wait for it: the processor starts on the no-engine backend, frames flow from the
    // first video frame, and the engine takes every later frame once it has loaded (a failed load is the no-WASM path). Long-term
    // mechanism: nothing a number needs waits on a load (built for the engine). Without `governor` nothing changes. backend
    // "wasm" (strict: a failed load throws) is still awaited.
    const deferEngine = options.governor === true && backendPreference !== "wasm";
    let e0 = performance.now();
    // S2 F18: the deferred engine's load starts when threadLoads.ts says (after W_z5; on a slow thread after a number or a finder).
    let kickEngine = null;
    let engineKicked = false;
    const engineLoad = deferEngine
        ? new Promise((r) => {
            kickEngine = r;
        }).then(() => {
            e0 = performance.now();
            return resolveBackend(backendPreference, { wasmJsUrl: options.wasmJsUrl, wasmBinaryUrl: options.wasmBinaryUrl, wasmImporter: options.wasmImporter });
        })
        : null;
    const backendResult = engineLoad
        ? { backend: createUnavailableBackend(), mode: "unavailable" }
        : await resolveBackend(backendPreference, {
            wasmJsUrl: options.wasmJsUrl,
            wasmBinaryUrl: options.wasmBinaryUrl,
            wasmImporter: options.wasmImporter,
        });
    if ("error" in backendResult && backendResult.error)
        pendingErrors.push(backendResult.error);
    const processor = new RppgProcessor(backendResult.backend, sampleRate, windowSec, {
        bpmTrackerConfig: options.bpmTrackerConfig,
        bpmEvidenceQualityProvider: options.bpmEvidenceQualityProvider,
        fixes: options.fixes,
        // With the pulse check on every read withholds the engine's breathing, and experimentalVitals reads
        // breathing from the chest, so the engine does not compute it.
        respiration: pulseCheck == null,
    });
    applyTrackerConfiguration(processor, enableTracker);
    let session = null;
    let disposeLoads = null;
    const waveformBuilder = options.experimental
        ? new WaveformFeatureWindowBuilder()
        : null;
    const waveformController = options.experimental
        ? new WaveformReconstructionController(options.experimental.waveformReconstructor, options.experimental.inferenceIntervalMs)
        : undefined;
    const chestMotion = wantsChestMotion(options) ? new ChestMotion() : null;
    const hrvRegions = wantsHrvTracking(options) && pulseCheck ? new HrvRegionBuffer() : null;
    const runner = new DemoRunner(source, processor, {
        fixes: options.fixes,
        pulseChecker: pulseCheck,
        slowSwitch,
        hrvRegions,
        foreheadPool: options.foreheadPool ?? faceMeshResult.faceMesh != null,
        light: options.light === true && pulseCheck != null,
        chestMotion,
        roi: options.roi,
        roiGeometryProfile: options.roiGeometryProfile,
        sampleRate,
        roiSmoothingAlpha: options.roiSmoothingAlpha ?? 0.25,
        useSkinMask: options.useSkinMask ?? true,
        multiRoiFusion: options.multiRoiFusion,
        // Face tracking on and no explicit roi, unless the caller says otherwise.
        requireFace: options.requireFace ??
            (faceTrackingMode === "face_mesh" && options.roi === undefined),
        fusionProjection: options.fusionProjection,
        roiPixelSampler: options.roiPixelSampler,
        onRoiSamples: (samples) => {
            options.onRoiSamples?.(samples);
            if (!waveformBuilder || !waveformController || !options.experimental)
                return;
            for (const sample of samples)
                waveformBuilder.push(sample);
            const manifest = options.experimental.waveformReconstructor.manifest;
            const window = waveformBuilder.build({
                profileId: manifest.input.profileId,
                channels: manifest.input.channels,
                length: manifest.input.length,
            });
            if (window) {
                waveformController.offer(window);
            }
            else {
                waveformController.reportInputUnavailable(waveformBuilder.lastFailureReason ?? "insufficient_window", waveformBuilder.sampleCount);
            }
        },
        onStats: options.onStats,
        skinRatioSmoothingAlpha: options.skinRatioSmoothingAlpha,
        onDiagnostics: () => {
            session?.emitDiagnostics();
        },
        onError: (error) => {
            session?.recordError({
                code: "processor_error",
                stage: "processor",
                message: error.message,
                timestampMs: error.timestampMs,
                cause: error.cause,
            });
        },
    });
    session = new RppgSession(source, processor, runner, backendResult.mode, faceTrackingMode, {
        onDiagnostics: options.onDiagnostics,
        onError: options.onError,
        reuseDiagnosticsInCallback: !enableTracker,
        pulseCheck,
        passive,
        video: options.video,
        // S3-2: the light meter reads the picture the frame source already drew (no second read of the camera frame).
        ...(source instanceof MediaPipeFaceFrameSource ? { meterPicture: () => source.lastPicture() } : {}),
        rateStore,
        lastReading,
        kindDefaults: kind,
        chestMotion,
        experimentalVitals: options.experimentalVitals === true,
        hrvRegions,
        foreheadPool: options.foreheadPool ?? faceMeshResult.faceMesh != null,
        light: options.light === true && pulseCheck != null,
        backendDegraded: engineLoad ? false : backendResult.mode !== "wasm",
        ...(engineLoad ? { engine: "loading" } : {}),
        faceTrackingDegraded: faceMeshResult.error != null,
        waveformController,
        onDispose: () => {
            closeWorker?.();
            disposeLoads?.();
        },
        slowSwitch,
        ladder: faceMeshResult.faceMesh instanceof FinderLadder ? faceMeshResult.faceMesh : null,
        beforeStart: async () => {
            await startTurn();
            await waveformController?.init();
            await startTurn();
            if (options.ensureVideoPlayback !== false) {
                await ensureVideoPlaying(options.video, {
                    timeoutMs: options.videoPlaybackTimeoutMs,
                });
            }
        },
    });
    if (engineLoad) {
        const s = session;
        // S1d F13: the engine's load counts as a load running for a slow thread's one-at-a-time rule.
        if (faceMeshResult.faceMesh instanceof FinderLadder) {
            const lad = faceMeshResult.faceMesh;
            lad.otherLoading ?? (lad.otherLoading = () => engineKicked && s.engineState() === "loading");
        }
        void engineLoad.then((r) => {
            govSpan("load:engine", e0, performance.now());
            s.useEngine(r);
            // S6 F24: the first frame after the engine is ready is a one-time piece (a turn before it and after it).
            if (source instanceof MediaPipeFaceFrameSource)
                source.governor?.engineReady();
        }, (cause) => {
            govSpan("load:engine (failed)", e0, performance.now());
            s.useEngine({ backend: createUnavailableBackend(), mode: "unavailable", error: { code: "backend_init_failed", stage: "backend", message: describeWasmLoadFailure(cause), timestampMs: Date.now(), cause } });
        });
    }
    {
        const s = session;
        const lad = faceMeshResult.faceMesh instanceof FinderLadder ? faceMeshResult.faceMesh : null;
        const stopLoads = wireThreadLoads({
            governor: source instanceof MediaPipeFaceFrameSource ? source.governor : null,
            ladder: lad,
            startEngine: engineLoad
                ? () => {
                    engineKicked = true;
                    kickEngine?.();
                }
                : null,
            startWorker,
            workerAtStart: governed && (options.faceFinderWorker === true || slowRemembered),
            numberOnScreen: () => lad?.numberOnScreen?.() ?? (s.getPulseCheck()?.verdict === "measured" && s.getPulseCheck()?.bpm != null),
        });
        disposeLoads = stopLoads;
    }
    attachSourceErrorForwarder(source, session);
    for (const error of pendingErrors) {
        session.recordError(error);
    }
    if (options.autoStart !== false) {
        await startTurn();
        await session.start();
    }
    return session;
}
/**
 * The pulse check a session runs with these options: none with `pulseCheck: false`; one that also
 * records its inputs with `recordPulseCheckInputs` (RecordingPulseCheck); else a plain PulseCheck,
 * so with recording off the session runs exactly the check it ran before the option existed.
 */
/** The rule settings a session with the face mesh starts from; an app's own settings win. */
export function meshRuleDefaults(rules) {
    return { ...MESH_RULE_DEFAULTS, ...(rules ?? {}) };
}
export function sessionPulseCheck(options) {
    if (options.pulseCheck === false)
        return null;
    const opts = {
        rules: options.pulseCheckRules,
        resumeFrom: options.pulseCheckResume ?? null,
        personalRate: options.personalRate ?? null,
        personalSpread: options.personalSpread ?? null,
    };
    const rec = options.recordPulseCheckInputs;
    if (rec === true || (rec != null && rec !== false && typeof rec === "object"))
        return new RecordingPulseCheck({
            ...opts,
            seconds: rec === true ? undefined : rec.seconds,
            facePatches: rec === true ? false : rec.facePatches === true,
        });
    return new PulseCheck(opts);
}
async function resolveFaceMesh(faceMeshOption) {
    if (faceMeshOption && faceMeshOption !== "auto" && faceMeshOption !== "off") {
        return { faceMesh: faceMeshOption, error: null };
    }
    if (faceMeshOption === "off") {
        return { faceMesh: null, error: null };
    }
    try {
        // A face model preloadRppg started (rppgPreload.ts) is used when it loaded; else this loads one, as without it.
        const preloaded = takePreloadedFaceModel();
        const faceMesh = (preloaded ? await preloaded : null) ?? (await loadFaceLandmarker());
        return { faceMesh, error: null };
    }
    catch (cause) {
        return {
            faceMesh: null,
            error: {
                code: "face_mesh_init_failed",
                stage: "face_mesh",
                message: cause instanceof Error
                    ? cause.message
                    : "FaceMesh failed to initialize.",
                timestampMs: Date.now(),
                cause,
            },
        };
    }
}
async function resolveBackend(backendPreference, options) {
    // Always load strictly, so the reason it failed is kept. "auto" still falls back to a backend
    // that reads nothing, but now says why through onError: before, a bundler that could not serve
    // the WASM gave a session that ran, found a face and never produced a number, with no error.
    try {
        // The engine preloadRppg started with the same loader options (rppgPreload.ts) is used when it loaded; else
        // (none, other options, or it failed) this loads it, as without it.
        const preloaded = preloadedEngine({ importer: options.wasmImporter, jsUrl: options.wasmJsUrl, binaryUrl: options.wasmBinaryUrl });
        const backend = (preloaded ? await preloaded : null) ??
            (await loadWasmBackend(options.wasmImporter, {
                strict: true,
                jsUrl: options.wasmJsUrl,
                binaryUrl: options.wasmBinaryUrl,
            }));
        if (backend)
            return { backend, mode: "wasm" };
        throw new Error("rPPG WASM backend loaded no pipeline.");
    }
    catch (cause) {
        if (backendPreference === "wasm")
            throw cause;
        return {
            backend: createUnavailableBackend(),
            mode: "unavailable",
            error: {
                code: "backend_init_failed",
                stage: "backend",
                message: describeWasmLoadFailure(cause),
                timestampMs: Date.now(),
                cause,
            },
        };
    }
}
// The loader's message names the URLs; this adds what each one failed with. The telling error is
// not always the last one: when the glue at the first URL loads but its .wasm does not, the loader
// moves on and the last error is just the next URL's not-found.
// Read by shape (RppgWasmLoadError's attemptedUrls and errors), not instanceof, so an error from
// another copy of the loader is described the same way.
function describeWasmLoadFailure(error) {
    if (!(error instanceof Error))
        return "rPPG WASM backend failed to load.";
    const { attemptedUrls, errors } = error;
    if (!Array.isArray(attemptedUrls) || !Array.isArray(errors))
        return error.message;
    const failures = attemptedUrls.map((url, index) => {
        const reason = errors[index];
        return `${url}: ${reason === undefined ? "no error recorded" : String(reason)}`;
    });
    return `${error.message} Errors by URL: ${failures.join("; ")}`;
}
function applyTrackerConfiguration(processor, enableTracker) {
    if (!enableTracker)
        return;
    if (enableTracker === true) {
        processor.enableTracker(55, 150, 200);
        return;
    }
    processor.enableTracker(enableTracker.minBpm ?? 55, enableTracker.maxBpm ?? 150, enableTracker.numParticles ?? 200);
}
function attachSourceErrorForwarder(source, session) {
    const errorSource = source;
    if (typeof errorSource.getLastError !== "function")
        return;
    errorSource.onError = (error) => {
        session.recordError({
            code: error.stage === "face_mesh" ? "face_mesh_init_failed" : "capture_error",
            stage: error.stage,
            message: error.message,
            timestampMs: error.timestampMs,
            cause: error.cause,
        });
    };
}
