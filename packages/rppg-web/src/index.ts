/**
 * Elata rPPG for the browser: camera-based pulse estimation, WASM backend, and
 * session helpers. Prefer {@link createRppgSession} for new apps; see `llms.txt`
 * in the package root for constraints (secure context, Vite WASM patterns).
 */
export {
	RppgProcessor,
	MuseCalibrationModel,
	MuseFusionCalibrator,
	museStyleFilter,
} from "./rppgProcessor";
export type {
	Backend,
	Metrics,
	BpmEvidence,
	BpmEvidenceSource,
	BpmResolutionResult,
	FusionSource,
	RppgDebugIssueCode,
	RppgDebugSnapshot,
	RppgProcessorBackendFailure,
	RppgTracePoint,
	RppgTraceSnapshot,
} from "./rppgProcessor";
export {
	BpmBayesTracker,
	DEFAULT_BPM_TRACKER_CONFIG_V1,
	parseBpmTrackerConfigV1,
} from "./bpmBayesTracker";
export type {
	BpmTrackerConfigV1,
	BpmEvidenceQuality,
	BpmEvidenceQualityProvider,
	BpmBayesSnapshot,
	EstimatorMeasurement,
	TrackerReferenceOrigin,
	TrackerReferenceState,
	TrackerEstimate,
	TrackerContext,
	TrackerSource,
	HarmonicMode,
} from "./bpmBayesTracker";
export { DemoRunner } from "./demoRunner";
export { EYE_MESH, eyeOpening } from "./eyeOpening";
export type {
	DemoRunnerOptions,
	DemoRunnerDiagnostics,
	DemoRunnerDropReason,
} from "./demoRunner";
export { MediaPipeFrameSource } from "./mediaPipeFrameSource";
export { MediaPipeFaceFrameSource } from "./mediaPipeFaceFrameSource";
export { loadFaceLandmarker } from "./mediapipeLoader";
export type {
	FaceLandmarkerLike,
	FaceLandmarkerResult,
	LoadFaceLandmarkerOptions,
} from "./mediapipeLoader";
export { averageGreenInROI } from "./frameSource";
export type {
	FrameSource,
	Frame,
	ROI,
	FrameBlendshape,
	FaceLandmarkPoint,
} from "./frameSource";
export { AffectTracker } from "./affectTracker";
export type { AffectBaseline, AffectTrackerOptions } from "./affectTracker";
export {
	BaselineCalibrator,
	DEFAULT_BASELINE_CALIBRATOR_CONFIG,
} from "./baselineCalibrator";
export type {
	BaselineCalibratorConfig,
	BaselineCalibrationResult,
	CalibrationCaptureGate,
	CalibrationStall,
} from "./baselineCalibrator";
export {
	CAPTURE_MOTION_RELIABILITY,
	CaptureConfidenceScorer,
	DEFAULT_CAPTURE_CONFIDENCE_CONFIG,
	scoreCaptureFeatures,
} from "./captureConfidence";
export type {
	CaptureConfidenceConfig,
	CaptureConfidenceResult,
	CaptureFeatureInputs,
	CaptureFrameSample,
	CaptureLimiting,
} from "./captureConfidence";
export { preloadRppg } from "./rppgPreload";
export type { PreloadRppgOptions } from "./rppgPreload";
export { loadWasmBackend } from "./wasmBackend";
export { createUnavailableBackend } from "./wasmBackend";
export type { LoadWasmBackendOptions, WasmImporter } from "./wasmBackend";
export {
	createRppgSession,
	RppgSession,
} from "./rppgSession";
export type {
	CreateRppgSessionOptions,
	ExperimentalHrvWindow,
	ExperimentalVitals,
	RppgSessionBackendMode,
	RppgSessionBackendPreference,
	RppgSessionDiagnostics,
	RppgSessionError,
	RppgSessionErrorCode,
	RppgSessionFaceTrackingMode,
	RppgSessionIssueCode,
	RppgSessionState,
	RppgSessionStatePhase,
	RppgSessionStateReason,
	RppgSessionStateStatus,
} from "./rppgSession";
export {
	createManagedRppgSession,
	ManagedRppgSession,
} from "./managedRppgSession";
export type {
	CreateManagedRppgSessionOptions,
	ManagedRppgSessionState,
	ManagedRppgSessionStatus,
} from "./managedRppgSession";
export { computeWaveformPeriodicityProfile } from "./rppgDiagnostics";
export { computeTraceWaveformDebug } from "./rppgDiagnostics";
export type {
	WaveformPeriodicityProfile,
	RppgTraceWaveformDebug,
	ComputeTraceWaveformDebugOptions,
} from "./rppgDiagnostics";
export {
	dejitterFrameTimes,
	frameGaps,
	HRV_GAP_MS,
	HRV_MIN_SNR_DB,
	HRV_TRACK_HALF_HZ,
	HrvRegionBuffer,
	hrvFromBeats,
	hrvFromRegions,
} from "./hrvTracking";
export type { HrvRegionFrame, HrvWindowOptions, HrvWindowResult } from "./hrvTracking";
export {
	analyzePulseWindow,
	calculateBpmViaAutocorrelation,
	cleanNnIntervalsMs,
	computeRmssdMs,
	detectBeatsViaHilbertPhase,
	detectPeaks,
	estimateDominantBpm,
	refinePeakByInterpolation,
	rmssdFromPeaks,
	temporalNormalize,
} from "./pulseAnalysis";
export type {
	HarmonicRelation,
	HilbertBeatOptions,
	HilbertBeatResult,
	PulseAcfResult,
	PulseEstimatorResult,
	PulsePeak,
	PulseWindowAnalysis,
	PulseWindowSample,
} from "./pulseAnalysis";
export {
	amplitudeEnvelope,
	dominantInBand,
	estimateRespiration,
	resampleTachogram,
} from "./respirationAnalysis";
export type {
	RespCueEstimate,
	RespirationEstimate,
	RespirationInput,
	RespSource,
} from "./respirationAnalysis";
export {
	Bandpass,
	ChannelGainController,
	ChromPulseModel,
	computeSignalSnrDb,
	PosPulseModel,
	spectralSnr,
	zeroPhaseBandpass,
} from "./rppgSignalModel";
export { FUSION_ROIS, MultiRoiRppgFuser } from "./multiRoiFusion";
export type {
	FusionProjection,
	FusionRoiName,
	MultiRoiFusionResult,
	RoiRgbSample,
} from "./multiRoiFusion";
export {
	applyNoReferenceDisplayGuard,
	shouldAllowDisplayJumpReset,
} from "./displayGuard";
export type { NoReferenceDisplayGuardDecision } from "./displayGuard";
export {
	affectStress,
	blendshapeValenceArousal,
	classifyAffectLabel,
	fuseAffect,
	physiologyArousal,
} from "./affect";
export type {
	AffectLabel,
	AffectState,
	FaceBlendshapeCategory,
	ValenceArousal,
} from "./affect";
export { DisplayBpmTracker } from "./displayBpm";
export type {
	DisplayBpmOptions,
	DisplayBpmStatus,
	DisplayBpmUpdate,
	DisplayBpmUpdateContext,
} from "./displayBpm";
export {
	computeFaceRoiRects,
	computeFusionSubRois,
	drawFaceOverlay,
	FACE_ROI_FRACTIONS,
	FUSION_ROI_NAMES,
} from "./faceRoiOverlay";
export type {
	DrawFaceOverlayOptions,
	FaceRoiName,
	LandmarkLike,
	MeshConnection,
} from "./faceRoiOverlay";
export {
	ELATA_FACE_YCBCR_V1_FRACTIONS,
	ELATA_FACE_YCBCR_V1_PROFILE,
	MCD_PROXY_INPUT_V1_FRACTIONS,
	MCD_PROXY_INPUT_V1_PROFILE,
	TRADELOCK_LIVE_FOREHEAD_V1_PROFILE,
	computeFractionalFaceRoiRects,
} from "./roiProfile";
export type {
	FaceRoiFraction,
	FaceRoiFractions,
	RoiGeometryProfile,
} from "./roiProfile";
export {
	ELATA_YCBCR_V1_PIXEL_SAMPLER,
	TRADELOCK_RGB_WEIGHTED_V1_PIXEL_SAMPLER,
	isTradeLockSkinPixel,
	isYcbcrSkinPixel,
	sampleRppgRoi,
	tradeLockSpatialWeight,
} from "./roiPixelSampler";
export type {
	RoiPixelSampler,
	RppgRoiSampleV1,
	RppgRoiStatistics,
} from "./roiPixelSampler";
export {
	MCD_WAVEFORM_CHANNELS,
	MCD_WAVEFORM_ROIS,
	WaveformFeatureWindowBuilder,
} from "./waveformFeatureWindow";
export type {
	RppgModelDiagnosticsV1,
	RppgModelFallbackReason,
	WaveformFeatureWindowV1,
	WaveformModelManifestV1,
	WaveformModelStatus,
	WaveformReconstructionV1,
	WaveformReconstructor,
} from "./waveformModel";
export { WaveformModelError } from "./waveformModel";
export type { WaveformWindowFailureReason } from "./waveformFeatureWindow";
export { WaveformReconstructionController } from "./waveformReconstructionController";
export {
	createWaveformMorphologyBaseline,
	extractWaveformMorphology,
} from "./waveformMorphology";
export type {
	WaveformMorphologyBaselineV1,
	WaveformMorphologySource,
	WaveformMorphologyV1,
} from "./waveformMorphology";
export {
	createPhysiologyInterpreter,
	DEFAULT_PHYSIOLOGY_INTERPRETER_CONFIG_V1,
	normalizePhysiologyFeatures,
} from "./physiologyFeatures";
export type {
	PhysiologyBaselineV1,
	PhysiologyFeaturesV1,
	PhysiologyInterpretationV1,
	PhysiologyInterpreter,
	PhysiologyInterpreterConfigV1,
	PhysiologyState,
} from "./physiologyFeatures";
export {
	DEFAULT_FRAMING_THRESHOLDS,
	PUBLISHED_FRAMING_THRESHOLDS,
	FRAMING_MESSAGES,
	faceBoxFromLandmarks,
	faceFramingFromBox,
	padFaceBoxToHead,
} from "./faceFraming";
export type {
	FaceBox,
	FramingCode,
	FramingGuidance,
	FramingThresholds,
} from "./faceFraming";
export { normalizeRppgError } from "./rppgErrors";
export type {
	RppgNormalizedError,
	RppgNormalizedErrorCode,
} from "./rppgErrors";
export {
	createRppgAppAdapter,
	createRppgAppMonitor,
	RppgAppAdapter,
	RppgAppMonitor,
} from "./rppgAppAdapter";
export type {
	CreateRppgAppAdapterOptions,
	CreateRppgAppMonitorOptions,
	RppgAppAdapterSource,
	RppgAppGuidance,
	RppgAppGuidanceCode,
	RppgAppSnapshot,
	RppgAppSnapshotListener,
	RppgAppStatus,
} from "./rppgAppAdapter";
export { ensureVideoPlaying } from "./videoPlayback";
export type { EnsureVideoPlayingOptions } from "./videoPlayback";
export { RppgGatingController } from "./rppgGating";
export type {
	RppgGatingInputs,
	RppgGatingOptions,
	RppgGatingOutput,
	RppgGatingState,
	RppgGuidanceCode,
} from "./rppgGating";
export { replayBayesSession } from "./rppgReplay";
export type {
	ReplayEstimatorSample,
	ReplaySyncSample,
	ReplayPairEvent,
	ReplayDebugSession,
	ReplayPoint,
	ReplayWindowSummary,
	ReplayBayesSessionResult,
} from "./rppgReplay";
export { RppgSessionRecorder } from "./rppgSessionRecorder";
export type {
	RppgRecorderOptions,
	RecordMetricsContext,
} from "./rppgSessionRecorder";
export {
	aggregateComparisons,
	maeOf,
	summarizeReplaySession,
} from "./replayBenchmark";
export type {
	AbsErrorAccumulator,
	CorpusComparison,
	SessionComparison,
} from "./replayBenchmark";
export {
	PulseCheck,
	type PulseCheckState,
	type PulseCheckResume,
	type PulseCheckRules,
	type ResolvedPulseCheckRules,
	PULSE_CHECK_RULE_NAMES,
	resolvePulseCheckRules,
	shownPulseBpm,
	pulseCheckCause,
	pulseCheckColourDamaged,
	BlinkDetector,
	type BlinkCheck,
	BLINK_RISE,
	BLINK_BASE_MS,
	BLINK_MAX_MS,
	BLINK_SMALL_FLOOR,
	BLINK_SMALL_K,
	BLINK_SMALL_POWER,
	BLINK_SMALL_WINDOW_MS,
	eyeBlink,
	type PulseCheckCause,
	streakNeeded,
	countingStreak,
	pulseProgress,
	steadyLightAllows,
	STEADY_LIGHT_MAX_STEPS,
	BUILDING_MIN_SNR_DB,
	COHERENT_BUILDING_STREAK,
	SHORT_BUILDING_STREAK,
	buildingStreak,
	relockVerdict,
	RELOCK_MS,
	RELOCK_STREAK,
	RELOCK_MIN_SNR_DB,
	HEAD_LANDMARKS,
	headCentre,
	type HeadPosition,
	type HeadRow,
} from "./pulseCheck";
export {
	PassiveReader,
	type PassiveOptions,
	type PassiveReading,
	PASSIVE_DEFAULTS,
	PASSIVE_EVERY_S,
	PASSIVE_HALF_AGREE_BPM,
	PASSIVE_MIN_SNR_DB,
	PASSIVE_RECENT_AGREE_BPM,
	PASSIVE_RECENT_S,
	PASSIVE_RESET_GAP_MS,
	PASSIVE_WINDOW_S,
	rawRoiSampleOf,
} from "./passiveReader";
export {
	PulseDisplay,
	type PulseDisplayView,
	PULSE_DISPLAY_MEDIAN_MS,
	PULSE_DISPLAY_HYST_HOLD_MS,
	PULSE_DISPLAY_BAND_BPM,
	PULSE_DISPLAY_LIVE_MS,
	PULSE_DISPLAY_RECENT_MS,
	PULSE_DISPLAY_RECOMMENDED,
	PULSE_DISPLAY_SHOW_EVERY_MS,
	type LevelCuts,
	type ReadingLevel,
	levelOf,
	READING_HELD_LOW_MS,
	type DisplayState,
	formatAge,
	READING_FORCE_FIRST_MS,
	READING_FORCE_GAP_MS,
	READING_LIVE_MS,
	READING_FACE_STEP_MAX_MS,
	READING_FORCE_MARGIN_CALLS,
	READING_FORCE_MARGIN_WINDOW_MS,
	READING_FORCE_MARGIN_FACTOR,
	READING_FORCE_MARGIN_MAX_MS,
	READING_LOW_WAITS,
	READING_PAUSE_ON_GAP,
	READING_RETURN_RESTART_MS,
	READING_RETURN_ON_VISIBLE,
	READING_AGE_LABEL_MS,
	READING_LOW_STEADY_MS,
	READING_CLOCK_HOLE_MS,
	type CameraState,
	type FaceState,
	READING_FORCE_ANY_BEST,
	READING_LOW_STEADY_BPM,
	UNCALIBRATED_LEVEL_CUTS,
	UNTESTED_LEVEL_CUTS,
} from "./pulseDisplay";
export {
	CameraAliveMeter,
	CAMERA_STALL_MS,
	METER_LATE_MS,
	DISPLAY_TICK_MS,
	startDisplayTick,
	type DisplayTickOptions,
	DEADLINE_UNREAD_MS,
	type DeadlineMiss,
	type TickTimer,
	type MeterTrack,
	type MeterVideo,
} from "./displayTick";
export {
	FrameHealth,
	type FrameHealthCheck,
	FRAME_CLOCK_CHECK_MS,
	FRAME_CLOCK_RATIO_MAX,
	FRAME_CLOCK_RATIO_MIN,
	FRAME_TIME_REPEATS,
	PICTURE_FROZEN_FRAMES,
	PICTURE_FLAT_LEVELS,
	PICTURE_FROZEN_MS,
	PICTURE_SAMPLE_PIXELS,
	READ_FAILS_STALLED,
} from "./frameHealth";
export {
	binomCdf,
	calibrateLevels,
	type ClassFit,
	isRight,
	type KindLevelCuts,
	LEVEL_RIGHT,
	type LevelBand,
	type ReadingClass,
	readingClass,
	LEVEL_DROP_P,
	LEVEL_HIGH_WITHIN,
	LEVEL_MEDIUM_WITHIN,
	LEVEL_MIN_REFS,
	LEVEL_MIN_ROWS,
	LEVEL_WITHIN_BPM,
	type LevelRow,
	type PulseReading,
	READING_FALLBACK_S,
	READING_PEAK_FALLBACK,
	READING_FIRST_S,
	type ReadingFlag,
	type ReadingTier,
	readingFlags,
	readingOf,
	screenLevel,
} from "./pulseReading";
export {
	AGREEING_RULES_OFF,
	agreeingOffByDefault,
	AUDIT_RULES_OFF,
	auditOffByDefault,
	LEVEL_CUTS_BY_KIND,
	LEVELS_BY_KIND,
	type KindLevelFit,
	kindLevelCuts,
	kindReadingDisplayOptions,
	browserName,
	type BrowserName,
	type DeviceClass,
	type DeviceKind,
	type DeviceKindInput,
	deviceClass,
	deviceKindName,
	DISPLAY_BY_KIND,
	DISPLAY_SMOOTH,
	DISPLAY_TODAY,
	displaySmoothByDefault,
	type Engine,
	engineOf,
	fpsCeilingByDefault,
	KIND_EVIDENCE,
	type KindDefaults,
	type KindDisplayOptions,
	type KindSwitch,
	kindDefaults,
	kindDisplayOptions,
	kindPulseCheckRules,
	localSpreadByDefault,
	MESH_RULE_DEFAULTS,
	resolveDeviceKind,
	TOOLBOX_FILTER_BY_KIND,
	toolboxFilterByDefault,
	trackerByDefault,
	UNPROVEN_ON,
} from "./kindDefaults";
export {
	butterBandpass1,
	filtfilt2,
	pulseDetrend,
	smoothnessPriorDetrend,
	TOOLBOX_BAND_HZ,
	TOOLBOX_DETREND_LAMBDA,
	type ToolboxFilter,
	toolboxPostFilter,
} from "./pulseCheckCore";
export {
	SlowSwitch,
	type SlowSwitchRecord,
	SLOW_SWITCH_AFTER_S,
	SLOW_SWITCH_FPS,
	SLOW_SWITCH_RULES,
	SLOW_SWITCH_WINDOW_S,
	SLOW_SWITCH_WARMUP_MS,
} from "./slowSwitch";
export {
	RecordingPulseCheck,
	replayPulseCheck,
	serializePulseCheckRecording,
	parsePulseCheckRecording,
	PULSE_CHECK_RECORDING_FORMAT,
	PULSE_CHECK_RECORDING_VERSION,
	PULSE_CHECK_RECORDING_SECONDS,
	PULSE_CHECK_RECORDING_EVENTS_PER_SECOND,
	type PulseCheckRecording,
	type PulseCheckInputEvent,
	type PulseCheckRgb,
	type PulseCheckReadReason,
	type PulseCheckReplay,
	type PulseCheckReplayRead,
	type PulseCheckReplayEvaluation,
} from "./pulseCheckRecording";
export {
	breathingFromMotion,
	ChestMotion,
	type ChestSample,
	chestBox,
	CHEST_BOX_BOTTOM,
	CHEST_BOX_TOP,
	CHEST_BOX_WIDTH,
	CHEST_BREATH_BAND_HZ,
	CHEST_BREATH_WINDOW_S,
	verticalShift,
} from "./chestBreathing";
export {
	FIX_SWITCH_NAMES,
	type ResolvedRppgFixSwitches,
	type RppgFixesOption,
	type RppgFixSwitches,
	resolveFixSwitches,
} from "./fixSwitches";
export { RPPG_WEB_BUILD_VERSION } from "./buildInfo";

