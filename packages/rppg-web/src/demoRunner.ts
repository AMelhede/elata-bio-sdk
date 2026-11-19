import { eyeOpening } from "./eyeOpening";
import { FOREHEAD_POOL_SIZE, facePatchesFromFrame, foreheadPoolFromFrame } from "./facePatches";
import { ForeheadPool } from "./foreheadPool";
import { type FaceLight, LIGHT_START, type LightLevel, type LightState, centreLightFromFrame, faceLightFromFrame, lightAfter } from "./lightLevel";
import {
	FrameSource,
	Frame,
	type FrameBlendshape,
	averageGreenInROI,
	averageGreenInROIWithSkinMaskStats,
	averageRgbInROI,
	averageRgbInROIWithSkinMaskStats,
	SKIN_FALLBACK_SHARE,
} from "./frameSource";
import {
	faceBoxFromLandmarks,
	padFaceBoxToHead,
	type FaceBox,
} from "./faceFraming";
import {
	type ResolvedRppgFixSwitches,
	type RppgFixesOption,
	resolveFixSwitches,
} from "./fixSwitches";
import {
	FUSION_ROIS,
	type FusionProjection,
	type FusionRoiName,
	type MultiRoiFusionResult,
	MultiRoiRppgFuser,
	type RoiRgbSample,
} from "./multiRoiFusion";
import { FRAME_BRIDGE_MS, type HeadPosition, type PulseCheck, WallTracker, eyeBlink, headCentre, roomFromFrame, sameFaceAcrossGap, wallMissReason } from "./pulseCheck";
import type { ChestMotion } from "./chestBreathing";
import type { HrvRegionBuffer } from "./hrvTracking";
import { RppgProcessor } from "./rppgProcessor";
import type { SlowSwitch } from "./slowSwitch";
import {
	ELATA_YCBCR_V1_PIXEL_SAMPLER,
	type RoiPixelSampler,
	type RppgRoiSampleV1,
	sampleRppgRoi,
} from "./roiPixelSampler";
import {
	ELATA_FACE_YCBCR_V1_PROFILE,
	type RoiGeometryProfile,
} from "./roiProfile";

export type LastBlendshapes = {
	blendshapes: FrameBlendshape[];
	atMs: number;
	/** Record-only: [left, right] eye opening by the face mesh in the head's own frame (eyeOpening), null without a mesh. */
	eyeOpen?: [number, number] | null;
};

export type LastFaceBox = {
	/** Normalized (0..1) head box — the mesh bounds padded out to the head. */
	box: FaceBox;
	atMs: number;
};

export type DemoRunnerOptions = {
	/**
	 * Fix switches (see fixSwitches.ts). All on unless set to false. The runner applies
	 * noFaceNoReading, posFusion and noFramesNoReading; the processor and the frame source the others.
	 */
	fixes?: RppgFixesOption;
	/**
	 * The wall clock frames are aged against (`framesAbsentMs`), in ms. Defaults to
	 * `performance.now()`. For tests; leave out in an app.
	 */
	now?: () => number;
	/**
	 * The real-pulse check (see pulseCheck.ts), fed the same three face regions the fuser
	 * reads plus a patch of wall beside the face. The session creates it (`pulseCheck`);
	 * null or left out: no check.
	 */
	pulseChecker?: PulseCheck | null;
	/**
	 * Session option slowSwitch (slowSwitch.ts): told of every frame that reached the check and every frame with no
	 * face, on the frames' clock. The session creates it; null or left out: none.
	 */
	slowSwitch?: SlowSwitch | null;
	/**
	 * Read the forehead region the check is fed from 49 small skin patches, weighted toward the cleanest
	 * (foreheadPool.ts), instead of one box. The cheeks stay boxes. Off unless true. The session creates it
	 * (`foreheadPool`).
	 */
	foreheadPool?: boolean;
	/**
	 * Decide how much light the screen should put on the face (lightLevel.ts) from the face regions the check reads.
	 * Off unless true. Costs a pass over every second pixel of the three region boxes per frame. The session creates it
	 * (`light`).
	 */
	light?: boolean;
	/**
	 * Breathing from chest motion (see chestBreathing.ts), fed every analysed frame with its face
	 * landmarks. The session creates it (`experimentalVitals`); null or left out: not read.
	 */
	chestMotion?: ChestMotion | null;
	/**
	 * The tracking-band HRV timer's frames (hrvTracking.ts), fed the same three regions as the pulse check, on the
	 * same frames. The session creates it (`experimentalHrv: "tracking"`); null or left out: not fed.
	 */
	hrvRegions?: Pick<HrvRegionBuffer, "push"> | null;
	roi?: { x: number; y: number; w: number; h: number } | null;
	/** Face-mesh ROI geometry profile. */
	roiGeometryProfile?: RoiGeometryProfile;
	sampleRate?: number;
	roiSmoothingAlpha?: number;
	useSkinMask?: boolean;
	onStats?: (stats: {
		intensity: number;
		skinRatio: number;
		fps: number | null;
		r: number;
		g: number;
		b: number;
		clipRatio: number;
		motion: number;
	}) => void;
	onDiagnostics?: (diagnostics: DemoRunnerDiagnostics) => void;
	onError?: (error: DemoRunnerError) => void;
	skinRatioSmoothingAlpha?: number;
	/**
	 * Multi-ROI rPPG fusion: run CHROM + bandpass per face region (forehead +
	 * both cheeks) and blend by in-band spectral SNR, so glare/hair/occlusion on
	 * one region no longer poisons the estimate. Requires sub-ROIs on the frame
	 * (face-mesh mode) + the skin mask. Defaults to on; falls back to the single
	 * aggregated-ROI path when sub-ROIs are unavailable.
	 */
	multiRoiFusion?: boolean;
	/**
	 * Per-region projection inside the fuser: "pos" or "chrom". Left out, it follows the
	 * `posFusion` fix switch ("pos" when on, "chrom", as published, when off).
	 */
	fusionProjection?: FusionProjection;
	/**
	 * Face tracking is on. With the `noFaceNoReading` fix switch on, a frame with no face is
	 * then dropped (drop reason `no_face`) instead of read. createRppgSession turns it on in
	 * face_mesh mode without an explicit `roi`, unless the caller sets it. Otherwise the runner reads a 100x100 square in the middle
	 * of the frame, which is right for whole-frame mode and wrong with face tracking on: every
	 * published rppg-web (0.1.1 to 0.14.0) then kept reporting a heart rate from a plain wall
	 * (27 of 41 seconds on real wall footage, demo settings).
	 */
	requireFace?: boolean;
	/**
	 * Pixel-selection and spatial-weighting profile. When omitted, the original
	 * SDK YCbCr helper is used unchanged.
	 */
	roiPixelSampler?: RoiPixelSampler;
	onRoiSamples?: (samples: readonly RppgRoiSampleV1[]) => void;
};

