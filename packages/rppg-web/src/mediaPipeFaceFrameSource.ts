import { AnalysisGovernor, type GovernorCheck, type GovernorPlan } from "./governor";
import { frameLoopFor } from "./videoFrameLoop";
import { FrameHealth, type FrameHealthCheck } from "./frameHealth";
import {
	type ResolvedRppgFixSwitches,
	type RppgFixesOption,
	resolveFixSwitches,
} from "./fixSwitches";
import {
	type FaceLandmarkPoint,
	Frame,
	type FrameBlendshape,
	FrameSource,
	type FrameSourceError,
	ROI,
} from "./frameSource";
import type { FaceLandmarkerLike } from "./mediapipeLoader";
import { ASYNC_FINDER_DROP_FAILS, FACE_WORKER_MAX_AGE_MS, type AsyncFaceFinder } from "./faceFinderWorker";
import {
	BackgroundDuty,
	type BackgroundFrameFeed,
	type BackgroundPixels,
	type BackgroundReadingMark,
	createBackgroundFrameFeed,
} from "./backgroundFrames";
import {
	ELATA_FACE_YCBCR_V1_PROFILE,
	FUSION_ROI_NAMES,
	type RoiGeometryProfile,
} from "./roiProfile";

/**
 * Frame source backed by MediaPipe FaceLandmarker (tasks-vision). Each frame
 * carries the face ROI + forehead/cheek sub-ROIs (for rPPG) plus the raw
 * landmarks and blendshape coefficients (for affect / valence-arousal).
 *
 * Unlike the legacy FaceMesh (async send/onResults), FaceLandmarker.detectForVideo
 * is synchronous, so detection happens inline in the capture loop.
 */
/**
 * Widest frame the pipeline reads, in pixels. The pulse is the mean colour of a skin patch,
 * and camera noise in that mean falls with the square root of the pixel count, so past a few
 * thousand pixels per patch more resolution buys nothing: at 640 wide a cheek patch still
 * averages thousands of pixels, putting sensor noise far under a 0.5% pulse. Every later step
 * (skin mask, region means, fusion, the pulse check) costs time in proportion to pixels, so
 * reading a 1280x960 camera at full size cut the analysed frame rate to ~7 per second
 * (measured 2026-10-02, a laptop webcam and a 1280x960 test feed alike).
 */
export const MAX_ANALYSIS_WIDTH = 640;

/** Analysis frame size for a video size: same aspect, at most MAX_ANALYSIS_WIDTH wide. */
export function analysisSize(
	videoWidth: number,
	videoHeight: number,
): { width: number; height: number } {
	const scale = Math.min(1, MAX_ANALYSIS_WIDTH / videoWidth);
	return {
		width: Math.max(1, Math.round(videoWidth * scale)),
		height: Math.max(1, Math.round(videoHeight * scale)),
	};
}

/**
 * Fix landmarkEveryOther: how many frames in a row reuse the last landmarks (the finder runs on every third frame), and
 * the oldest landmarks ever reused. Throttled 3x on a generated face (testbed bench/ka-cost.mjs, three runs each,
 * 2026-10-30): every third frame analysed a mean 8.5 frames a second against 7.1 for every other and showed a number
 * on 28 of 45 s in every run (6 to 20 for every other); every fourth was faster on average but collapsed in one run.
 * On received sessions a head moves a median 0.2% of the face's width in 133 ms (95th percentile under 5%; evidence
 * repo tools/headstep.mjs), inside the regions' own smoothing, so two reused frames keep the regions on the same skin.
 * 150 ms is two frames at 15 a second, the slowest the testers' laptops ran.
 */
export const LANDMARK_REUSE_FRAMES = 2;
export const LANDMARK_REUSE_MAX_MS = 150;
/**
 * A still face is reused for longer: once two finder runs in a row put the face within LANDMARK_STILL_SHIFT of its width
 * when projected over LANDMARK_STILL_REUSE_MAX_MS, up to LANDMARK_STILL_REUSE_FRAMES frames reuse it, none older than
 * that. The finder is about 71% of the page's CPU at every third frame (Chromium profile, 4x slowed, 2026-10-31), so
 * this hands frames back where most reading time is spent. A moving face keeps the limits above. Measured 2026-10-31:
 * on received sessions a face moves a median 0.5% of its width in 300 ms (90th percentile 3 to 6%, when people move, the
 * case this excludes); a moving face with a planted 72 bpm pulse, CPU slowed 2x: 8.4 frames analysed a second against 13.1
 * and 14.9 with the finder on every sixth frame, the same seconds with a rate (40/41 against 39/41) and error (0.4 against
 * 0.5 bpm); the generated no-pulse face made up no number in 4 runs each, with the blink gate on or off.
 */