export { ForeheadPool, FOREHEAD_TAU_SKIN, FOREHEAD_TAU_SWING, FOREHEAD_PRUNE } from "./foreheadPool";
export { foreheadPoolFromFrame, FOREHEAD_POOL_SIZE } from "./facePatches";

export {
	CENTRE_BOX,
	type FaceLight,
	LIGHT_CLIP_MAX,
	LIGHT_LATCH_MS,
	LIGHT_START,
	type LightLevel,
	type LightState,
	RED_CLIP_LEVEL,
	centreLightFromFrame,
	faceLightFromFrame,
	lightAfter,
	lumaOfRgb,
} from "./lightLevel";
export {
	LAST_RATE_KEY,
	LAST_RATE_MAX_AGE_MS,
	type LastRateStore,
	type LastReading,
	PERSONAL_RATE_MAX_AGE_MS,
	PERSONAL_RATE_HALF_LIFE_DAYS,
	PERSONAL_RATE_SESSIONS,
	readLastReading,
	readPersonalPrior,
	readPersonalRate,
	writeLastReading,
} from "./lastRate";
export {
	ADVICE_HOLD_MS,
	ADVICE_TEXT,
	type Advice,
	adviceFor,
	BLINK_ASK_S,
	type CoachInput,
	cameraStarved,
	type GuideCause,
	needsYou,
	PulseGuide,
	shownAfter,
} from "./pulseGuide";
export * from "./camera";
export {
	BACKGROUND_HOLD_MS,
	BACKGROUND_MAX_BURST_MS,
	BackgroundDuty,
	type BackgroundBurst,
	type BackgroundDutyOptions,
	type BackgroundFrameFeed,
	type BackgroundReadingMark,
	createBackgroundFrameFeed,
} from "./backgroundFrames";
export {
	ASSUMED_BOX_H,
	ASSUMED_BOX_W,
	boxCorners,
	type FinderAnswer,
	FinderLadder,
	type LadderChange,
	type LadderFinder,
	type LadderRung,
	type LadderSelfCheck,
	LADDER_KEEP_FACTOR,
	LADDER_KEEP_MAX_MS,
	LADDER_KEEP_MIN_MS,
	LADDER_READY_MS,
	LADDER_SILENT_MS,
	LADDER_THROWS,
	LADDER_COPY_EVERY_MS,
	LADDER_COPY_W,
	LADDER_RECHECK_MS,
	LADDER_SECOND_OPINION,
	copyFrame,
	finderCanvas,
	type FrameCopier,
	mediaPipeRung,
	asyncLadderFinder,
	type AsyncFinderLike,
	READING_ASSUME_FACE,
} from "./finderLadder";
export { wireThreadLoads, THREAD_LOADS_POLL_MS } from "./threadLoads";
export {
	AnalysisGovernor,
	GOV_FAST_MS,
	GOV_LOAD_BAR_MS,
	GOV_LOAD_STRETCH_RATIO,
	GOV_MEASURE_MS,
	type ThreadMeasure,
	GOVERNOR_RUNGS,
	GOVERNOR_SHED_MS,
	GOVERNOR_UP_AFTER_MS,
	GOVERNOR_UP_MS,
	GOVERNOR_WINDOW,
	GOV_JOB_PERIOD_FACTOR,
	GOV_UNIT_MS,
	GOV_VIEW_LATE_TICKS,
	type GovernorCheck,
	type JobWork,
	type GovernorPlan,
	type GovernorRung,
	type GovernorStep,
} from "./governor";
export type { RppgSelfCheck } from "./rppgSession";
// S4-SPEC L1: the one video frame loop per video element (the only caller of requestVideoFrameCallback).
export { frameLoopFor, VideoFrameLoop, type LoopFrame, type FrameTaker, type FrameLoopCheck, type FrameLoopDeps, type VideoFrameMeta } from "./videoFrameLoop";