export type DemoRunnerDropReason =
	| "frame_invalid"
	| "roi_missing"
	| "no_face"
	| "non_finite_intensity"
	| "out_of_order"
	| "processor_error";

export type DemoRunnerDiagnostics = {
	framesSeen: number;
	/** Frame gaps read across under the pulse check's rule bridgeGap (a freeze with the same face on both sides). */
	bridgedGaps?: number;
	framesWithFaceRoi: number;
	framesWithFallbackRoi: number;
	framesWithMultiRoi: number;
	/**
	 * Frames whose sample stage completed, so framesSeen = samplesPushed +
	 * droppedFrames.
	 */
	samplesPushed: number;
	droppedFrames: number;
	lastDropReason: DemoRunnerDropReason | null;
	lastTimestampMs: number | null;
	lastIntensity: number | null;
	lastSkinRatio: number | null;
	lastClipRatio: number | null;
	lastMotion: number | null;
	lastProcessorMethod: "rgb_meta" | "rgb" | "intensity" | "fused" | null;
	lastRoiSource: "multi_roi" | "face_roi" | "fallback_roi" | null;
	/**
	 * Frames fed through the multi-ROI fuser while it was feeding the processor,
	 * i.e. the processor's latest sample as of that frame was a fused one
	 * (subset of framesWithMultiRoi).
	 */
	framesWithFusion: number;
	/** Per-region fusion weights (sum to 1), SNR-driven; null until fusion runs. */
	lastFusionWeights: Record<FusionRoiName, number> | null;
	/** In-band spectral SNR (linear) of the fused signal, or null. */
	lastFusedSnr: number | null;
	/** Versioned ROI contracts active for this runner. */
	roiGeometryProfileId: string;
	roiPixelSamplerId: string;
};

export type DemoRunnerError = {
	code: "processor_error";
	stage: "processor";
	message: string;
	timestampMs: number;
	diagnostics: DemoRunnerDiagnostics;
	cause?: unknown;
};

/** How long without a face (face tracking on) before the session stops reporting and the analysis restarts when the face returns. */
export const FACE_GONE_RESET_MS = 1000;
/**
 * F5 (S1c-SPEC M5): the face is gone only on this many no-face finder answers in a row (frames with no answer between them
 * neither break nor extend the run), spanning FACE_GONE_RESET_MS or more on the frame clock. Silence (no frame, a slow
 * answer, a stale box) is no knowledge: only a finder that looked at a newer picture and found no face knows the face left.
 */
export const FACE_GONE_ANSWERS = 2;
/** The face state the session and the page share (F5): "in" a finder found it, "gone" FACE_GONE_ANSWERS no-face answers, "unknown" no answer yet. */
export type FaceStateWord = "in" | "gone" | "unknown";
/**
 * A break in the frames (fix noFramesNoReading): none for longer than this by the wall clock, and the
 * session reports no reading; a jump of the frames' own clock longer than this either way, and the
 * analysis starts afresh (a smaller step back is a frame out of order, dropped). The same bound the
 * pulse check (FACE_GONE_MS) and the chest motion (CHEST_GAP_MS) already apply to a gap in frames;
 * the check times its gap from its own latest face frame, so with a face missing just before a gap
 * the two can differ by that much. A gap it lets through costs little: the engine's window is 45 s
 * (SAMPLE_HISTORY_MS) and a hole scales its rate by the hole's share of it, about 1/45 for one 1 s
 * gap (several gaps in one window add up). Measured with the switch off on a known 66: 66 across a
 * 1 s gap (the 3 bpm spectral grid hides 64.5), 63 for 43 s after a 2 s gap, 51 for 35 s after a
 * 10 s one (the last is asserted in demoRunnerFrameGap.test.ts). A step back has no measured cost on
 * a live camera either way: in 12 browser runs on a fake camera the frames' clock never went back.
 */
export const FRAME_GAP_MS = 1000;
type FusionSamples = Partial<Record<FusionRoiName, RoiRgbSample>>;
type ProcessorSample = {
	t: number;
	rgb: { r: number; g: number; b: number };
	intensity: number;
	skinRatio: number;
	motion: number;
	clipRatio: number;
};

/**
 * Push one sample through the richest push API the processor has. DemoRunner
 * duck-types its processor, so this order is part of its contract.
 */