export const LANDMARK_STILL_REUSE_FRAMES = 5;
export const LANDMARK_STILL_REUSE_MAX_MS = 300;
export const LANDMARK_STILL_SHIFT = 0.02;

/** Centre and width of a set of landmarks, in the landmarks' own (normalised) units. */
function faceSpan(lm: readonly { x: number; y: number }[]): { x: number; y: number; w: number } {
	let sx = 0, sy = 0, lo = Infinity, hi = -Infinity;
	for (const p of lm) { sx += p.x; sy += p.y; if (p.x < lo) lo = p.x; if (p.x > hi) hi = p.x; }
	return { x: sx / lm.length, y: sy / lm.length, w: Math.max(1e-6, hi - lo) };
}

export class MediaPipeFaceFrameSource implements FrameSource {
	public onFrame: ((frame: Frame) => void) | null = null;
	public onError: ((error: FrameSourceError) => void) | null = null;
	private running = false;
	/** S1c-SPEC F4: the analysis governor (governor.ts), set by the session's `governor` option; null runs every frame as before. */
	governor: AnalysisGovernor | null = null;
	private plan: GovernorPlan | null = null;
	/** F14: the page-thread finder call's length inside the governed frame (ms). */
	private finderMs = 0;
	private canvas: HTMLCanvasElement;
	private ctx: CanvasRenderingContext2D;
	/** S5: this source is the taker of its video's frame loop (cleared on stop), on every engine. */
	private loopTaken = false;
	private smoothedFaceRoi: ROI | null = null;
	private lastError: FrameSourceError | null = null;
	/** G4 (frameHealth.ts): the frame clock check, the frozen picture and failed reads. */
	private health = new FrameHealth();
	/** F5: the finder answer time behind the last frame (FinderLadder.answerAtMs), so a kept answer counts once. */
	private answerSeenAt: number | null = null;
	/** G4 on the track-feed path: its own frame clock (trackFrame.timestamp) gets the same clock check. */
	private trackHealth = new FrameHealth();
	/**
	 * Session option faceFinderWorker: the face finder in a Web Worker (faceFinderWorker.ts), or null for the finder on
	 * this thread. With it, every frame's regions are read here from the newest landmarks the worker returned.
	 */
	public asyncFinder: AsyncFaceFinder | null = null;
	/** S5 fix: failed worker answers in a row (a throw, no finder); at ASYNC_FINDER_DROP_FAILS the worker finder is dropped. */
	private asyncFails = 0;
	/** Why the worker finder was dropped, null while it was not. */
	public asyncDropped: string | null = null;
	/** A frame is on its way to the worker (the bitmap is being made), so no second one is sent. */
	private finderSending = false;
	/** Blendshapes from a worker result not yet attached to a frame (each result's go out once). */
	private pendingBlendshapes: FrameBlendshape[] | undefined;

	/** Fix landmarkEveryOther: the last landmarks the face finder found and when, and how many frames in a row have reused them since. */
	private lastFound: { landmarks: FaceLandmarkPoint[]; atMs: number } | null = null;
	private reuseRun = 0;
	/** The two finder runs in a row put the face still (LANDMARK_STILL_SHIFT), so its landmarks may be reused for longer. */
	private faceStill = false;
	/**
	 * Whether the check's blink gate is satisfied (PulseCheck.blinkGateOpen, wired by DemoRunner): the longer reuse
	 * waits for it, so the finder samples the eyes at least every LANDMARK_REUSE_MAX_MS until the gate has its blink (a
	 * blink lasts about 100 to 400 ms; sampling every 200 ms held the gate for 11 and 15 s in 2 of 4 runs, and a private
	 * blink detector in this source disagreed with the check's and held it for 27 s, 2026-10-31). A photo never blinks,
	 * so it never gets the longer reuse. Without a check, never.
	 */
	public blinkGateOpen: () => boolean = () => false;

