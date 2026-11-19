import { type BpmEvidenceQualityProvider, type BpmTrackerConfigV1 } from "./bpmBayesTracker.js";
import { type HarmonicRelation } from "./pulseAnalysis.js";
import { type ResolvedRppgFixSwitches, type RppgFixesOption } from "./fixSwitches.js";
import { type CaptureConfidenceConfig, type CaptureConfidenceResult, type CaptureFrameSample } from "./captureConfidence.js";
export type Backend = {
    newPipeline: (sampleRate: number, windowSec: number) => any;
};
export type BpmEvidenceSource = "backend" | "spectral" | "acf" | "peaks" | "calibrated";
export type FusionSource = "camera" | "muse" | "blend" | "none";
export type BpmEvidence = {
    source: BpmEvidenceSource;
    bpm: number;
    confidence: number;
    harmonicRelation?: HarmonicRelation;
};
export type BpmResolutionDebugEntry = BpmEvidence & {
    score: number;
    sameSupport: number;
    aliasSupport: number;
    ratioToHistory: number | null;
};
export type BpmResolutionResult = {
    bpm: number | null;
    confidence: number;
    winningSources: BpmEvidenceSource[];
    aliasFlag: boolean;
    debug: {
        candidates: BpmResolutionDebugEntry[];
        historyMedian: number | null;
        winner: BpmResolutionDebugEntry | null;
    };
};
export type Metrics = {
    /**
     * Through a session with the pulse check on: the reading (pulseReading.ts), the best estimate there is with its tier
     * (0 to 5, PulseDisplay turns it into a level), from about 8 s with a face in view; null with no face for a second, no
     * frames, or a failed engine. `bpm` keeps its own meaning.
     */
    reading?: {
        bpm: number;
        tier: number;
        source: "check" | "window" | "engine" | "peak" | "argmax" | "prior";
        maxBpm?: number;
    } | null;
    /**
     * Through a session: the one definition of "face in view" (SPEC-R7), false when the frames stopped over a second, the engine
     * failed, or the face has been absent a second (FACE_GONE_RESET_MS); one lost frame is not a face gone. Apps pass it to
     * PulseDisplay.view, as the replay does.
     */
    faceInView?: boolean;
    /**
     * Through a session with a finder ladder (finderLadder.ts): false while the face is in view only by assumption (rung Z, no
     * finder answered the newest frame); apps pass the face to PulseDisplay.view as "unknown" then. Absent otherwise.
     */
    faceKnown?: false;
    /**
     * Through a session (F5, S1c-SPEC M5): the one face state for the library and the page. "gone" only after
     * FACE_GONE_ANSWERS no-face finder answers in a row spanning a second or more; "in" a finder that ran found the face;
     * "unknown" no finder answer (none yet, the assumed box, frames stopped, a failed engine). Apps pass "gone" as face false,
     * "unknown" as "unknown", "in" as true to PulseDisplay.view, and say "No face" only on "gone".
     */
    faceState?: "in" | "gone" | "unknown";
    /**
     * S1d F11, through a session with a finder ladder: the time (performance.now) a verified "gone" began, the first "no face"
     * of a finder that had never found one, which a second finder has since agreed with. Apps hand it to
     * PulseDisplay.noteFaceGoneFrom, which sets the deadline clock back to that moment. Absent otherwise.
     */
    faceGoneFromMs?: number;
    /** Recommended display field. Through a session with the pulse check on (this build's default), null until the check proves a pulse and whenever it no longer backs the rate; otherwise the final fused/calibrated estimate, null during warmup (~10s). An unavailable WASM backend does not make it null: the JavaScript estimators still produce one. To tell whether the WASM backend is running, check the session's `backendMode` or the app adapter's `canPublish`, not this value. */
    bpm?: number | null;
    /** 0 to 1, the engine's own confidence in its estimate. With the pulse check on, `bpm` is already gated by the check, and this value passes through unchanged: it does not say whether `bpm` is shown. With the check off, apps commonly show `bpm` only above a threshold of their choosing. */
    confidence: number;
    /** 0–1 raw signal quality based on skin ratio, motion, and clipping. Low values mean the camera signal is poor regardless of algorithm state. */
    signal_quality: number;
    /** Agreement between spectral and ACF estimators (0–1). Higher = the two methods agree on the same BPM. */
    agreement?: number;
    /** Debug codes explaining the current confidence level (e.g. "low_skin_ratio", "high_motion"). */
    reason_codes?: string[];
    /** Signal-to-noise ratio of the rPPG waveform. */
    snr?: number;
    /** Fraction of ROI pixels classified as skin (0–1). Low values indicate poor face framing or lighting. */
    skin_ratio_mean?: number;
    /** Mean motion level in the ROI. High values indicate the subject is moving too much for reliable estimation. */
    motion_mean?: number;
    /** Mean pixel clipping level. High values indicate overexposure washing out the rPPG signal. */
    clip_mean?: number;
    /** Intermediate: frequency-domain (FFT) BPM estimate. One of the two primary estimators. */
    spectral_bpm?: number | null;
    /** Intermediate: autocorrelation BPM estimate. One of the two primary estimators. */
    acf_bpm?: number | null;
    /** Intermediate: peak-detection BPM estimate. */
    peaks_bpm?: number | null;
    /** Intermediate: blended spectral+ACF estimate before Bayesian tracking. */
    resolved_bpm?: number | null;
    /** Confidence of the resolved (pre-Bayes) estimate. */
    resolved_confidence?: number;
    /** Which estimators contributed to the resolved estimate. */
    winning_sources?: BpmEvidenceSource[];
    /** Whether harmonic aliasing was detected in the frequency spectrum. */
    alias_flag?: boolean;
    /** Bayesian tracker output — temporally smoothed BPM with continuity across frames. */
    bayes_bpm?: number | null;
    /** Confidence of the Bayesian tracker output. */
    bayes_confidence?: number;
    bayes_ambiguity?: number;
    bayes_tracker_config_id?: string;
    bayes_quality_provider_id?: string | null;
    /** Bayesian BPM after online calibration model correction. Used as the basis for `bpm`. */
    calibrated_bpm?: number | null;
    /** Final fused estimate combining camera rPPG with an optional external BPM reference (e.g. Muse headband). Same as `bpm` when no external source is active. */
    fused_bpm?: number | null;
    /** Which source drove the fused estimate: `"camera"`, `"muse"`, `"blend"`, or `"none"`. */
    fused_source?: FusionSource;
    /** Whether the online calibration model has accumulated enough data to correct estimates. */
    calibration_trained?: boolean;
    /** Rolling baseline BPM for relative-change calculations. */
    baseline_bpm?: number | null;
    /** Current BPM delta from the rolling baseline. Positive = elevated above resting rate. */
    baseline_delta?: number | null;
    /** Heart rate variability (RMSSD in ms). Experimental — requires sufficient window length. */
    hrv_rmssd?: number | null;
    /** Estimated respiration rate (breaths/min) derived from the rPPG waveform. Experimental. */
    respiration_rate?: number | null;
    /** Confidence (0..1) of `respiration_rate`; null when no estimate is available. */
    respiration_confidence?: number | null;
    /**
     * 0..1 confidence in the *capture environment* (motion + lighting), distinct
     * from `confidence`/`signal_quality`. Present only when the host feeds frames
     * via {@link RppgProcessor.pushCaptureFrame}. Gate calibration on this and
     * surface `capture_limiting` so the user knows what to fix.
     */
    capture_confidence?: number;
    /** Motion-only component of `capture_confidence` (0..1). */
    capture_motion?: number;
    /** Lighting-only component of `capture_confidence` (0..1). */
    capture_lighting?: number;
    /** Which dimension is holding capture confidence down, or null when fine. */
    capture_limiting?: "motion" | "lighting" | null;
    /** Actionable capture reason codes (e.g. "high_ti", "clipping", "low_light"). */
    capture_reasons?: string[];
};
export type RppgDebugIssueCode = "no_samples_yet" | "insufficient_window" | "no_bpm_yet" | "low_signal_quality" | "low_confidence" | "low_skin_ratio" | "excessive_motion" | "high_clipping";
export type RppgDebugSnapshot = {
    totalSamplesReceived: number;
    windowSampleCount: number;
    windowDurationMs: number;
    lastSampleTimestampMs: number | null;
    lastSampleAgeMs: number | null;
    lastSample: {
        intensity: number;
        r: number;
        g: number;
        b: number;
        skinRatio: number;
        motion: number;
        clipRatio: number;
    } | null;
    backendMetrics: Metrics;
    issues: RppgDebugIssueCode[];
};
export type RppgProcessorBackendFailure = {
    operation: string;
    message: string;
};
export type RppgTracePoint = {
    timestampMs: number;
    intensity: number;
    r: number;
    g: number;
    b: number;
    skinRatio: number;
    motion: number;
    clipRatio: number;
};
export type RppgTraceSnapshot = {
    sampleRate: number;
    windowSec: number;
    totalSamplesReceived: number;
    windowSampleCount: number;
    windowDurationMs: number;
    durationSec: number;
    points: RppgTracePoint[];
    lastSample: RppgDebugSnapshot["lastSample"];
    backendFailure: RppgProcessorBackendFailure | null;
};
/** The samples the processor keeps for its window analysis (heart rate, HRV, breathing), in ms. */
export declare const SAMPLE_HISTORY_MS = 45000;
export declare function museStyleFilter(samples: number[], sampleRate: number): number[];
export declare class MuseCalibrationModel {
    private weights;
    private learningRate;
    private trained;
    isTrained(): boolean;
    predict(spectralBpm: number, acfBpm: number): number;
    train(spectralBpm: number, acfBpm: number, trueBpm: number): void;
    reset(): void;
    getSnapshot(): {
        weights: {
            spectral: number;
            acf: number;
            bias: number;
        };
        trained: boolean;
        learningRate: number;
    };
    loadSnapshot(snapshot: unknown): void;
}
export declare class MuseFusionCalibrator {
    private bias;
    private lastMuseBpm;
    private lastMuseQuality;
    private lastMuseTs;
    private updateCount;
    updateMuse(bpm: number | null, quality?: number | null, timestampMs?: number): void;
    updateCamera(cameraBpm: number | null, cameraQuality?: number | null, timestampMs?: number): void;
    fuse(cameraBpm: number | null, cameraQuality?: number | null, timestampMs?: number): {
        bpm: number | null;
        source: FusionSource;
        bias: number;
    };
    private isMuseFresh;
    getReference(nowMs?: number): {
        bpm: number;
        strength: number;
    } | null;
    getSnapshot(): {
        bias: number;
        updateCount: number;
    };
    loadSnapshot(snapshot: unknown): void;
}
export declare class RppgProcessor {
    private backend;
    private pipeline;
    private readonly samples;
    private readonly bpmHistory;
    private readonly cameraCalibration;
    private readonly fusion;
    private readonly bayesTracker;
    /** Whether the window analysis estimates the breathing rate (constructor option `respiration`). */
    private readonly respiration;
    private readonly channelGain;
    private readonly chromPulse;
    private fusedQuality;
    private captureScorer;
    private lastCapture;
    private baselineBpm;
    private baselineDeviationStartMs;
    private lastBayesUpdateMs;
    /**
     * The window analysis of the samples as they stand. It is a pure function of them, so a second analysis of the
     * same samples (two reads with no sample between) reuses it; any change to the
     * samples bumps samplesVersion and the next analysis computes afresh.
     */
    private windowAnalysis;
    private samplesVersion;
    /**
     * Bumped by every input to the legacy estimate other than the samples (a Muse reading, a reset, a loaded
     * snapshot, the tracker switched on): with samplesVersion it keys advancedCache.
     */
    private advancedInputs;
    /**
     * The legacy estimate (computeAdvancedMetrics) for one set of inputs. It was rerun on every getMetrics() call: a
     * page polling 13 to 17 times a second paid for it 3.6 times per frame (1,409 runs for 388 frames, Chromium,
     * 2026-10-27), its Bayes tracker's prior step alone 31.8% of all CPU, and since each run pushes to the rate
     * history the legacy output moved with the polling rate. The pulse check never reads it.
     */
    private advancedCache;
    private totalSamplesReceived;
    private failedBackendError;
    private failedOperation;
    private disposed;
    /**
     * The engine's clock origin: each pipeline is handed times counted from its first sample, plus ENGINE_TIME_HEADROOM_MS.
     * The Rust engine breaks once a time passes 2^30 ms (about 12.4 days of device uptime, the clock Android gives the
     * frames): its 32-bit time can no longer tell 15 fps frames apart and get_metrics traps. Null until the first sample
     * of a pipeline.
     */
    private engineOriginMs;
    private readonly sampleRate;
    private readonly windowSec;
    /** The fix switches this processor applies (colourProjectionFix, noRateDoubling). */
    readonly fixes: ResolvedRppgFixSwitches;
    /** The last enableTracker arguments, so a pipeline started afresh (resetSignal) tracks again. */
    private trackerSettings;
    constructor(backend: Backend, sampleRate?: number, windowSec?: number, options?: {
        bpmTrackerConfig?: BpmTrackerConfigV1;
        bpmEvidenceQualityProvider?: BpmEvidenceQualityProvider;
        /** Fix switches, all on unless set to false (see fixSwitches.ts). */
        fixes?: RppgFixesOption;
        /** Estimate the breathing rate (default true); a session with the pulse check on turns it off (see PulseAnalysisOptions). */
        respiration?: boolean;
    });
    private newPipeline;
    /**
     * S1d F12: hand the processor the engine that finished loading after the session started (createRppgSession with `governor`).
     * Every later sample goes to its pipeline; the engine's own window starts here (the JavaScript estimators keep theirs), and
     * the tracker settings given before are applied to it. No-op once disposed or failed.
     */
    useBackend(backend: Backend): void;
    enableTracker(minBpm?: number, maxBpm?: number, numParticles?: number): void;
    /**
     * Feed one frame's capture cues (motion + lighting). Returns the current
     * capture-confidence result, which is also folded into `getMetrics()` as the
     * `capture_*` fields. Optional and independent of the RGB/pulse path — hosts
     * that don't call this simply get no `capture_*` metrics. Pass `config` on
     * the first call to tune the scorer.
     */
    pushCaptureFrame(sample: CaptureFrameSample, config?: Partial<CaptureConfidenceConfig>): CaptureConfidenceResult;
    /** Latest capture-confidence result, or null if no frames have been fed. */
    getCaptureConfidence(): CaptureConfidenceResult | null;
    isBackendFailed(): boolean;
    getBackendFailure(): RppgProcessorBackendFailure | null;
    dispose(): void;
    pushSample(timestampMs: number, intensity: number): void;
    /**
     * Push a pre-extracted, fused pulse value from the multi-ROI fuser
     * ({@link MultiRoiRppgFuser}). The fuser already ran CHROM + bandpass per face
     * region and blended them by in-band spectral SNR, so we feed the fused pulse
     * through the intensity path for spectral BPM/HRV and carry the fuser's
     * `fusedSnr` as the quality scalar — the backend's RGB-derived signal_quality
     * doesn't apply once its CHROM stage is bypassed.
     */
    pushFusedSample(timestampMs: number, fusedValue: number, fusedSnr: number): void;
    pushSampleRgb(timestampMs: number, r: number, g: number, b: number, skinRatio?: number): void;
    pushSampleRgbMeta(timestampMs: number, r: number, g: number, b: number, skinRatio?: number, motion?: number, clipRatio?: number): void;
    updateMuseMetrics(bpm: number | null, quality?: number, timestampMs?: number): void;
    /**
     * Start the signal afresh after a break in it (for example the face out of view): drop the
     * sample window and start the engine's pipeline anew, so the next estimate is made only from
     * samples after the break. A window that spans a break counts the missing time as samples, so
     * its sample-rate estimate, and every rate, is scaled down by the share of the window that has
     * samples. The signal models that carry state from sample to sample (channel gain, CHROM, the
     * fused-quality scalar) restart with it; calibration, the rolling baseline, the rate history
     * and the Bayesian tracker are kept, as are the capture-confidence scorer and the backend
     * failure state. No-op once disposed or failed.
     */
    resetSignal(): void;
    resetCalibration(): void;
    getStateSnapshot(): {
        baselineBpm: number | null;
        baselineDeviationStartMs: number | null;
        bpmHistory: number[];
        cameraCalibration: {
            weights: {
                spectral: number;
                acf: number;
                bias: number;
            };
            trained: boolean;
            learningRate: number;
        };
        bayesTracker: import("./bpmBayesTracker.js").BpmBayesSnapshot;
        fusion: {
            bias: number;
            updateCount: number;
        };
    };
    loadStateSnapshot(snapshot: unknown): void;
    /** The heart rate and everything derived with it. Every read analyses the window afresh, as published. */
    getMetrics(): Metrics;
    getDebugSnapshot(nowMs?: number): RppgDebugSnapshot;
    getTraceSnapshot(maxPoints?: number): RppgTraceSnapshot;
    private readBackendMetrics;
    /** A frame time on the engine's own clock (engineOriginMs). */
    private engineTime;
    private assertBackendHealthy;
    private failBackend;
    private releasePipeline;
    private pushLocalSample;
    /**
     * The pulse value the processor keeps for its own window analysis from one colour sample, as published: channel
     * gain then ChromPulseModel, whose X and Y keep an offset of about 1, so alpha's sample-to-sample wander lands in
     * the band; and while that model has no value (its first nine samples) or one near zero, raw green, about a
     * hundred grey levels beside a pulse of about 0.01, a step that stays in the 45 s window.
     */
    private computeLocalRgbIntensity;
    /** analyzePulseWindow over the samples, computed once per set of samples (see windowAnalysis). */
    private analyseWindow;
    private computeAdvancedMetrics;
    private updateBaseline;
}
/**
 * `metrics` with no reading in it, for a cause other than a failed backend (no face in view, an
 * engine that stopped): every estimate and every figure describing the sample window takes its
 * failedMetrics() value, `snr` and `bayes_ambiguity` are dropped, and `reasonCode` is appended to
 * the reason codes. What belongs to the person or the host is kept: the rolling baseline,
 * calibration state, the tracker configuration ids and the `capture_*` fields fed through
 * pushCaptureFrame.
 */
export declare function withoutReading(metrics: Metrics, reasonCode: string): Metrics;
//# sourceMappingURL=rppgProcessor.d.ts.map