function pushToProcessor(
	proc: any,
	s: ProcessorSample,
): DemoRunnerDiagnostics["lastProcessorMethod"] {
	if (typeof proc.pushSampleRgbMeta === "function") {
		proc.pushSampleRgbMeta(
			s.t,
			s.rgb.r,
			s.rgb.g,
			s.rgb.b,
			s.skinRatio,
			s.motion,
			s.clipRatio,
		);
		return "rgb_meta";
	}
	if (typeof proc.pushSampleRgb === "function") {
		proc.pushSampleRgb(s.t, s.rgb.r, s.rgb.g, s.rgb.b, s.skinRatio);
		return "rgb";
	}
	if (typeof proc.pushSample === "function") {
		proc.pushSample(s.t, s.intensity);
		return "intensity";
	}
	throw new TypeError("processor has no push sample API");
}

export class DemoRunner {
	private running = false;
	private frameCount = 0;
	private lastSampleTs = 0;
	private smoothedRoi: { x: number; y: number; w: number; h: number } | null =
		null;
	private frameTimes: number[] = [];
	private lastFps: number | null = null;
	private lastCenter: { x: number; y: number } | null = null;
	private smoothedSkinRatio: number | null = null;
	private diagnostics: DemoRunnerDiagnostics = {
		framesSeen: 0,
		framesWithFaceRoi: 0,
		framesWithFallbackRoi: 0,
		framesWithMultiRoi: 0,
		samplesPushed: 0,
		droppedFrames: 0,
		lastDropReason: null,
		lastTimestampMs: null,
		lastIntensity: null,
		lastSkinRatio: null,
		lastClipRatio: null,
		lastMotion: null,
		lastProcessorMethod: null,
		lastRoiSource: null,
		framesWithFusion: 0,
		lastFusionWeights: null,
		lastFusedSnr: null,
		roiGeometryProfileId: ELATA_FACE_YCBCR_V1_PROFILE.id,
		roiPixelSamplerId: ELATA_YCBCR_V1_PIXEL_SAMPLER.id,
	};
	private lastError: DemoRunnerError | null = null;
	private lastBlendshapes: LastBlendshapes | null = null;
	private lastFaceBox: LastFaceBox | null = null;
	private fuser: MultiRoiRppgFuser | null = null;
	/** Timestamp of the first frame of the current run without a face; null while a face is in view. */
	private noFaceSinceMs: number | null = null;
	/** F5: the last finder answer (true face, false none, null none yet) and the run of no-face answers (first time, count). */
	private lastAnswer: boolean | null = null;
	private noAnswerRun: { fromMs: number; lastMs: number; n: number } | null = null;
	private noFaceLastMs: number | null = null;
	/** When the face last came back after an absence long enough to restart the analysis, or the frames after a break in them; null if never. */
	private analysisRestartMs: number | null = null;
	/** The wall clock (`now`) when the latest frame arrived, or when start() ran if none has since. */
	private lastFrameAt: number | null = null;
	/** The frames' own clock at the latest frame that carried one: a break in it restarts the analysis. */
	private lastFrameMs: number | null = null;
	/** The head on the latest frame (null without a face mesh), for rule bridgeGap. */
	private lastFrameHead: HeadPosition | null = null;
	/** The wall clock (`now`) when the latest sample reached the processor; null before any. */
	private lastSampleAt: number | null = null;
	private readonly now: () => number;
	/** The fix switches this runner applies. */
	readonly fixes: ResolvedRppgFixSwitches;
	/** The wall beside the face, one signal across patches (see WallTracker in pulseCheck.ts). */
	private wallTracker = new WallTracker();
	private foreheadPool: ForeheadPool | null = null;
	private lightState: LightState = LIGHT_START;
	private lightApplied: LightLevel = 0;
	private faceLight: FaceLight | null = null;

