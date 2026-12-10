import { LIGHT_CLIP_MAX, type LightLevel } from "./lightLevel";
import type {
	FrameSource,
	FrameSourceError,
	FrameSourceWithErrors,
} from "./frameSource";
import { MediaPipeFaceFrameSource } from "./mediaPipeFaceFrameSource";
import { smallFaceZoomFor } from "./zoomFinder";
import { MediaPipeFrameSource } from "./mediaPipeFrameSource";
import {
	defaultLastRateStore,
	type LastRateStore,
	type LastReading,
	lastReadingResume,
	readLastReading,
	readPersonalPrior,
	writeLastReading,
} from "./lastRate";
import { loadFaceLandmarker, type FaceLandmarkerLike, type LoadFaceLandmarkerOptions } from "./mediapipeLoader";
import { loadBoxFinder } from "./boxFinder";
import { faceFinderFor, probeWebgl } from "./webglProbe";
import { type DeviceKindInput, type KindDefaults, kindDefaults } from "./kindDefaults";
import {
	PulseCheck,
	type PulseCheckResume,
	type PulseCheckRules,
	type PulseCheckState,
	type ResolvedPulseCheckRules,
	pulseCheckCause,
	pulseCheckColourDamaged,
	shownPulseBpm,
} from "./pulseCheck";
import {
	type PulseCheckReadReason,
	type PulseCheckRecording,
	RecordingPulseCheck,
} from "./pulseCheckRecording";
import {
	type PassiveOptions,
	type PassiveReader,
	type PassiveReading,
	passiveReaderFor,
} from "./passiveReader";
import { type BackgroundBurst, BackgroundDuty } from "./backgroundFrames";
import { ensureVideoPlaying } from "./videoPlayback";
import {
	type CoachInput,
	cameraStarved,
	MOVE_WINDOW_MS,
	meter,
	movementOf,
	MOVE_NOW_WINDOW_MS,
} from "./pulseGuide";
import {
	RppgProcessor,
	type Metrics,
	type RppgDebugIssueCode,
	type RppgDebugSnapshot,
	type RppgProcessorBackendFailure,
	type RppgTraceSnapshot,
	withoutReading,
} from "./rppgProcessor";
import {
	loadWasmBackend,
	createUnavailableBackend,
	type Backend,
	type RppgWasmLoadError,
	type WasmImporter,
} from "./wasmBackend";
import {
	DemoRunner,
	FACE_GONE_RESET_MS,
	FRAME_GAP_MS,
	type DemoRunnerDiagnostics,
	type DemoRunnerError,
	type DemoRunnerOptions,
} from "./demoRunner";
import type {
	BpmEvidenceQualityProvider,
	BpmTrackerConfigV1,
} from "./bpmBayesTracker";
import { WaveformFeatureWindowBuilder } from "./waveformFeatureWindow";
import type {
	RppgModelDiagnosticsV1,
	WaveformReconstructionV1,
	WaveformReconstructor,
} from "./waveformModel";
import { WaveformReconstructionController } from "./waveformReconstructionController";

export type RppgSessionBackendPreference = "auto" | "wasm";
export type RppgSessionBackendMode = "wasm" | "unavailable";
export type RppgSessionFaceTrackingMode = "face_mesh" | "video_frame";
export type RppgSessionIssueCode =
	| RppgDebugIssueCode
	| "backend_unavailable"
	| "face_mesh_unavailable"
	| "processor_failed";
export type RppgSessionErrorCode =
	| "backend_init_failed"
	| "face_mesh_init_failed"
	/** The pulse check is on and the face finder's files are not served (`npx elata-rppg-assets public` not run). */
	| "no_face_finder_assets"
	| "capture_error"
	| "processor_error";

export type RppgSessionStateStatus = "running" | "degraded" | "failed";
export type RppgSessionStatePhase = "none" | "startup" | "runtime";
export type RppgSessionStateReason =
	| RppgSessionIssueCode
	| RppgSessionErrorCode
	| null;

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
	 * The camera is off by evidence (RppgSession.cameraState "off": no frame for over FRAME_GAP_MS and the track ended or
	 * muted, the page hidden, or no frame ever), so `getMetrics()` reports no rate: the moment a status should say the camera
	 * has stopped sending. Frames that come seconds apart on a slow device are not this.
	 */
	framesStopped: boolean;
	modelDiagnostics?: RppgModelDiagnosticsV1 | null;
};

export type CreateRppgSessionOptions = Omit<
	DemoRunnerOptions,
	"onDiagnostics" | "onError" | "pulseChecker" | "foreheadPool" | "requireFace"