	/**
	 * Session option backgroundFrames (backgroundFrames.ts): while the page is hidden, frames come from the camera track
	 * read in a worker instead of the video element, which gets no frame callbacks hidden. Set before start().
	 */
	public backgroundFrames = false;
	/**
	 * Session option backgroundWorkerRead (on with backgroundFrames unless false): hidden frames drawn at the analysis size
	 * and read in the feed's worker, checked byte for byte against this source's own read first (backgroundFrames.ts).
	 */
	public backgroundWorkerRead = true;
	/** A test or app may hand its own feed; otherwise start() makes the worker feed from the video's track. */
	public backgroundFeed: BackgroundFrameFeed | null = null;
	private onVisibility: (() => void) | null = null;
	/** Frames analysed from the background feed (diagnostics). */
	public backgroundFramesRead = 0;
	/** S3-2: whether the canvas holds a picture yet (lastPicture). */
	private pictureDrawn = false;
	/**
	 * Session option backgroundEveryMs (BackgroundDuty in backgroundFrames.ts): while hidden, frames are analysed in
	 * bursts and dropped in the worker between them. Set before start(), with `backgroundReadingMark` (the session's).
	 */
	public backgroundDuty: BackgroundDuty | null = null;
	public backgroundReadingMark: () => BackgroundReadingMark = () => ({ evaluations: 0, measured: false, passive: 0 });
	private dutyTimer: ReturnType<typeof setTimeout> | null = null;
	/**
	 * The two paths' clocks are not assumed to agree (the track's frame timestamps against the video's mediaTime), so at
	 * each switch the new path's clock is moved to continue the old one by the wall time that passed.
	 */
	private clockPath: "video" | "track" | null = null;
	private clockOffset = 0;
	private lastTs: number | null = null;
	private lastTsWall = 0;

	constructor(
		private video: HTMLVideoElement,
		private faceLandmarker: FaceLandmarkerLike,
		private fps = 30,
		private roiGeometryProfile: RoiGeometryProfile = ELATA_FACE_YCBCR_V1_PROFILE,
		fixes?: RppgFixesOption,
	) {
		this.fixes = resolveFixSwitches(fixes);
		this.canvas = document.createElement("canvas") as HTMLCanvasElement;
		const size = this.frameSize(
			video.videoWidth || (video as any).width || 320,
			video.videoHeight || (video as any).height || 240,
		);
		this.canvas.width = size.width;
		this.canvas.height = size.height;
		const ctx = this.canvas.getContext("2d", { willReadFrequently: true });
		if (!ctx) throw new Error("2D context unavailable");
		this.ctx = ctx;
	}

	async start(): Promise<void> {
		if (this.running) return;
		this.running = true;
		const interval = 1000 / this.fps;
		// S5-SPEC 3.1 items 1 and 2: the library's one frame loop, on every engine. It pushes a callback request inside the frame's own
		// task when the governor takes the next frame, else pulls the video's newest frame at the governor's nextAt; an engine with no
		// callback runs the pull path at the source's frame interval (the old timer branch, one fewer path). A late frame while the
		// background feed has the frames: not taken.
		this.loopTaken = true;
		// S6 F24: the token's task pulls the next frame (the governor's onTurn).
		if (this.governor) this.governor.onTurn = () => frameLoopFor(this.video).wake();
		frameLoopFor(this.video).setTaker({
			nextAtMs: () => (this.governor ? this.governor.nextAt() : -Infinity),
			frame: (now, meta) => (!this.running || this.backgroundActive() ? false : this.governed(() => this.detectAndEmit(now, meta))),
			pollMs: interval,
		});
		if (this.backgroundFrames) this.startBackground();
	}

	/** F4: a visible frame through the governor: taken by the share rule, its work timed; without a governor, as before. */
	private governed(work: () => void): boolean {
		const g = this.governor;
		if (!g) {
			work();
			return true;
		}
		const t0 = performance.now();
		if (!g.take(t0)) return false;
		this.plan = g.plan();
		this.finderMs = 0;
		try {
			work();
		} finally {
			this.plan = null;
			// F14: the finder's part (a page-thread finder call) and the analysis width, so the governor sheds in proportion.
			g.done(t0, performance.now(), { finderMs: this.finderMs, width: this.canvas?.width ?? null, fullWidth: this.fullWidth });
		}
		return true;
	}