	constructor(
		private source: FrameSource,
		private processor: RppgProcessor,
		private opts: DemoRunnerOptions = {},
	) {
		this.source.onFrame = this.onFrame.bind(this);
		// The face frame source reuses a still face's landmarks for longer only once the check's blink gate is open.
		const src = this.source as FrameSource & { blinkGateOpen?: () => boolean };
		if (typeof src.blinkGateOpen === "function" && opts.pulseChecker) {
			const check = opts.pulseChecker;
			src.blinkGateOpen = () => check.blinkGateOpen;
		}
		this.diagnostics.roiGeometryProfileId =
			opts.roiGeometryProfile?.id ?? ELATA_FACE_YCBCR_V1_PROFILE.id;
		this.diagnostics.roiPixelSamplerId =
			opts.roiPixelSampler?.id ?? ELATA_YCBCR_V1_PIXEL_SAMPLER.id;
		this.fixes = resolveFixSwitches(opts.fixes);
		this.now =
			opts.now ??
			(() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
		if (opts.multiRoiFusion !== false) {
			this.fuser = new MultiRoiRppgFuser(
				opts.sampleRate ?? 30,
				8,
				0.5,
				opts.fusionProjection ?? (this.fixes.posFusion ? "pos" : "chrom"),
			);
		}
	}

	/**
	 * How long no face has been in view as of `nowMs` (0 while a face is in view). `nowMs` is on the
	 * clock of `Frame.timestampMs`; by default it is the timestamp of the latest frame without a face.
	 */
	faceAbsentMs(nowMs: number = this.noFaceLastMs ?? 0): number {
		return this.noFaceSinceMs == null
			? 0
			: Math.max(0, nowMs - this.noFaceSinceMs);
	}

	/**
	 * Wall-clock time (`now`) since the latest frame arrived, or since start() before the first, while the
	 * runner runs with fix noFramesNoReading on; 0 otherwise. A wall clock, because the frames' own clock
	 * stops with them. Stopped by the app (`stop()`) is not counted: the camera did not fail.
	 */
	framesAbsentMs(nowMs: number = this.now()): number {
		if (!this.running || !this.fixes.noFramesNoReading || this.lastFrameAt == null) return 0;
		return Math.max(0, nowMs - this.lastFrameAt);
	}

	/** Wall-clock time (`now`) since the latest sample reached the processor; null before any. */
	sampleAgeMs(nowMs: number = this.now()): number | null {
		return this.lastSampleAt == null ? null : Math.max(0, nowMs - this.lastSampleAt);
	}

	/**
	 * Time on the frame clock since the face came back after an absence of FACE_GONE_RESET_MS or more,
	 * or the frames after a break in them (when the analysis is asked to start afresh), up to the latest
	 * analysed frame; null if it never has.
	 */
	msSinceAnalysisRestart(): number | null {
		const last = this.diagnostics.lastTimestampMs;
		if (this.analysisRestartMs == null || last == null) return null;
		return Math.max(0, last - this.analysisRestartMs);
	}

	/** Latest face blendshapes (for affect estimation), with capture timestamp. */
	/** Switch light: the level the screen should light the face at, and the face light it was decided from. */
	getLight(): { level: LightLevel; faceLuma: number | null; faceRedClip: number | null } {
		return { level: this.lightState.level, faceLuma: this.faceLight?.luma ?? null, faceRedClip: this.faceLight?.redClip ?? null };
	}

	/** Switch light: the level the app actually rendered (the burnout step is judged only on full light rendered). */
	setAppliedLight(level: LightLevel): void {
		this.lightApplied = level;
	}

	getLastBlendshapes(): LastBlendshapes | null {
		return this.lastBlendshapes;
	}

	/**
	 * Latest normalized head box (for framing guidance), with capture timestamp.
	 * Null until a face is tracked; consumers should treat a stale entry as
	 * "no face" against their own clock.
	 */
	getLastFaceBox(): LastFaceBox | null {
		return this.lastFaceBox;
	}

	/**
	 * F5: the face as finder answers know it: "gone" after FACE_GONE_ANSWERS no-face answers in a row spanning
	 * FACE_GONE_RESET_MS or more, "in" after a found face (and through frames with no answer since), "unknown" before any answer.
	 */
	faceState(): FaceStateWord {
		const r = this.noAnswerRun;
		if (r && r.n >= FACE_GONE_ANSWERS && r.lastMs - r.fromMs >= FACE_GONE_RESET_MS) return "gone";
		if (this.lastAnswer == null && r == null) return "unknown";
		return "in";
	}

	/** F8: the newest finder answer said no face (a number from then on would hold no frame with a face newer than the last). */
	noFaceAnswered(): boolean {
		return this.lastAnswer === false;
	}

	/** F5: one frame's finder answer (Frame.faceAnswer; left out: the frame's box stands for it). */
	private noteAnswer(frame: Frame): void {
		const a = frame.faceAnswer === undefined ? !!(frame.roi || (frame.rois && frame.rois.length)) : frame.faceAnswer;
		if (a == null) return;
		const t = frame.timestampMs ?? this.now();
		this.lastAnswer = a;
		// S1d F11: a "gone" a second finder verified began at its first unverified none: the run counts from then, whole.
		const gf = a ? null : frame.faceGoneFromMs;
		if (gf != null && gf <= t && (!this.noAnswerRun || this.noAnswerRun.n < FACE_GONE_ANSWERS || gf < this.noAnswerRun.fromMs)) {
			this.noAnswerRun = { fromMs: Math.min(gf, this.noAnswerRun?.fromMs ?? gf), lastMs: t, n: Math.max(FACE_GONE_ANSWERS, (this.noAnswerRun?.n ?? 0) + 1) };
			return;
		}
		if (a) this.noAnswerRun = null;
		else if (this.noAnswerRun) {
			this.noAnswerRun.n += 1;
			this.noAnswerRun.lastMs = t;
		} else this.noAnswerRun = { fromMs: t, lastMs: t, n: 1 };
	}

	async start() {
		this.running = true;
		this.lastFrameAt = this.now();
		await this.source.start();
	}

	async stop() {
		this.running = false;
		this.fuser?.reset();
		this.noFaceSinceMs = null;
		this.lastAnswer = null;
		this.noAnswerRun = null;
		this.analysisRestartMs = null;
		await this.source.stop();
	}

	getDiagnostics(): DemoRunnerDiagnostics {
		return { ...this.diagnostics };
	}

	/**
	 * Fix noFramesNoReading, on the frames' own clock. A jump of more than FRAME_GAP_MS either way since
	 * the latest frame (frames that stopped, a looping video, a source whose first frame carries
	 * another clock) is a break: the analysis starts afresh, as when the face returns after an absence,
	 * since a window across it would read every rate wrong for as long as the break stays in it
	 * ("restart"). A frame older than the latest by less than that is out of order (a stale frame
	 * delivered again): it is dropped, not read, and nothing restarts ("out_of_order").
	 */
	private frameBreak(t: number | undefined, head: HeadPosition | null = null): "restart" | "out_of_order" | null {
		if (t == null || !Number.isFinite(t)) return null;
		const prev = this.lastFrameMs;
		// Rule bridgeGap of the pulse check (FRAME_BRIDGE_MS): the face this frame against the last frame's.
		const before = this.lastFrameHead;
		this.lastFrameHead = head;
		if (!this.fixes.noFramesNoReading || prev == null) {
			this.lastFrameMs = t;
			return null;
		}
		if (t < prev && prev - t <= FRAME_GAP_MS) return "out_of_order";
		this.lastFrameMs = t;
		if (Math.abs(t - prev) <= FRAME_GAP_MS) return null;
		// A freeze, not a break: frames that stopped for at most FRAME_BRIDGE_MS with the same face on both sides keep
		// the analysis (its window reads across the hole), under the pulse check's rule bridgeGap.
		if (
			this.opts.pulseChecker?.rules.bridgeGap &&
			t > prev &&
			t - prev <= FRAME_BRIDGE_MS &&
			sameFaceAcrossGap(before, head)
		) {
			this.diagnostics.bridgedGaps = (this.diagnostics.bridgedGaps ?? 0) + 1;
			return null;
		}
		// A face out of view stays out of view for as long as it already was: after a step back its
		// start is moved onto the new clock.
		if (t < prev && this.noFaceSinceMs != null) {
			const absent = this.faceAbsentMs();
			this.noFaceSinceMs = t - absent;
			this.noFaceLastMs = t;
		}
		this.fuser?.reset();
		this.processor.resetSignal();
		// The pool's running means and windows are ordered in time: a clock step starts them over too.
		this.foreheadPool?.reset();
		this.analysisRestartMs = t;
		return "restart";
	}

	getLastError(): DemoRunnerError | null {
		return this.lastError;
	}

	private onFrame(frame: Frame) {
		if (!this.running) return;
		this.diagnostics.framesSeen += 1;
		this.lastFrameAt = this.now();
		const brk = this.frameBreak(
			frame.timestampMs,
			frame.landmarks && frame.landmarks.length ? headCentre(frame.landmarks, frame.width, frame.height) : null,
		);
		if (brk === "out_of_order") {
			this.recordDrop("out_of_order");
			return;
		}
		const restarted = brk === "restart";
		this.noteAnswer(frame);
		if (frame.blendshapes && frame.blendshapes.length) {
			this.lastBlendshapes = {
				blendshapes: frame.blendshapes,
				atMs: frame.timestampMs ?? Date.now(),
				eyeOpen: eyeOpening(frame.landmarks, frame.width, frame.height),
			};
		}
		// The box below the chin, for breathing from chest motion (opt-in): every analysed frame,
		// with or without a face (a face gone for over a second drops the motion).
		if (this.opts.chestMotion && frame.data && frame.timestampMs != null)
			this.opts.chestMotion.push(frame, frame.landmarks ?? null);
		// Capture the head box for framing guidance. Wall-clock `atMs` (not the
		// frame's media time) so consumers can age it against Date.now().
		if (frame.landmarks && frame.landmarks.length) {
			const mesh = faceBoxFromLandmarks(frame.landmarks);
			if (mesh) {
				const frameAspect = frame.width > 0 && frame.height > 0 ? frame.width / frame.height : undefined;
				this.lastFaceBox = { box: padFaceBoxToHead(frameAspect != null ? { ...mesh, frameAspect } : mesh), atMs: Date.now() };
			}
		}
		const now =
			typeof performance !== "undefined" ? performance.now() : Date.now();
		this.frameTimes.push(now);
		if (this.frameTimes.length > 30) this.frameTimes.shift();
		if (this.frameTimes.length >= 2) {
			const dt =
				(this.frameTimes[this.frameTimes.length - 1] - this.frameTimes[0]) /
				1000;
			if (dt > 0) this.lastFps = (this.frameTimes.length - 1) / dt;
		}
		const useSkinMask = this.opts.useSkinMask !== false;
		if (this.opts.onRoiSamples && frame.namedRois) {
			const sampler = this.opts.roiPixelSampler ?? ELATA_YCBCR_V1_PIXEL_SAMPLER;
			const samples = Object.entries(frame.namedRois).flatMap(([name, roi]) =>
				roi
					? [
							sampleRppgRoi(
								frame,
								name as keyof typeof frame.namedRois,
								roi,
								this.diagnostics.roiGeometryProfileId,
								sampler,
							),
						]
					: [],
			);
			this.opts.onRoiSamples(samples);
		}
		let rgb = { r: 0, g: 0, b: 0 };
		let skinRatio = 1;
		let clipRatio = 0;
		let intensity = 0;
		let motion = 0;
		let roiSource: DemoRunnerDiagnostics["lastRoiSource"] = null;
		let fusionResult: MultiRoiFusionResult | null = null;

		const rois = frame.rois && frame.rois.length > 0 ? frame.rois : null;
		// Switch light with no face regions this frame: a face too dark to be found is the case the light is for, so the
		// centre of the picture stands in until a face is found.
		if (this.opts.light && !(rois && rois.length >= 3) && frame.width > 0 && frame.data.length > 0 && frame.timestampMs != null) {
			this.faceLight = centreLightFromFrame(frame.data, frame.width, frame.height);
			this.lightState = lightAfter(this.lightState, this.faceLight, this.lightApplied, frame.timestampMs);
		}
		// No forehead and cheeks this frame: tell the check, so a rate proven on a face
		// does not outlive the face (see FACE_GONE_MS in pulseCheck.ts).
		if (
			this.opts.pulseChecker &&
			(!rois || rois.length < 3) &&
			frame.timestampMs != null
		) {
			this.opts.pulseChecker.faceLost(frame.timestampMs);
			this.opts.slowSwitch?.frame(frame.timestampMs, false);
		}
		if ((rois || frame.roi) && this.noFaceSinceMs != null) {
			// The face is back. After an absence long enough for the session to have stopped
			// reporting, start the analysis afresh, or the first number back would come from a
			// window still holding the frames before the face was lost.
			if (!restarted && this.faceAbsentMs() >= FACE_GONE_RESET_MS) {
				this.fuser?.reset();
				this.processor.resetSignal();
				this.analysisRestartMs = frame.timestampMs ?? Date.now();
			}
			this.noFaceSinceMs = null;
		}
		if (rois) {
			roiSource = "multi_roi";
			this.diagnostics.framesWithMultiRoi += 1;
			const agg = aggregateRgbFromRois(
				frame,
				rois,
				useSkinMask,
				this.opts.roiPixelSampler,
			);
			rgb = { r: agg.r, g: agg.g, b: agg.b };
			skinRatio = agg.skinRatio;
			clipRatio = agg.clipRatio;
			intensity = agg.g;
			// Multi-ROI fusion: per-region CHROM blended by in-band SNR. The
			// aggregate above is still computed for diagnostics/onStats and as the
			// fallback if the fuser can't produce a valid frame this tick.
			if (this.fuser && useSkinMask) {
				const fusionSamples = this.sampleFusionRegions(frame, rois);
				// One fuser step per camera frame.
				if (fusionSamples) fusionResult = this.fuser.pushFrame(fusionSamples);
			}
			if (
				this.opts.pulseChecker &&
				rois.length >= 3 &&
				frame.timestampMs != null
			) {
				// Same three region boxes and the same skin-masked mean the fuser uses.
				// And a patch of wall beside the face, for the wall check: only its
				// pixels that do not look like skin, so a face edge or an ear in it
				// cannot carry the person's own pulse into the wall.
				const wall = frame.landmarks
					? this.wallTracker.next(frame.landmarks, frame)
					: null;
				let foreheadBox: { r: number; g: number; b: number } | null = null;
				const rects = rois.slice(0, 3).map((roi) => clampRoiToFrame(roi, frame.width, frame.height));
				const boxes: { r: number; g: number; b: number }[] = rects.map((c) =>
					averageRgbInROIWithSkinMaskStats(frame, c.x, c.y, c.w, c.h, this.opts.pulseChecker?.rules.skinFallback ? SKIN_FALLBACK_SHARE : 0.1),
				);
				// Switch light: the face's light from the same boxes, before the pool swaps the forehead.
				if (this.opts.light) {
					this.faceLight = faceLightFromFrame(frame.data, frame.width, rects, boxes);
					this.lightState = lightAfter(this.lightState, this.faceLight, this.lightApplied, frame.timestampMs);
				}
				// Switch foreheadPool: the forehead from the patch pool (the box until the pool has a value).
				if (this.opts.foreheadPool && frame.landmarks) {
					this.foreheadPool ??= new ForeheadPool(FOREHEAD_POOL_SIZE);
					const pf = foreheadPoolFromFrame(frame, frame.landmarks);
					const v = pf ? this.foreheadPool.push({ t: frame.timestampMs, ...pf }) : null;
					if (v) {
						foreheadBox = boxes[0];
						boxes[0] = { ...boxes[0], r: v.r, g: v.g, b: v.b };
					}
				}
				this.opts.hrvRegions?.push(frame.timestampMs, boxes);
				this.opts.pulseChecker.push(
					frame.timestampMs,
					boxes,
					wall?.rgb,
					frame.landmarks && !wall
						? wallMissReason(frame.landmarks, frame.width, frame.height)
						: undefined,
					// The head's position, for the headMotion rule: a rate the head's own
					// movement keeps time with (a nod) is the movement's, not a pulse.
					frame.landmarks ? withBlink(headCentre(frame.landmarks, frame.width, frame.height), eyeBlink(frame.blendshapes)) : null,
					// The wall as the camera read it, for its brightness (rule darkWall): the
					// continuous wall above carries a darker patch on at a brighter one's level.
					wall?.raw,
					// Recorded only, and only computed when a recording keeps it (lane/wallroom step 1):
					// the room in the frame's upper corners, and where the wall patch sat this frame.
					this.opts.pulseChecker.wantsDiagnostics
						? { room: roomFromFrame(frame, frame.landmarks ?? null), patch: wall?.patch ?? null, ...(foreheadBox ? { foreheadBox } : {}), ...(this.opts.light ? { light: { face: this.faceLight, wanted: this.lightState.level, applied: this.lightApplied } } : {}), ...(this.opts.pulseChecker.wantsFacePatches ? { facePatches: facePatchesFromFrame(frame, frame.landmarks) } : {}) }
						: // Rule allPatches: the patches are the check's input, so they are computed without a recording too.
							this.opts.pulseChecker.wantsFacePatches
							? { facePatches: facePatchesFromFrame(frame, frame.landmarks) }
							: undefined,
				);
				this.opts.slowSwitch?.frame(frame.timestampMs, true);
			}
			if (frame.roi) {
				motion = computeMotion(frame.roi, this.lastCenter);
				this.lastCenter = {
					x: frame.roi.x + frame.roi.w * 0.5,
					y: frame.roi.y + frame.roi.h * 0.5,
				};
			}
		} else {
			let roi = this.opts.roi;
			if (typeof roi === "undefined") {
				roi = frame.roi ?? null;
			}
			if (frame.roi) {
				this.diagnostics.framesWithFaceRoi += 1;
				roiSource = "face_roi";
			}
			if (
				!roi &&
				(frame.width <= 0 || frame.height <= 0 || !frame.data.length)
			) {
				this.recordDrop("frame_invalid");
				return;
			}
			if (!roi && this.opts.requireFace && this.fixes.noFaceNoReading) {
				this.noFaceSinceMs ??= frame.timestampMs ?? Date.now();
				this.noFaceLastMs = frame.timestampMs ?? Date.now();
				// The last frame read came from a face; none is in view now.
				this.diagnostics.lastRoiSource = null;
				this.recordDrop("no_face");
				return;
			}
			if (!roi) {
				roi = {
					x: Math.floor((frame.width - 100) / 2),
					y: Math.floor((frame.height - 100) / 2),
					w: 100,
					h: 100,
				};
				this.diagnostics.framesWithFallbackRoi += 1;
				roiSource = "fallback_roi";
			}
			const clamped = clampRoiToFrame(roi, frame.width, frame.height);
			const smoothed = smoothRoi(
				this.smoothedRoi,
				clamped,
				this.opts.roiSmoothingAlpha,
			);
			const smoothedClamped = clampRoiToFrame(
				smoothed,
				frame.width,
				frame.height,
			);
			this.smoothedRoi = smoothedClamped;
			if (useSkinMask) {
				const rgbRes = sampleRgbWithSkinMask(
					frame,
					smoothedClamped,
					this.opts.roiPixelSampler,
				);
				rgb = { r: rgbRes.r, g: rgbRes.g, b: rgbRes.b };
				skinRatio = rgbRes.skinRatio;
				clipRatio = rgbRes.clipRatio;
				intensity = rgbRes.g;
			} else {
				rgb = averageRgbInROI(
					frame,
					smoothedClamped.x,
					smoothedClamped.y,
					smoothedClamped.w,
					smoothedClamped.h,
				);
				intensity = rgb.g;
				skinRatio = 1;
				clipRatio = 0;
			}
			motion = computeMotion(smoothedClamped, this.lastCenter);
			this.lastCenter = {
				x: smoothedClamped.x + smoothedClamped.w * 0.5,
				y: smoothedClamped.y + smoothedClamped.h * 0.5,
			};
		}
		if (!Number.isFinite(intensity)) {
			this.recordDrop("non_finite_intensity");
			return;
		}
		skinRatio = smooth01(
			this.smoothedSkinRatio,
			skinRatio,
			this.opts.skinRatioSmoothingAlpha ?? 0.2,
		);
		this.smoothedSkinRatio = skinRatio;
		const ts = frame.timestampMs ?? Date.now();
		const proc = this.processor as any;
		try {
			if (
				fusionResult?.valid &&
				typeof proc.pushFusedSample === "function"
			) {
				// Fused pulse already carries the
				// per-region projection + SNR-weighted blending; feed it straight to
				// spectral BPM/HRV, with the fused SNR as quality.
				proc.pushFusedSample(ts, fusionResult.fused, fusionResult.fusedSnr);
				this.diagnostics.lastProcessorMethod = "fused";
				this.diagnostics.framesWithFusion += 1;
				this.diagnostics.lastFusionWeights = fusionResult.weights;
				this.diagnostics.lastFusedSnr = fusionResult.fusedSnr;
			} else {
				this.diagnostics.lastProcessorMethod = pushToProcessor(proc, {
					t: ts,
					rgb,
					intensity,
					skinRatio,
					motion,
					clipRatio,
				});
			}
		} catch (error) {
			this.recordDrop("processor_error");
			this.running = false;
			void this.source.stop().catch(() => {});
			this.recordError(error);
			return;
		}
		this.diagnostics.samplesPushed += 1;
		this.lastSampleAt = this.now();
		this.diagnostics.lastDropReason = null;
		this.diagnostics.lastTimestampMs = ts;
		this.diagnostics.lastIntensity = intensity;
		this.diagnostics.lastSkinRatio = skinRatio;
		this.diagnostics.lastClipRatio = clipRatio;
		this.diagnostics.lastMotion = motion;
		this.diagnostics.lastRoiSource = roiSource;
		this.emitDiagnostics();
		if (this.opts.onStats) {
			this.opts.onStats({
				intensity,
				skinRatio,
				fps: this.lastFps,
				r: rgb.r,
				g: rgb.g,
				b: rgb.b,
				clipRatio,
				motion,
			});
		}
	}

	/**
	 * Per-region skin-masked RGB for the fuser. The sub-ROIs arrive ordered as
	 * {@link FUSION_ROIS} (forehead, leftCheek, rightCheek) from
	 * `computeFusionSubRois`; a region with too little skin is skipped by the fuser.
	 */
	private sampleFusionRegions(
		frame: Frame,
		rois: { x: number; y: number; w: number; h: number }[],
	): FusionSamples | null {
		if (!this.fuser) return null;
		const samples: FusionSamples = {};
		const n = Math.min(FUSION_ROIS.length, rois.length);
		for (let i = 0; i < n; i++) {
			const c = clampRoiToFrame(rois[i]!, frame.width, frame.height);
			const s = sampleRgbWithSkinMask(frame, c, this.opts.roiPixelSampler);
			samples[FUSION_ROIS[i]!] = {
				r: s.r,
				g: s.g,
				b: s.b,
				skinFraction: s.skinRatio,
			};
		}
		return samples;
	}

	private recordDrop(reason: DemoRunnerDropReason) {
		this.diagnostics.droppedFrames += 1;
		this.diagnostics.lastDropReason = reason;
		this.emitDiagnostics();
	}

	private recordError(cause: unknown) {
		const error: DemoRunnerError = {
			code: "processor_error",
			stage: "processor",
			message:
				cause instanceof Error
					? cause.message
					: "The rPPG processor rejected a frame sample.",
			timestampMs: Date.now(),
			diagnostics: this.getDiagnostics(),
			cause,
		};
		this.lastError = error;
		this.opts.onError?.(error);
	}

	private emitDiagnostics() {
		if (this.opts.onDiagnostics) {
			this.opts.onDiagnostics(this.getDiagnostics());
		}
	}
}

function clampRoiToFrame(
	roi: { x: number; y: number; w: number; h: number },
	width: number,
	height: number,
) {
	const x = Math.max(0, Math.min(width - 1, Math.floor(roi.x)));
	const y = Math.max(0, Math.min(height - 1, Math.floor(roi.y)));
	const w = Math.max(1, Math.min(width - x, Math.floor(roi.w)));
	const h = Math.max(1, Math.min(height - y, Math.floor(roi.h)));
	return { x, y, w, h };
}

function smoothRoi(
	prev: { x: number; y: number; w: number; h: number } | null,
	next: { x: number; y: number; w: number; h: number },
	alpha = 0.2,
) {
	if (!prev) return next;
	const prevCx = prev.x + prev.w * 0.5;
	const prevCy = prev.y + prev.h * 0.5;
	const nextCx = next.x + next.w * 0.5;
	const nextCy = next.y + next.h * 0.5;
	const dx = nextCx - prevCx;
	const dy = nextCy - prevCy;
	const maxDim = Math.max(prev.w, prev.h);
	if (Math.sqrt(dx * dx + dy * dy) > maxDim * 0.35) {
		return next;
	}
	const a = Math.min(0.9, Math.max(0.05, alpha));
	return {
		x: prev.x + (next.x - prev.x) * a,
		y: prev.y + (next.y - prev.y) * a,
		w: prev.w + (next.w - prev.w) * a,
		h: prev.h + (next.h - prev.h) * a,
	};
}

function aggregateRgbFromRois(
	frame: Frame,
	rois: { x: number; y: number; w: number; h: number }[],
	useSkinMask: boolean,
	pixelSampler?: RoiPixelSampler,
) {
	let sumR = 0;
	let sumG = 0;
	let sumB = 0;
	let sumW = 0; // weight for RGB (skin pixels)
	let sumArea = 0;
	let sumSkinArea = 0;
	let sumClipArea = 0;
	for (const roi of rois) {
		const clamped = clampRoiToFrame(roi, frame.width, frame.height);
		const area = clamped.w * clamped.h;
		sumArea += area;
		if (useSkinMask) {
			const rgbRes = sampleRgbWithSkinMask(frame, clamped, pixelSampler);
			// Keep ROI contribution from collapsing to near-zero on transient skin-mask misses.
			const weight = area * Math.max(0.15, rgbRes.skinRatio);
			sumR += rgbRes.r * weight;
			sumG += rgbRes.g * weight;
			sumB += rgbRes.b * weight;
			sumW += weight;
			sumSkinArea += rgbRes.skinRatio * area;
			sumClipArea += rgbRes.clipRatio * area;
		} else {
			const rgbRes = averageRgbInROI(
				frame,
				clamped.x,
				clamped.y,
				clamped.w,
				clamped.h,
			);
			sumR += rgbRes.r * area;
			sumG += rgbRes.g * area;
			sumB += rgbRes.b * area;
			sumW += area;
			sumSkinArea += area;
		}
	}
	if (sumW <= 0 || sumArea <= 0) {
		return { r: 0, g: 0, b: 0, skinRatio: 0, clipRatio: 0 };
	}
	return {
		r: sumR / sumW,
		g: sumG / sumW,
		b: sumB / sumW,
		skinRatio: sumSkinArea / sumArea,
		clipRatio: sumClipArea / sumArea,
	};
}

function sampleRgbWithSkinMask(
	frame: Frame,
	roi: { x: number; y: number; w: number; h: number },
	pixelSampler?: RoiPixelSampler,
) {
	if (!pixelSampler) {
		return averageRgbInROIWithSkinMaskStats(frame, roi.x, roi.y, roi.w, roi.h);
	}
	const sample = pixelSampler.sample(frame, roi);
	return {
		r: sample.r,
		g: sample.g,
		b: sample.b,
		skinRatio: sample.effectiveSkinFraction,
		clipRatio: sample.clipRatio,
	};
}

function computeMotion(
	roi: { x: number; y: number; w: number; h: number },
	last: { x: number; y: number } | null,
) {
	if (!last) return 0;
	const cx = roi.x + roi.w * 0.5;
	const cy = roi.y + roi.h * 0.5;
	const dx = cx - last.x;
	const dy = cy - last.y;
	const dist = Math.sqrt(dx * dx + dy * dy);
	const norm = Math.max(1, Math.max(roi.w, roi.h));
	return Math.min(1, dist / norm);
}

function smooth01(prev: number | null, next: number, alpha: number): number {
	const n = Math.max(0, Math.min(1, next));
	if (prev === null || !Number.isFinite(prev)) return n;
	const a = Math.min(0.8, Math.max(0.05, alpha));
	const delta = n - prev;
	const effectiveAlpha = Math.abs(delta) > 0.3 ? a * 0.35 : a;
	return Math.max(0, Math.min(1, prev + delta * effectiveAlpha));
}

/** The head with the frame's blink score added when the landmarker gave one (recorded only, HeadPosition.blink). */
function withBlink<T extends object>(head: T | null, blink: number | null): T | (T & { blink: number }) | null {
	return head && blink != null ? { ...head, blink } : head;
}