> & {
	video: HTMLVideoElement;
	/**
	 * The real-pulse check (see pulseCheck.ts). On unless false. A heart rate
	 * is reported only while the check has proven a real pulse (the forehead and both cheeks
	 * agree on one rate, clearly above the noise, over 8 one-second windows, and the newest
	 * 8 seconds still back it), and the reported rate is the one the check measured. HRV and
	 * breathing are withheld while it is on. `false`: the SDK's own rate, as published. It needs face tracking: with `faceMesh: "off"` (or when the face
	 * finder failed to load) there are no face regions to check, so no heart rate is reported.
	 */
	pulseCheck?: boolean;
	/**
	 * The device the session's rules are read from, in place of `navigator` (tests and replays). With `pulseCheck`, the
	 * session runs the rules of this device kind, the operating system plus the browser engine (kindDefaults.ts);
	 * `getKindDefaults()` says which kind and rules were used.
	 */
	device?: DeviceKindInput;
	/**
	 * With `pulseCheck`: the rate the previous session proved (its getPulseCheckResume),
	 * when this session replaces it after a camera restart. The same heart then shows again about 6 s in instead of 16,
	 * if it is within FOLLOW_BPM of that rate and that rate is at most FOLLOW_RESUME_MS old. Leave out otherwise.
	 */
	pulseCheckResume?: PulseCheckResume | null;
	/**
	 * With `pulseCheck`: keep the last proven rate on the device and start the next session from it (lastRate.ts), so
	 * the first number comes sooner when the heart is near it, and `getLastReading()` gives it for the display. On
	 * unless false; an object passes the app's own store (null keeps nothing). A `pulseCheckResume` given takes priority.
	 */
	rememberRate?: boolean | { store: LastRateStore | null };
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
	 * Keep reading frames while the page is hidden (backgroundFrames.ts): the camera track is read in a Web Worker and
	 * each frame handed to the same analysis, so the pulse check and the passive reader continue behind other tabs and
	 * apps. Off unless true; with the face mesh only; where the browser cannot read the track in a worker (no
	 * MediaStreamTrackProcessor) nothing changes. A visible page reads frames as without it.
	 */
	backgroundFrames?: boolean;
	/**
	 * With `backgroundFrames`: while hidden, measure in bursts every this many ms instead of all the time (BackgroundDuty
	 * in backgroundFrames.ts, as a wrist reads heart rate in the day): each burst until a reading stands plus
	 * BACKGROUND_HOLD_MS, at most BACKGROUND_MAX_BURST_MS; between bursts the camera stays open and no frame is analysed.
	 * Left out or 0: all the time, as before.
	 */
	backgroundEveryMs?: number;
	/**
	 * Small-face zoom (zoomFinder.ts), on unless false: after 2 s with no face in the whole frame, every other face finder
	 * call looks in a half-frame window, so a face too small for the finder (far from a low-resolution camera) is found.
	 * With the SDK's own face mesh only: never with the no-WebGL box finder (it answers with an earlier frame's picture). A
	 * `faceMesh` object the app passes in is zoomed only with `true`, and only if it answers for the picture it is handed.
	 * False: every frame goes to the finder whole.
	 */
	smallFaceZoom?: boolean;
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
	recordPulseCheckInputs?:
		| boolean
		| { seconds?: number; facePatches?: boolean };
	bpmTrackerConfig?: BpmTrackerConfigV1;
	bpmEvidenceQualityProvider?: BpmEvidenceQualityProvider;
	experimental?: {
		waveformReconstructor: WaveformReconstructor;
		inferenceIntervalMs?: number;
	};
	sampleRate?: number;
	windowSec?: number;
	backend?: RppgSessionBackendPreference;
	/**
	 * Face ROI mode.
	 * - `"off"`, uses the full video frame as the ROI. No MediaPipe dependency,
	 *   no extra download. Good enough when the face fills most of the frame.
	 *   Best choice for quick integration or when minimizing bundle size.
	 * - `"auto"`, loads MediaPipe FaceMesh (~3 MB) for a tighter face-crop ROI,
	 *   which improves signal quality when the user moves or is smaller in frame.
	 *   Falls back to `"off"` (video_frame mode) silently if MediaPipe fails to
	 *   load. Check `diagnostics.faceTrackingMode` to confirm which mode is
	 *   active: `"face_mesh"` means MediaPipe loaded; `"video_frame"` means it
	 *   fell back. With no WebGL in the browser (the landmarker cannot run there) it loads a WebGL-free face
	 *   box finder from `noWebglAssets` instead; if that cannot load either, the guide input says so
	 *   (`noFaceFinder`, advice `no_face_finder`).
	 * - A `FaceLandmarkerLike` instance, bring your own pre-loaded FaceLandmarker.
	 */
	faceMesh?: FaceLandmarkerLike | "auto" | "off";
	/**
	 * Where the face landmarker's files are loaded from (with `faceMesh: "auto"`). Default: the
	 * page's own origin, DEFAULT_LANDMARKER_ASSET_BASE. Pass `{ assetBase }` for another folder, or
	 * GOOGLE_HOSTED_LANDMARKER to opt in to Google's hosts.
	 */
	landmarkerAssets?: LoadFaceLandmarkerOptions;
	/**
	 * Where the WebGL-free face finder's files are loaded from (with `faceMesh: "auto"`, only in a browser with no
	 * WebGL). Default: the page's own origin, "/elata-rppg/nowebgl" (the elata-rppg-assets command fills it).
	 */
	noWebglAssets?: { assetBase?: string };
	ensureVideoPlayback?: boolean;
	videoPlaybackTimeoutMs?: number;
	enableTracker?:
		| boolean
		| {
				minBpm?: number;
				maxBpm?: number;
				numParticles?: number;
		  };
	/**
	 * Whether to start the session immediately after creation. Defaults to `true`.
	 * Pass `false` to defer capture until you call `session.start()` manually -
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
	faceTrackingDegraded?: boolean;
	beforeStart?: () => Promise<void>;
	waveformController?: WaveformReconstructionController;
	/** Run once when the session is disposed. */
	onDispose?: () => void;
	/** No face finder can run here: no WebGL and the WebGL-free finder did not load (the guide's noFaceFinder). */
	noFaceFinder?: boolean;
	pulseCheck?: PulseCheck | null;
	/** With `passive`, the passive reader fed from the pulse check. */
	passive?: PassiveReader | null;
	/** The video the session reads, for the guide's light meter and the camera's exposure. */
	video?: HTMLVideoElement;
	/** Where the last proven rate is kept (rememberRate), and the reading kept when the session started. */
	rateStore?: LastRateStore | null;
	lastReading?: LastReading | null;
	/** The device kind and the rules and display it gets. */
	kindDefaults?: KindDefaults | null;
	light?: boolean;
};

/**
 * No frame for longer than this by the wall clock and the camera is off (`no_frames`) even with its track live and unmuted: a
 * frozen driver or virtual camera sends nothing and says nothing. The bar is the camera-stopped line within 10 s of the last
 * frame and no number after it; a slow device that analyses frames seconds apart stays under it.
 */
const FRAMES_STOPPED_MS = 10_000;

const WITHHELD_VITALS = {
	hrv_rmssd: null,
	respiration_rate: null,
	respiration_confidence: null,
} as const;