	/** S3-2: the picture this source last drew (its analysis canvas), null before the first; the session's light meter reads it. */
	lastPicture(): HTMLCanvasElement | null {
		return this.pictureDrawn ? this.canvas : null;
	}

	/** F4: the governor's state and log for the self-check; null without one. */
	getGovernor(): GovernorCheck | null {
		return this.governor?.check() ?? null;
	}

	private hidden(): boolean {
		return typeof document !== "undefined" && document.visibilityState === "hidden";
	}

	private backgroundActive(): boolean {
		return this.backgroundFeed != null && this.hidden();
	}

	private startBackground(): void {
		if (!this.backgroundFeed) {
			const stream = (this.video as HTMLVideoElement).srcObject as MediaStream | null;
			const track = stream && typeof stream.getVideoTracks === "function" ? stream.getVideoTracks()[0] : undefined;
			const workerRead = this.backgroundWorkerRead ? { workerReadMaxWidth: this.fixes.analysisWidth ? MAX_ANALYSIS_WIDTH : 0 } : {};
			this.backgroundFeed = track ? createBackgroundFrameFeed(track, this.video, workerRead) : null;
		}
		const feed = this.backgroundFeed;
		if (!feed) return;
		feed.onFrame = (f) => {
			try {
				if (this.running && this.hidden()) {
					this.backgroundFramesRead += 1;
					this.detectAndEmit(performance.now(), null, f);
					this.dutyStep();
				}
			} finally {
				f.close();
				feed.ack();
			}
		};
		feed.onWake = () => this.dutyWake();
		this.onVisibility = () => this.backgroundVisibility();
		if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onVisibility);
		this.backgroundVisibility();
	}

	/** Visible: the video path, no schedule. Hidden: the feed, all the time or (backgroundDuty) a burst from now. */
	private backgroundVisibility(): void {
		const feed = this.backgroundFeed;
		if (!feed) return;
		const duty = this.backgroundDuty;
		const hidden = this.hidden();
		if (duty) {
			const now = performance.now();
			if (hidden && duty.phase === "visible") duty.begin(now, this.backgroundReadingMark(), Date.now());
			else if (!hidden) duty.visible(now);
			this.dutyArm();
		}
		feed.setActive(hidden);
	}

	/** After each frame in a burst: end the burst once its reading stood long enough, or at its longest. */
	private dutyStep(): void {
		const duty = this.backgroundDuty;
		if (!duty || duty.phase !== "burst") return;
		if (!duty.step(performance.now(), this.backgroundReadingMark())) {
			this.backgroundFeed?.setActive(false);
			this.dutyArm();
		}
	}

	/** The schedule's timer came: a burst at its longest ends, a rest that is over starts the next burst. */
	private dutyWake(): void {
		const duty = this.backgroundDuty;
		if (!duty || !this.running || !this.hidden()) return;
		const now = performance.now();
		const next = duty.nextMs();
		if (duty.phase === "rest" && next != null && now >= next - 50) {
			duty.begin(now, this.backgroundReadingMark(), Date.now());
			this.backgroundFeed?.setActive(true);
		} else if (duty.phase === "burst") this.dutyStep();
		this.dutyArm();
	}

	/** Set the one timer for the schedule's next moment: the worker's (keeps its time hidden), else the page's. */
	private dutyArm(): void {
		if (this.dutyTimer != null) clearTimeout(this.dutyTimer);
		this.dutyTimer = null;
		const duty = this.backgroundDuty;
		const next = duty?.nextMs();
		if (!duty || next == null) return;
		const ms = Math.max(0, next - performance.now());
		const feed = this.backgroundFeed;
		if (feed?.wakeIn) feed.wakeIn(ms);
		else this.dutyTimer = setTimeout(() => this.dutyWake(), ms);
	}

	/** The frame's time on the source's one clock: the path's own clock, continued across a switch of path. */
	private frameClock(raw: number, path: "video" | "track", wall: number): number {
		if (this.clockPath !== path) {
			// The wall gap is never negative: a video callback's time can run slightly ahead of performance.now().
			if (this.clockPath != null && this.lastTs != null) this.clockOffset = this.lastTs + Math.max(1, wall - this.lastTsWall) - raw;
			this.clockPath = path;
		}
		const t = raw + this.clockOffset;
		this.lastTs = t;
		this.lastTsWall = wall;
		return t;
	}

	async stop(): Promise<void> {
		this.running = false;
		this.smoothedFaceRoi = null;
		this.lastFound = null;
		this.reuseRun = 0;
		this.faceStill = false;
		// A result from before the stop belongs to the old frames: drop it, so a restart never places regions from it.
		this.asyncFinder?.take();
		this.asyncFails = 0;
		this.pendingBlendshapes = undefined;
		if (this.onVisibility && typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility);
		this.onVisibility = null;
		this.backgroundFeed?.close();
		this.backgroundFeed = null;
		if (this.dutyTimer != null) clearTimeout(this.dutyTimer);
		this.dutyTimer = null;
		this.backgroundDuty?.visible(performance.now());
		this.clockPath = null;
		this.health = new FrameHealth();
		this.trackHealth = new FrameHealth();
		this.clockOffset = 0;
		this.lastTs = null;
		if (this.loopTaken) frameLoopFor(this.video).setTaker(null);
		this.loopTaken = false;
	}

	getLastError(): FrameSourceError | null {
		return this.lastError;
	}

	/** G4: the frame clock in use, a frozen picture, failed reads (frameHealth.ts), for a self-check and the camera state. */
	getFrameHealth(): FrameHealthCheck {
		return this.health.check();
	}

	/** G4: the picture is frozen or reads keep failing: the camera is stalled whatever the browser's frame counter says. */
	pictureStalled(): boolean {
		return this.health.stalled();
	}

	/** The browser's frame counter for this frame: presentedFrames, else totalVideoFrames, else currentTime; a track frame's timestamp. */
	private frameCounter(metadata: any, trackFrame?: VideoFrame | BackgroundPixels): number | null {
		if (trackFrame) return typeof trackFrame.timestamp === "number" ? trackFrame.timestamp : null;
		if (typeof metadata?.presentedFrames === "number") return metadata.presentedFrames;
		const v = this.video as { getVideoPlaybackQuality?: () => { totalVideoFrames?: number }; currentTime?: number };
		try {
			const q = typeof v.getVideoPlaybackQuality === "function" ? v.getVideoPlaybackQuality()?.totalVideoFrames : undefined;
			if (typeof q === "number" && q > 0) return q;
		} catch {
			// an engine without the call
		}
		return typeof v.currentTime === "number" ? v.currentTime : null;
	}

	/** A video file (no stream, a source URL): its mediaTime is its own true clock at any playback rate. */
	private playsFile(): boolean {
		const v = this.video as { srcObject?: unknown; currentSrc?: string; src?: string };
		return v.srcObject == null && !!(v.currentSrc || v.src);
	}

	/** Switches this source honours (analysisWidth). */
	readonly fixes: ResolvedRppgFixSwitches;
	/** F23: the analysis width before the governor's cap (its prediction of a full-width frame). */
	private fullWidth: number | null = null;

	/** Canvas size for a video size: capped at MAX_ANALYSIS_WIDTH with analysisWidth on, else full size as published. */
	private frameSize(w: number, h: number): { width: number; height: number } {
		const size = this.fixes.analysisWidth ? analysisSize(w, h) : { width: w, height: h };
		this.fullWidth = size.width;
		// F4: the governor's width rungs cap the analysis width (the height in proportion).
		const cap = this.plan?.width ?? null;
		if (cap != null && size.width > cap) return { width: cap, height: Math.max(1, Math.round((size.height * cap) / size.width)) };
		return size;
	}

	private detectAndEmit(now: number, metadata: any, trackFrame?: VideoFrame | BackgroundPixels) {
		// A frame the feed's worker already drew at the analysis size and read: its bytes go on the canvas (for the face
		// finder) and are the frame's pixels, the same bytes this source's own draw and read give (checked by the feed).
		const read = trackFrame != null && "pixels" in trackFrame ? trackFrame : null;
		// Resize canvas if the video dimensions became known after construction.
		const srcW = trackFrame ? trackFrame.displayWidth : this.video.videoWidth;
		const srcH = trackFrame ? trackFrame.displayHeight : this.video.videoHeight;
		if (srcW) {
			const size = this.frameSize(srcW, srcH);
			if (
				this.canvas.width !== size.width ||
				this.canvas.height !== size.height
			) {
				this.canvas.width = size.width;
				this.canvas.height = size.height;
			}
		}

		// Draw the frame once at analysis size, then find the face in THAT image: the face
		// finder scales its input to ~256 px internally, so the full camera frame only cost it
		// a larger copy (measured 2026-10-02: ~62 ms of a ~77 ms frame at 1280x960), and the
		// landmarks now come from exactly the pixels the regions are sampled from, not from a
		// live video frame that may have advanced in between.
		try {
			if (read) {
				if (this.canvas.width !== read.width || this.canvas.height !== read.height) {
					this.canvas.width = read.width;
					this.canvas.height = read.height;
				}
				this.ctx.putImageData(new ImageData(read.pixels, read.width, read.height), 0, 0);
			} else
				this.ctx.drawImage(
					(trackFrame ?? this.video) as CanvasImageSource,
					0,
					0,
					this.canvas.width,
					this.canvas.height,
				);
			this.pictureDrawn = true;
		} catch (error) {
			this.health.readFailed();
			this.reportError("capture_failed", "capture", error);
			return;
		}

		let landmarks: FaceLandmarkPoint[] | null = null;
		let blendshapes: FrameBlendshape[] | undefined;
		// F5: what a finder that looked at a picture newer than the last answer said (null: no answer this frame).
		let faceAnswer: boolean | null = null;
		if (this.asyncFinder) {
			const finder = this.asyncFinder;
			for (const r of finder.take()) {
				// S5 fix: a throw in the worker is no answer (faceAnswer stays null: "unknown"), never "no face".
				if (r.failed) {
					this.asyncFails += 1;
					continue;
				}
				this.asyncFails = 0;
				faceAnswer = !!(r.landmarks && r.landmarks.length);
				const prev = this.lastFound;
				if (r.landmarks && r.landmarks.length && prev && r.atMs > prev.atMs) {
					const a = faceSpan(prev.landmarks), b = faceSpan(r.landmarks as FaceLandmarkPoint[]);
					const perMs = Math.hypot(b.x - a.x, b.y - a.y) / b.w / (r.atMs - prev.atMs);
					this.faceStill = perMs * LANDMARK_STILL_REUSE_MAX_MS < LANDMARK_STILL_SHIFT;
				} else this.faceStill = false;
				this.lastFound = r.landmarks && r.landmarks.length ? { landmarks: r.landmarks as FaceLandmarkPoint[], atMs: r.atMs } : null;
				if (r.blendshapes && r.blendshapes.length) this.pendingBlendshapes = r.blendshapes.map((c) => ({ categoryName: c.categoryName, score: c.score }));
			}
			// F4: a frame the governor plans without a finder call sends none.
			if (!finder.busy && !this.finderSending && this.plan?.finder !== false && typeof createImageBitmap === "function") {
				this.finderSending = true;
				const at = now;
				createImageBitmap(this.canvas)
					.then((bitmap) => {
						this.finderSending = false;
						if (this.running && this.asyncFinder === finder && !finder.busy) finder.request(bitmap, at);
						else bitmap.close();
					})
					.catch(() => {
						this.finderSending = false;
					});
			}
			if (this.lastFound && now - this.lastFound.atMs <= FACE_WORKER_MAX_AGE_MS) landmarks = this.lastFound.landmarks;
			// S5 fix: a worker finder failing ASYNC_FINDER_DROP_FAILS answers in a row is dropped, as the ladder drops a rung that
			// throws: the governor leaves its worker rungs and the page-thread finder (the ladder, its own throw rule) answers.
			if (this.asyncFails >= ASYNC_FINDER_DROP_FAILS && this.asyncFinder === finder) {
				this.asyncFinder = null;
				this.asyncFails = 0;
				this.asyncDropped = `failed ${ASYNC_FINDER_DROP_FAILS} answers in a row`;
				finder.close();
				this.governor?.workerFailed();
			}
			blendshapes = this.pendingBlendshapes;
			this.pendingBlendshapes = undefined;
		} else {
			// Fix landmarkEveryOther: the LANDMARK_REUSE_FRAMES frames after a found face reuse its landmarks while fresh.
			const longer = this.faceStill && this.blinkGateOpen();
			const maxFrames = longer ? LANDMARK_STILL_REUSE_FRAMES : LANDMARK_REUSE_FRAMES;
			const maxMs = longer ? LANDMARK_STILL_REUSE_MAX_MS : LANDMARK_REUSE_MAX_MS;
			const reuse =
				this.fixes.landmarkEveryOther &&
				this.lastFound != null &&
				this.reuseRun < maxFrames &&
				now - this.lastFound.atMs <= maxMs;
			// F4: a frame the governor plans without a finder call (finder every Nth frame, rung Z) keeps the last box: the last
			// found landmarks, else the ladder's kept box; no answer (faceAnswer null: "unknown", never "gone").
			// F14: on a worker rung before its worker is ready, and on rung Z, no finder call on this thread either.
			// S3 F21: a plan where "ladder" calls the ladder (faceLandmarker) on every taken frame: its off-thread rung costs one copy.
			const noCall = this.plan != null && (!this.plan.finder || (this.plan.where != null && this.plan.where !== "page" && this.plan.where !== "ladder"));
			const kept = noCall ? (this.lastFound?.landmarks ?? (this.faceLandmarker as { keptBox?: () => FaceLandmarkPoint[] | null }).keptBox?.() ?? null) : null;
			if (noCall) {
				landmarks = kept;
			} else if (reuse && this.lastFound) {
				landmarks = this.lastFound.landmarks;
				this.reuseRun += 1;
			} else try {
				this.reuseRun = 0;
				const f0 = performance.now();
				const result = this.faceLandmarker.detectForVideo(
					this.fixes.analysisWidth || trackFrame ? this.canvas : this.video,
					now,
				);
				this.finderMs += performance.now() - f0;
				landmarks = result?.faceLandmarks?.[0] ?? null;
				// A finder ladder on its assumed box (rung Z) answered nothing: the face is not known.
				// An answer the ladder keeps for several frames counts once (answerAtMs unchanged: no new answer).
				const ladder = this.faceLandmarker as { faceKnown?: () => boolean; answerAtMs?: () => number | null };
				const at = typeof ladder.answerAtMs === "function" ? ladder.answerAtMs() : now;
				faceAnswer = (typeof ladder.faceKnown === "function" && !ladder.faceKnown()) || at == null || at === this.answerSeenAt ? null : !!(landmarks && landmarks.length);
				if (at != null) this.answerSeenAt = at;
				const prev = this.lastFound;
				if (landmarks && landmarks.length && prev && now > prev.atMs) {
					const a = faceSpan(prev.landmarks), b = faceSpan(landmarks);
					const perMs = Math.hypot(b.x - a.x, b.y - a.y) / b.w / (now - prev.atMs);
					this.faceStill = perMs * LANDMARK_STILL_REUSE_MAX_MS < LANDMARK_STILL_SHIFT;
				} else this.faceStill = false;
				this.lastFound = landmarks ? { landmarks, atMs: now } : null;
				const categories = result?.faceBlendshapes?.[0]?.categories;
				if (categories && categories.length) {
					blendshapes = categories.map((c) => ({
						categoryName: c.categoryName,
						score: c.score,
					}));
				}
			} catch (error) {
				this.reportError("face_mesh_failed", "face_mesh", error);
			}
		}

		let img: { data: Uint8ClampedArray };
		try {
			img = read
				? { data: read.pixels }
				: this.ctx.getImageData(
						0,
						0,
						this.canvas.width,
						this.canvas.height,
					);
		} catch (error) {
			this.health.readFailed();
			this.reportError("capture_failed", "capture", error);
			return;
		}
		// F7 (G4 as written): a picture with detail that is bit-identical for 3 s is a stopped camera, never a pulse, whatever the
		// frame counter does: the frame is not passed on, so the session states "no frames". A flat picture goes to the finder.
		if (this.health.picture(now, img.data, this.frameCounter(metadata, trackFrame))) return;
		try {
			// G4: the video callback's mediaTime unless the clock check found it standing still or at the wrong rate (a file plays on its own clock).
			const media = typeof metadata?.mediaTime === "number" && metadata.mediaTime > 0 ? metadata.mediaTime * 1000 : now;
			const ts = trackFrame
				? this.frameClock(this.trackHealth.time(trackFrame.timestamp / 1000, now), "track", now)
				: this.frameClock(this.playsFile() ? media : this.health.time(media, now), "video", now);
			const frame: Frame = {
				data: img.data,
				width: this.canvas.width,
				height: this.canvas.height,
				timestampMs: ts,
			};
			if (landmarks) {
				const raw = this.landmarksToROI(landmarks, frame.width, frame.height);
				const roi = this.smoothRoi(raw, frame.width, frame.height);
				frame.roi = roi;
				// Forehead/cheek sub-ROIs come from the shared overlay geometry, so the
				// pixels sampled for the pulse are exactly the boxes drawn by
				// drawFaceOverlay (single source of truth for ROI placement).
				frame.namedRois = this.roiGeometryProfile.compute(
					landmarks,
					frame.width,
					frame.height,
				);
				frame.rois = FUSION_ROI_NAMES.flatMap((name) =>
					frame.namedRois?.[name] ? [frame.namedRois[name]!] : [],
				);
				frame.landmarks = landmarks;
			}
			if (blendshapes) frame.blendshapes = blendshapes;
			frame.faceAnswer = faceAnswer;
			if (faceAnswer === false) {
				const gf = (this.faceLandmarker as { faceGoneFromMs?: () => number | null }).faceGoneFromMs?.() ?? null;
				if (gf != null) frame.faceGoneFromMs = gf;
			}
			if (this.onFrame) this.onFrame(frame);
		} catch (error) {
			this.reportError("capture_failed", "capture", error);
		}
	}

	private landmarksToROI(
		landmarks: FaceLandmarkPoint[],
		width: number,
		height: number,
	): ROI {
		let minX = Infinity,
			minY = Infinity,
			maxX = -Infinity,
			maxY = -Infinity;
		for (const p of landmarks) {
			const x = (p.x ?? 0) * width;
			const y = (p.y ?? 0) * height;
			if (x < minX) minX = x;
			if (y < minY) minY = y;
			if (x > maxX) maxX = x;
			if (y > maxY) maxY = y;
		}
		const padX = Math.max(4, Math.floor((maxX - minX) * 0.15));
		const padY = Math.max(4, Math.floor((maxY - minY) * 0.15));
		const x = Math.max(0, Math.floor(minX - padX));
		const y = Math.max(0, Math.floor(minY - padY));
		const w = Math.min(width - x, Math.ceil(maxX - minX + 2 * padX));
		const h = Math.min(height - y, Math.ceil(maxY - minY + 2 * padY));
		return { x, y, w, h };
	}

	private smoothRoi(next: ROI, width: number, height: number): ROI {
		const prev = this.smoothedFaceRoi;
		if (!prev) {
			const init = clampRoi(next, { x: 0, y: 0, w: width, h: height });
			this.smoothedFaceRoi = init;
			return init;
		}
		const prevCx = prev.x + prev.w * 0.5;
		const prevCy = prev.y + prev.h * 0.5;
		const nextCx = next.x + next.w * 0.5;
		const nextCy = next.y + next.h * 0.5;
		const dx = nextCx - prevCx;
		const dy = nextCy - prevCy;
		const dist = Math.sqrt(dx * dx + dy * dy);
		const maxDim = Math.max(prev.w, prev.h);
		const jump = dist > maxDim * 0.35;
		const alpha = jump ? 0.65 : 0.22;
		const blended: ROI = {
			x: prev.x + (next.x - prev.x) * alpha,
			y: prev.y + (next.y - prev.y) * alpha,
			w: prev.w + (next.w - prev.w) * alpha,
			h: prev.h + (next.h - prev.h) * alpha,
		};
		const clamped = clampRoi(blended, { x: 0, y: 0, w: width, h: height });
		this.smoothedFaceRoi = clamped;
		return clamped;
	}

	private reportError(
		code: FrameSourceError["code"],
		stage: FrameSourceError["stage"],
		cause: unknown,
	) {
		const message =
			cause instanceof Error
				? cause.message
				: stage === "face_mesh"
					? "FaceLandmarker failed while processing a browser video frame."
					: "Failed to capture a browser video frame.";
		const error: FrameSourceError = {
			code,
			stage,
			message,
			timestampMs: Date.now(),
			cause,
		};
		this.lastError = error;
		this.onError?.(error);
	}
}

function clampRoi(roi: ROI, bounds: ROI): ROI {
	const x = Math.max(bounds.x, Math.min(bounds.x + bounds.w - 1, roi.x));
	const y = Math.max(bounds.y, Math.min(bounds.y + bounds.h - 1, roi.y));
	const w = Math.max(1, Math.min(bounds.x + bounds.w - x, roi.w));
	const h = Math.max(1, Math.min(bounds.y + bounds.h - y, roi.h));
	return { x, y, w, h };
}