/**
 * Metrics with no reading in them (withoutReading): every estimate cleared, not only the headline
 * rate, and every figure describing the sample window (agreement, signal quality, the skin, motion
 * and clip means), which would otherwise keep describing the last face or the engine's last
 * window. The rolling baseline, calibration state, tracker configuration and capture fields stay.
 * `reason` says why, added once.
 */
/** The page is hidden (another tab or app in front, a locked screen): evidence that frames are not coming. */
function pageHidden(): boolean {
	return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function clearedMetrics(metrics: Metrics, reason: string): Metrics {
	const cleared = withoutReading(metrics, reason);
	const already =
		metrics.reason_codes?.includes(reason) ||
		(reason === "processor_failed" &&
			metrics.reason_codes?.includes("backend_failed"));
	return already ? { ...cleared, reason_codes: metrics.reason_codes } : cleared;
}

/** How often getGuideInput meters the picture (ms), and the side of the square it meters (the test page's measured 16). */
export const GUIDE_METER_MS = 500;
export const GUIDE_METER_SIZE = 16;

export class RppgSession {
	private lastErrorValue: RppgSessionError | null = null;
	/** The engine read behind the latest getMetrics(), before any withholding (for getExperimentalVitals). */
	private lastEngineMetrics: Metrics | null = null;
	/** The diagnostics being handed to onDiagnostics, while that callback runs (see emitDiagnostics). */
	private emitting: RppgSessionDiagnostics | null = null;

	constructor(
		public readonly source: FrameSource,
		public readonly processor: RppgProcessor,
		public readonly runner: DemoRunner,
		public readonly backendMode: RppgSessionBackendMode,
		public readonly faceTrackingMode: RppgSessionFaceTrackingMode,
		private readonly internals: SessionInternals = {},
	) {}

	get lastError(): RppgSessionError | null {
		return this.lastErrorValue;
	}

	get state(): RppgSessionState {
		return this.getState();
	}

	getMetrics(): Metrics {
		// Judged before this read's own analysis: no frame can arrive while it runs, so its time is not
		// the camera's (on a slow phone one analysis can take most of a second).
		const camera = this.frameState();
		if (camera === "off") this.runner.restartFrameHistory?.();
		const metrics = this.processor.getMetrics();
		this.lastEngineMetrics = metrics;
		// The engine failed: the runner has stopped, so no frame reaches the engine or the pulse
		// check again and both keep their last state. Their last numbers are not a reading.
		if (this.failed())
			return this.noteRead(
				{ ...clearedMetrics(metrics, "processor_failed"), reading: null, faceInView: false },
				"processor_failed",
			);
		// The camera is off by evidence (cameraState): the engine and the check have seen nothing
		// since, so their last numbers describe the past, however long the frames stay away.
		if (camera === "off")
			return this.noteRead({ ...clearedMetrics(metrics, "no_frames"), reading: null, faceInView: false }, "no_frames");
		// No face for a second (face tracking on): nothing to report, not the last number.
		// One second rides out a brief face-finder miss without dropping a real reading. With frames over
		// FRAME_GAP_MS apart (a slow device), one frame with no face is that evidence at once, as a frame with
		// a face holds the face until the next frame: presence is the last analysed frame's finding.
		const faceMissing = this.runner.faceMissing?.() === true;
		if (
			(this.runner.faceAbsentMs?.() ?? 0) >= FACE_GONE_RESET_MS ||
			(faceMissing && (camera === "stalled" || (this.runner.frameStepMs?.() ?? 0) > FRAME_GAP_MS))
		)
			return this.noteRead({ ...clearedMetrics(metrics, "no_face"), reading: null, faceInView: false }, "no_face");
		const check = this.internals.pulseCheck;
		if (!check) return metrics;
		this.keepLastRate(check);
		// With the check on, `bpm` is the heart rate the check proved, or none. The engine's own
		// estimates (the other *_bpm fields) and its confidence pass through as diagnostics.
		// Breathing rate and HRV are withheld always: neither yet passes a known answer, even with
		// the pulse proven (synthetic face, rate proven at 70, no breathing in the video: breathing
		// read 14 to 21 in 42 of 42 seconds). Each comes back when it has a check of its own.
		const state = check.getState();
		// The reading (pulseReading.ts): the check's best estimate with its tier, or the engine's own rate as tier 0.
		// A check handed in that only reports its state (tests, older wrappers) gives the reading its state carries.
		const r = typeof check.readingWith === "function" ? check.readingWith(metrics.bpm ?? null) : (state.reading ?? null);
		return this.noteRead(
			{
				...metrics,
				bpm: shownPulseBpm(state),
				reading: r ? { bpm: r.bpm, tier: r.tier, source: r.source, ...(r.maxBpm != null ? { maxBpm: r.maxBpm } : {}) } : null,
				faceInView: true,
				...(state.unprovenTrackerBpm !== undefined ? { trackerBpm: state.unprovenTrackerBpm } : {}),
				hrv_rmssd: null,
				respiration_rate: null,
				respiration_confidence: null,
			},
			null,
		);
	}

	/** With `recordPulseCheckInputs`, files this read with the check's inputs; returns the metrics unchanged. */
	private noteRead(metrics: Metrics, reason: PulseCheckReadReason): Metrics {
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
	getPulseCheckRecording(): PulseCheckRecording | null {
		const check = this.internals.pulseCheck;
		return check instanceof RecordingPulseCheck ? check.getRecording() : null;
	}

	/**
	 * Switch `light`: the level the screen should light the face at (0, 1 or 0.5, linear light) and the face light it
	 * was decided from; level 0 and nulls when the switch is off.
	 */
	light(): {
		level: LightLevel;
		faceLuma: number | null;
		faceRedClip: number | null;
	} {
		return this.internals.light === true
			? this.runner.getLight()
			: { level: 0, faceLuma: null, faceRedClip: null };
	}

	/** Switch `light`: the level the app actually rendered. Report every change; an app that cannot light never calls it. */
	reportLight(applied: LightLevel): void {
		this.appliedLight = applied;
		if (this.internals.light === true) this.runner.setAppliedLight(applied);
	}

	private appliedLight: LightLevel = 0;
	private meterCtx: CanvasRenderingContext2D | null = null;
	private meterAt = Number.NEGATIVE_INFINITY;
	private meterValue: { face: number; centre: number; room: number } | null =
		null;
	private searchSince: number | null = null;

	/**
	 * Everything PulseGuide decides from, gathered by the session itself: the picture's light (face, centre, room, metered
	 * every GUIDE_METER_MS on a GUIDE_METER_SIZE square), whether a face is found, the light the app reported rendering,
	 * head movement and the face's colour from the check's own frames, the check's cause and colour damage, the camera's
	 * exposure (where the browser reports it) and how long a face has waited with no number. An app calls
	 * `guide.next(now, session.getGuideInput(), numberOnScreen)` once per read.
	 */
	getGuideInput(nowMs: number = Date.now()): Omit<CoachInput, "hasNumber"> {
		const d = this.runner.getDiagnostics() as {
			lastDropReason?: string | null;
			lastRoiSource?: string | null;
		};
		const faceGone = (this.runner.faceAbsentMs?.() ?? 0) >= FACE_GONE_RESET_MS;
		const faceFound =
			!faceGone &&
			d.lastDropReason !== "no_face" &&
			(d.lastRoiSource === "multi_roi" || d.lastRoiSource === "face_roi");
		const check = this.internals.pulseCheck ?? null;
		const state = check ? check.getState() : null;
		if (faceGone || (state && shownPulseBpm(state) != null))
			this.searchSince = null;
		else if (faceFound) this.searchSince ??= nowMs;
		const colour = faceFound && check ? check.faceColour() : null;
		const rows = check ? check.headRows(MOVE_WINDOW_MS) : [];
		const movement =
			faceFound && rows.length
				? movementOf(
						rows.map(([t, x, y, w]) => ({ t_ms: t, x, y, w })),
						rows[rows.length - 1][0],
					)
				: null;
		const movementNow =
			faceFound && rows.length
				? movementOf(
						rows.map(([t, x, y, w]) => ({ t_ms: t, x, y, w })),
						rows[rows.length - 1][0],
						MOVE_NOW_WINDOW_MS,
					)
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
			...(this.internals.noFaceFinder ? { noFaceFinder: true } : {}),
		};
	}

	private meterVideo(
		nowMs: number,
	): { face: number; centre: number; room: number } | null {
		if (nowMs - this.meterAt < GUIDE_METER_MS) return this.meterValue;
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
			if (!this.meterCtx) return this.meterValue;
			this.meterCtx.drawImage(video, 0, 0, GUIDE_METER_SIZE, GUIDE_METER_SIZE);
			this.meterValue = meter(
				this.meterCtx.getImageData(0, 0, GUIDE_METER_SIZE, GUIDE_METER_SIZE)
					.data,
				GUIDE_METER_SIZE,
			);
		} catch {
			/* a frame that cannot be read keeps the last meter */
		}
		return this.meterValue;
	}

	/** The camera's exposure time now (Chrome's exposureTime, 100 microsecond units), or null where it is not reported. */
	exposureTime(): number | null {
		try {
			const stream = this.internals.video?.srcObject as
				| MediaStream
				| null
				| undefined;
			const e = (
				stream?.getVideoTracks?.()[0]?.getSettings?.() as
					| { exposureTime?: number }
					| undefined
			)?.exposureTime;
			return typeof e === "number" && Number.isFinite(e) ? e : null;
		} catch {
			return null;
		}
	}

	/** The person's last reading kept on the device when this session started (rememberRate), for the display; or null. */
	getLastReading(): LastReading | null {
		return this.internals.lastReading ?? null;
	}

	/**
	 * The device kind this session read and the rules and display that kind gets (kindDefaults.ts). The rules the
	 * check runs are getBuildSwitches().pulseCheckRules; the display is the app's to build: `const kd = session.getKindDefaults(); new PulseDisplay(kd ? { ...kd.display, levelCuts: kd.levelCuts } : kindReadingDisplayOptions())`.
	 */
	getKindDefaults(): KindDefaults | null {
		return this.internals.kindDefaults ?? null;
	}

	private keptAt: number | null = null;
	/** This session's name in the kept rates (its start): one entry per session in the person's own rate. */
	private readonly keptSession = Date.now();
	/** A rate proven on this face (not itself a hand-over) is kept for the next session. */
	private keepLastRate(check: PulseCheck): void {
		const store = this.internals.rateStore;
		if (!store) return;
		const r = check.resumePoint();
		if (!r || r.maxAgeMs !== undefined || r.atEpochMs === this.keptAt) return;
		this.keptAt = r.atEpochMs;
		writeLastReading(store, { bpm: r.bpm, atEpochMs: r.atEpochMs }, this.keptSession);
	}

	/** The rate to hand to the next session after a camera restart (its pulseCheckResume); null before a proven rate. */
	getPulseCheckResume(): PulseCheckResume | null {
		return this.internals.pulseCheck?.resumePoint() ?? null;
	}

	/** With `passive`, the newest passive reading and its age; null before the first, or with the option off. */
	passiveReading(): PassiveReading | null {
		return this.internals.passive?.reading() ?? null;
	}

	/**
	 * With `backgroundEveryMs`: the hidden bursts so far, oldest first (at most 64), each with its start and end
	 * (performance.now() ms; the start also on the wall clock), when its reading stood and that reading; empty without
	 * the option. Copies, so an app can save them.
	 */
	backgroundBursts(): BackgroundBurst[] {
		const src = this.source as { backgroundDuty?: BackgroundDuty | null };
		return (src.backgroundDuty?.bursts ?? []).map((b) => ({ ...b }));
	}

	/** State of the real-pulse check; null when `pulseCheck` is off. */
	getPulseCheck(): PulseCheckState | null {
		return this.internals.pulseCheck?.getState() ?? null;
	}

	/** Which checks this session runs, for logging results against a build. */
	getBuildSwitches(): {
		pulseCheck: boolean;
		pulseCheckRules: ResolvedPulseCheckRules | null;
		light: boolean;
	} {
		return {
			pulseCheck: this.internals.pulseCheck != null,
			pulseCheckRules: this.internals.pulseCheck?.rules ?? null,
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

	getDebugSnapshot(nowMs = Date.now()): RppgDebugSnapshot {
		const snapshot = this.processor.getDebugSnapshot(nowMs);
		// With the pulse check on, HRV and breathing are withheld here too, as in getMetrics: a debug
		// feed an app displays is a screen like any other.
		if (!this.internals.pulseCheck) return snapshot;
		return {
			...snapshot,
			backendMetrics: { ...snapshot.backendMetrics, ...WITHHELD_VITALS },
		};
	}

	getTraceSnapshot(maxPoints = 300): RppgTraceSnapshot {
		return this.processor.getTraceSnapshot(maxPoints);
	}

	getLatestWaveformReconstruction(): WaveformReconstructionV1 | null {
		return this.internals.waveformController?.getLatest() ?? null;
	}

	getModelDiagnostics(): RppgModelDiagnosticsV1 | null {
		return this.internals.waveformController?.getDiagnostics() ?? null;
	}

	/**
	 * The camera by evidence, for `PulseDisplay.view` (cheap; it runs no analysis). "off": no frame for over FRAME_GAP_MS and
	 * evidence that none is coming (the track ended or is muted, the page is hidden, no frame ever came, or none for over
	 * FRAMES_STOPPED_MS): what `getMetrics()`
	 * reports as `no_frames`, and before the first analysed frame; the frame-rate history starts again at the next analysed frame. "starved": the camera on and under
	 * 2 analysed frames a second over the last 5 s (DemoRunner.framesStarved), a state read at each call: the display's forced
	 * rules fire early while it holds. "slow": alive, under 6 analysed frames a second. "alive": otherwise.
	 */
	cameraState(): "alive" | "slow" | "starved" | "off" {
		// Before the first analysed frame nothing says a face is there: the clocks wait for it.
		if (!(this.runner.getDiagnostics().framesSeen > 0)) return "off";
		if (this.frameState() === "off") {
			this.runner.restartFrameHistory?.();
			return "off";
		}
		if (this.runner.framesStarved?.() === true) return "starved";
		// "slow" is alive under 6 analysed frames a second (the display treats it as alive; only a reading made at 6 or more anchors the starved state).
		return this.runner.framesSlow?.() === true ? "slow" : "alive";
	}

	/**
	 * Presence only. "alive": a frame arrived within FRAME_GAP_MS. "off": as cameraState, or no frame for over FRAMES_STOPPED_MS
	 * whatever the track says. "stalled": no frame for over FRAME_GAP_MS and up to FRAMES_STOPPED_MS with the camera still on (a
	 * slow or busy device analyses frames seconds apart). A frame that does not
	 * arrive is no evidence that the face left, so while stalled the last analysed frame's finding holds.
	 */
	private frameState(): "alive" | "stalled" | "off" {
		const absentMs = this.runner.framesAbsentMs?.() ?? 0;
		if (absentMs <= FRAME_GAP_MS) return "alive";
		if (this.trackOff() || pageHidden() || !(this.runner.getDiagnostics().framesSeen > 0)) return "off";
		// A camera that sends nothing for FRAMES_STOPPED_MS is off whatever the track says (a frozen driver or virtual
		// camera keeps its track live and unmuted): the last analysed frame's finding no longer stands for now.
		if (absentMs > FRAMES_STOPPED_MS) return "off";
		return "stalled";
	}

	/** The camera is off by evidence (cameraState "off"): what `getMetrics()` reports as `no_frames`. */
	framesStopped(): boolean {
		return this.frameState() === "off";
	}

	/**
	 * With the camera off only because no frame came for over FRAMES_STOPPED_MS while its track stayed live (a frozen driver),
	 * the wall time since the last frame, ms; null otherwise. For `PulseDisplay.view`, so the number on screen dates from the last frame.
	 */
	framesFrozenMs(): number | null {
		const absentMs = this.runner.framesAbsentMs?.() ?? 0;
		if (absentMs <= FRAMES_STOPPED_MS || this.trackOff() || pageHidden() || !(this.runner.getDiagnostics().framesSeen > 0)) return null;
		return absentMs;
	}

	/** The video track ended or is muted (the browser says no frames are coming); false where no track is known. */
	private trackOff(): boolean {
		try {
			const stream = this.internals.video?.srcObject as MediaStream | null | undefined;
			const track = stream?.getVideoTracks?.()[0];
			return track != null && (track.readyState === "ended" || track.muted === true);
		} catch {
			return false;
		}
	}

	/** The engine threw (the runner stops on that): the session can report nothing more. */
	private failed(): boolean {
		return (
			this.processor.getBackendFailure?.() != null ||
			this.lastErrorValue?.code === "processor_error"
		);
	}

	getState(): RppgSessionState {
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
			const startupFailure =
				lastError.code === "backend_init_failed" ||
				lastError.code === "face_mesh_init_failed" ||
				lastError.code === "no_face_finder_assets";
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

	getDiagnostics(nowMs?: number): RppgSessionDiagnostics {
		// Called from inside onDiagnostics without a time: the object that callback was just handed, computed for this
		// same frame, instead of the whole analysis again (see emitDiagnostics).
		if (this.emitting != null && nowMs === undefined && this.internals.reuseDiagnosticsInCallback) return this.emitting;
		return this.computeDiagnostics(nowMs ?? Date.now());
	}

	private computeDiagnostics(nowMs: number): RppgSessionDiagnostics {
		// Before the debug snapshot's analysis, for the reason given in getMetrics.
		const framesStopped = this.framesStopped();
		const runnerDiagnostics = this.runner.getDiagnostics();
		const debugSnapshot = this.processor.getDebugSnapshot(nowMs);
		const processorFailure = this.processor.getBackendFailure();
		const state = this.getState();
		const issues = new Set<RppgSessionIssueCode>(debugSnapshot.issues);
		if (this.internals.backendDegraded) issues.add("backend_unavailable");
		if (this.internals.faceTrackingDegraded)
			issues.add("face_mesh_unavailable");
		if (state.status === "failed") issues.add("processor_failed");

		return {
			...runnerDiagnostics,
			backendMode: this.backendMode,
			estimationAvailable:
				this.backendMode === "wasm" && processorFailure == null,
			faceTrackingMode: this.faceTrackingMode,
			roiSource: runnerDiagnostics.lastRoiSource,
			processorMethod: runnerDiagnostics.lastProcessorMethod,
			totalSamplesReceived: debugSnapshot.totalSamplesReceived,
			windowSampleCount: debugSnapshot.windowSampleCount,
			windowDurationMs: debugSnapshot.windowDurationMs,
			lastSampleTimestampMs: debugSnapshot.lastSampleTimestampMs,
			// On the runner's wall clock: the processor's own subtracts the frames' clock (page time,
			// or the video's) from `nowMs` (Date.now() by default), about 55 years on most browsers.
			lastSampleAgeMs:
				this.runner.sampleAgeMs?.() ?? debugSnapshot.lastSampleAgeMs,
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

	async start(): Promise<void> {
		await this.internals.beforeStart?.();
		await this.runner.start();
		this.emitDiagnostics();
	}

	async stop(): Promise<void> {
		await this.runner.stop();
		await this.internals.waveformController?.stop();
		this.emitDiagnostics();
	}

	async dispose(): Promise<void> {
		const onDispose = this.internals.onDispose;
		this.internals.onDispose = undefined;
		onDispose?.();
		await this.stop();
		await this.internals.waveformController?.dispose();
		this.processor.dispose();
	}

	recordError(error: RppgSessionError) {
		if (this.lastErrorValue?.code === "processor_error") {
			return;
		}
		this.lastErrorValue = error;
		this.internals.onError?.(error);
		this.emitDiagnostics();
	}

	/**
	 * Hands this frame's diagnostics to onDiagnostics. An app that reads getDiagnostics() inside that callback (a debug page
	 * does, on every frame) gets the same object back instead of a second full analysis: the debug
	 * snapshot re-reads the engine's metrics, 7.5 ms of an HD frame on a slowed laptop CPU and about a tenth of its main
	 * thread (measured with an old laptop's CPU emulated). Nothing runs between the two calls, so every
	 * value is the one a second call would compute, apart from the clock-read fields (lastSampleAgeMs, and faceGone and
	 * framesStopped at their exact limit) a few microseconds apart. getDiagnostics(nowMs) with a time always computes.
	 * Only with the engine's rate tracker off (reuseDiagnosticsInCallback): with it on, every engine read is a tracker
	 * step (pipeline.rs get_metrics), so the skipped read would move the engine's own number.
	 */
	emitDiagnostics() {
		// No callback, no analysis, as before (onDiagnostics?.(...) never evaluated its argument).
		const cb = this.internals.onDiagnostics;
		if (!cb) return;
		const diagnostics = this.computeDiagnostics(Date.now());
		const outer = this.emitting;
		this.emitting = diagnostics;
		try {
			cb(diagnostics);
		} finally {
			this.emitting = outer;
		}
	}
}

/**
 * Primary browser entrypoint for the rPPG pipeline: wires camera → ROI → WASM
 * backend → {@link RppgSession}. Configure WASM loading with `wasmImporter` or
 * `wasmJsUrl` / `wasmBinaryUrl` when your bundler cannot resolve default paths.
 */
export async function createRppgSession(
	options: CreateRppgSessionOptions,
): Promise<RppgSession> {
	const sampleRate = options.sampleRate ?? 30;
	const windowSec = options.windowSec ?? 10;
	const backendPreference = options.backend ?? "auto";
	const enableTracker = options.enableTracker ?? true;
	const pendingErrors: RppgSessionError[] = [];
	// Built first: a bad recordPulseCheckInputs length throws here, before a face finder or an
	// engine exists, so a refused call leaves nothing running that the caller has no session to dispose.
	const rateStore: LastRateStore | null =
		options.rememberRate === false
			? null
			: typeof options.rememberRate === "object"
				? options.rememberRate.store
				: defaultLastRateStore();
	const lastReading =
		options.pulseCheck === false
			? null
			: readLastReading(rateStore, Date.now());
	// The rules of this device kind (kindDefaults.ts).
	const kind = kindDefaults(options.device ?? {});
	const checkOptions = {
		...options,
		rules: kind.rules,
		pulseCheckResume:
			options.pulseCheckResume ?? lastReadingResume(lastReading),
		// The person's own rate on this device (lastRate.ts), the tracker's prior at each start (rule tracker).
		...(() => { const p = options.pulseCheck === false ? null : readPersonalPrior(rateStore, Date.now()); return { personalRate: p?.bpm ?? null, personalSpread: p?.sd ?? null }; })(),
	};
	const pulseCheck = sessionPulseCheck(checkOptions);

	const faceMeshResult = await resolveFaceMesh(options.faceMesh, options.landmarkerAssets, options.noWebglAssets, pulseCheck != null);
	if (faceMeshResult.error) pendingErrors.push(faceMeshResult.error);
	// Passive readings made (option backgroundEveryMs reads it to know a burst's reading stood).
	let passiveMade = 0;
	const passive = passiveReaderFor(
		{
			...options,
			onPassiveReading: (r) => {
				passiveMade += 1;
				options.onPassiveReading?.(r);
			},
		},
		pulseCheck,
	);

	const faceTrackingMode: RppgSessionFaceTrackingMode = faceMeshResult.faceMesh
		? "face_mesh"
		: "video_frame";
	const source = faceMeshResult.faceMesh
		? new MediaPipeFaceFrameSource(
				options.video,
				faceMeshResult.faceMesh,
				sampleRate,
				options.roiGeometryProfile,
			)
		: new MediaPipeFrameSource(options.video, { fps: sampleRate });
	if (source instanceof MediaPipeFaceFrameSource) source.landmarkEveryOther = kind.landmarkEveryOther;
	// The small-face zoom wraps only a finder that answers for the picture it is handed: the SDK's own landmarker. Never the
	// no-WebGL box finder (it answers with an earlier call's picture, so a whole-frame box would be read as a window's); an
	// app's own finder only when the app asks (zoomFinder.ts, smallFaceZoomFor).
	if (source instanceof MediaPipeFaceFrameSource)
		source.smallFaceZoom = smallFaceZoomFor({
			option: options.smallFaceZoom,
			finder: faceMeshResult.finder,
			appFinder: typeof options.faceMesh === "object" && options.faceMesh != null,
		});
	if (options.backgroundFrames === true && source instanceof MediaPipeFaceFrameSource) {
		source.backgroundFrames = true;
		if ((options.backgroundEveryMs ?? 0) > 0) {
			source.backgroundDuty = new BackgroundDuty({
				everyMs: options.backgroundEveryMs as number,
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

	const backendResult = await resolveBackend(backendPreference, {
		wasmJsUrl: options.wasmJsUrl,
		wasmBinaryUrl: options.wasmBinaryUrl,
		wasmImporter: options.wasmImporter,
	});
	if ("error" in backendResult && backendResult.error)
		pendingErrors.push(backendResult.error);
	const processor: RppgProcessor = new RppgProcessor(
		(backendResult as { backend: Backend }).backend,
		sampleRate,
		windowSec,
		{
			bpmTrackerConfig: options.bpmTrackerConfig,
			bpmEvidenceQualityProvider: options.bpmEvidenceQualityProvider,
			// With the pulse check on every read withholds the engine's breathing, so the engine does not compute it.
			respiration: pulseCheck == null,
		},
	);
	applyTrackerConfiguration(processor, enableTracker);
	let session: RppgSession | null = null;
	const waveformBuilder = options.experimental
		? new WaveformFeatureWindowBuilder()
		: null;
	const waveformController = options.experimental
		? new WaveformReconstructionController(
				options.experimental.waveformReconstructor,
				options.experimental.inferenceIntervalMs,
			)
		: undefined;

	const runner = new DemoRunner(source, processor, {
		pulseChecker: pulseCheck,
		foreheadPool: faceMeshResult.faceMesh != null,
		light: options.light === true && pulseCheck != null,
		roi: options.roi,
		roiGeometryProfile: options.roiGeometryProfile,
		sampleRate,
		roiSmoothingAlpha: options.roiSmoothingAlpha ?? 0.25,
		useSkinMask: options.useSkinMask ?? true,
		multiRoiFusion: options.multiRoiFusion,
		// Face tracking on and no explicit roi: a frame with no face is dropped, never read from the middle of the frame.
		requireFace: faceTrackingMode === "face_mesh" && options.roi === undefined,
		roiPixelSampler: options.roiPixelSampler,
		onRoiSamples: (samples) => {
			options.onRoiSamples?.(samples);
			if (!waveformBuilder || !waveformController || !options.experimental)
				return;
			for (const sample of samples) waveformBuilder.push(sample);
			const manifest = options.experimental.waveformReconstructor.manifest;
			const window = waveformBuilder.build({
				profileId: manifest.input.profileId,
				channels: manifest.input.channels,
				length: manifest.input.length,
			});
			if (window) {
				waveformController.offer(window);
			} else {
				waveformController.reportInputUnavailable(
					waveformBuilder.lastFailureReason ?? "insufficient_window",
					waveformBuilder.sampleCount,
				);
			}
		},
		onStats: options.onStats,
		skinRatioSmoothingAlpha: options.skinRatioSmoothingAlpha,
		onDiagnostics: () => {
			session?.emitDiagnostics();
		},
		onError: (error: DemoRunnerError) => {
			session?.recordError({
				code: "processor_error",
				stage: "processor",
				message: error.message,
				timestampMs: error.timestampMs,
				cause: error.cause,
			});
		},
	});

	session = new RppgSession(
		source,
		processor,
		runner,
		backendResult.mode,
		faceTrackingMode,
		{
			onDiagnostics: options.onDiagnostics,
			onError: options.onError,
			reuseDiagnosticsInCallback: !enableTracker,
			pulseCheck,
			passive,
			video: options.video,
			rateStore,
			lastReading,
			kindDefaults: kind,
			light: options.light === true && pulseCheck != null,
			backendDegraded: backendResult.mode !== "wasm",
			faceTrackingDegraded: faceMeshResult.error != null,
			noFaceFinder: faceMeshResult.noFaceFinder,
			waveformController,
			beforeStart: async () => {
				await waveformController?.init();
				if (options.ensureVideoPlayback !== false) {
					await ensureVideoPlaying(options.video, {
						timeoutMs: options.videoPlaybackTimeoutMs,
					});
				}
			},
		},
	);

	attachSourceErrorForwarder(source, session);
	for (const error of pendingErrors) {
		session.recordError(error);
	}

	if (options.autoStart !== false) {
		await session.start();
	}

	return session;
}

/**
 * The pulse check a session runs with these options: none with `pulseCheck: false`; one that also
 * records its inputs with `recordPulseCheckInputs` (RecordingPulseCheck); else a plain PulseCheck,
 * so with recording off the session runs exactly the check it ran before the option existed.
 */
export function sessionPulseCheck(
	options: Pick<
		CreateRppgSessionOptions,
		"pulseCheck" | "recordPulseCheckInputs" | "pulseCheckResume"
	> & { rules?: PulseCheckRules; personalRate?: number | null; personalSpread?: number | null },
): PulseCheck | null {
	if (options.pulseCheck === false) return null;
	const opts = {
		rules: options.rules,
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

/**
 * The face finder for these options. "auto": the landmarker, unless the browser gives no WebGL context (webglProbe.ts):
 * then the WebGL-free box finder (boxFinder.ts) from `noWebglAssets`; if it cannot load, the landmarker as before, a
 * face_mesh_init_failed error saying why, and noFaceFinder so the guide tells the person this browser cannot track a face.
 * When the landmarker's files are not served and the pulse check is on (it shows no rate without a face finder), the
 * error is no_face_finder_assets, naming the command that copies them.
 */
async function resolveFaceMesh(
	faceMeshOption: CreateRppgSessionOptions["faceMesh"],
	landmarkerAssets?: LoadFaceLandmarkerOptions,
	noWebglAssets?: { assetBase?: string },
	pulseCheckOn = false,
): Promise<{
	faceMesh: FaceLandmarkerLike | null;
	error: RppgSessionError | null;
	finder?: "landmarks" | "box";
	noFaceFinder?: boolean;
}> {
	if (faceMeshOption && faceMeshOption !== "auto" && faceMeshOption !== "off") {
		return { faceMesh: faceMeshOption, error: null };
	}
	if (faceMeshOption === "off") {
		return { faceMesh: null, error: null };
	}

	const disabled = typeof window !== "undefined" && (window as { __ELATA_DISABLE_FACEMESH?: unknown }).__ELATA_DISABLE_FACEMESH;
	let boxError: RppgSessionError | null = null;
	if (!disabled && faceFinderFor(probeWebgl()) === "box") {
		try {
			return { faceMesh: await loadBoxFinder(noWebglAssets), error: null, finder: "box" };
		} catch (cause) {
			boxError = {
				code: "face_mesh_init_failed",
				stage: "face_mesh",
				message: `No WebGL here, and the WebGL-free face finder did not load: ${cause instanceof Error ? cause.message : String(cause)}`.slice(0, 300),
				timestampMs: Date.now(),
				cause,
			};
		}
	}

	try {
		const faceMesh = await loadFaceLandmarker(landmarkerAssets);
		return boxError ? { faceMesh, error: boxError, noFaceFinder: true } : { faceMesh, error: null };
	} catch (cause) {
		if (!boxError && pulseCheckOn && (cause as { name?: unknown } | null)?.name === "FaceFinderAssetsError")
			return {
				faceMesh: null,
				error: {
					code: "no_face_finder_assets",
					stage: "face_mesh",
					message: `${(cause as Error).message} The pulse check needs the face finder: without it no heart rate shows.`,
					timestampMs: Date.now(),
					cause,
				},
			};
		return {
			...(boxError ? { noFaceFinder: true } : {}),
			faceMesh: null,
			error: boxError ?? {
				code: "face_mesh_init_failed",
				stage: "face_mesh",
				message:
					cause instanceof Error
						? cause.message
						: "FaceMesh failed to initialize.",
				timestampMs: Date.now(),
				cause,
			},
		};
	}
}

async function resolveBackend(
	backendPreference: RppgSessionBackendPreference,
	options: Pick<
		CreateRppgSessionOptions,
		"wasmJsUrl" | "wasmBinaryUrl" | "wasmImporter"
	>,
): Promise<{
	backend: Backend;
	mode: RppgSessionBackendMode;
	error?: RppgSessionError;
}> {
	// Always load strictly, so the reason it failed is kept. "auto" still falls back to a backend
	// that reads nothing, but now says why through onError: before, a bundler that could not serve
	// the WASM gave a session that ran, found a face and never produced a number, with no error.
	try {
		const backend =
			(await loadWasmBackend(options.wasmImporter, {
				strict: true,
				jsUrl: options.wasmJsUrl,
				binaryUrl: options.wasmBinaryUrl,
			}));
		if (backend) return { backend, mode: "wasm" };
		throw new Error("rPPG WASM backend loaded no pipeline.");
	} catch (cause) {
		if (backendPreference === "wasm") throw cause;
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
function describeWasmLoadFailure(error: unknown): string {
	if (!(error instanceof Error)) return "rPPG WASM backend failed to load.";
	const { attemptedUrls, errors } = error as Partial<
		Pick<RppgWasmLoadError, "attemptedUrls" | "errors">
	>;
	if (!Array.isArray(attemptedUrls) || !Array.isArray(errors))
		return error.message;
	const failures = attemptedUrls.map((url, index) => {
		const reason = errors[index];
		return `${url}: ${reason === undefined ? "no error recorded" : String(reason)}`;
	});
	return `${error.message} Errors by URL: ${failures.join("; ")}`;
}

function applyTrackerConfiguration(
	processor: RppgProcessor,
	enableTracker: CreateRppgSessionOptions["enableTracker"],
) {
	if (!enableTracker) return;
	if (enableTracker === true) {
		processor.enableTracker(55, 150, 200);
		return;
	}
	processor.enableTracker(
		enableTracker.minBpm ?? 55,
		enableTracker.maxBpm ?? 150,
		enableTracker.numParticles ?? 200,
	);
}

function attachSourceErrorForwarder(source: FrameSource, session: RppgSession) {
	const errorSource = source as Partial<FrameSourceWithErrors>;
	if (typeof errorSource.getLastError !== "function") return;
	errorSource.onError = (error: FrameSourceError) => {
		session.recordError({
			code:
				error.stage === "face_mesh" ? "face_mesh_init_failed" : "capture_error",
			stage: error.stage,
			message: error.message,
			timestampMs: error.timestampMs,
			cause: error.cause,
		});
	};
}
