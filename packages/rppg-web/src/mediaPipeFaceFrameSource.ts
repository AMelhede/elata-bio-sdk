import { frameAdvanceGate } from "./frameAdvance";
import {
	type FaceLandmarkPoint,
	Frame,
	type FrameBlendshape,
	FrameSource,
	type FrameSourceError,
	ROI,
} from "./frameSource";
import type { FaceLandmarkerLike } from "./mediapipeLoader";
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
import { ZoomFinder } from "./zoomFinder";

/**
 * Frame source backed by MediaPipe FaceLandmarker (tasks-vision). Each frame
 * carries the face ROI + forehead/cheek sub-ROIs (for rPPG) plus the raw
 * landmarks and blendshape coefficients (for affect / valence-arousal).
 *
 * Unlike the legacy FaceMesh (async send/onResults), FaceLandmarker.detectForVideo
 * is synchronous, so detection happens inline in the capture loop.
 */
/**
 * Widest frame the pipeline reads from a camera below HD, in pixels. The pulse is the mean colour of a skin patch, and
 * every later step (skin mask, region means, fusion, the pulse check) costs time in proportion to pixels, so a camera
 * below HD is read at 640 wide.
 */
export const MAX_ANALYSIS_WIDTH = 640;

/**
 * An HD camera: a frame whose long side is at least this many pixels is read with its long side at this length at most,
 * so a 1280x720 camera (or 720x1280 upright) is read at full size and a larger one scaled down to it. The face fills
 * four times the pixels per skin patch of a 640 wide read, which reads the pulse more accurately at HD.
 */
export const HD_ANALYSIS_SIZE = 1280;

/** The scale a frame of this size is read at: HD by its long side (HD_ANALYSIS_SIZE), else at most MAX_ANALYSIS_WIDTH wide. */
export function analysisScale(videoWidth: number, videoHeight: number): number {
	const long = Math.max(videoWidth, videoHeight);
	if (long >= HD_ANALYSIS_SIZE) return Math.min(1, HD_ANALYSIS_SIZE / long);
	return Math.min(1, MAX_ANALYSIS_WIDTH / videoWidth);
}

/** Analysis frame size for a video size: same aspect, at analysisScale. */
export function analysisSize(
	videoWidth: number,
	videoHeight: number,
): { width: number; height: number } {
	const scale = analysisScale(videoWidth, videoHeight);
	return {
		width: Math.max(1, Math.round(videoWidth * scale)),
		height: Math.max(1, Math.round(videoHeight * scale)),
	};
}

/**
 * Landmark reuse (`landmarkEveryOther`): how many frames in a row reuse the last landmarks (the finder runs on every
 * third frame), and the oldest landmarks ever reused. The face finder is most of a frame's cost; on a slowed browser
 * every third frame analysed more frames a second than every other, and a head moves well inside the regions' own
 * smoothing in two frames, so two reused frames keep the regions on the same skin. 150 ms is two frames at 15 a second.
 */
export const LANDMARK_REUSE_FRAMES = 2;
export const LANDMARK_REUSE_MAX_MS = 150;
/**
 * A still face is reused for longer: once two finder runs in a row put the face within LANDMARK_STILL_SHIFT of its width
 * when projected over LANDMARK_STILL_REUSE_MAX_MS, up to LANDMARK_STILL_REUSE_FRAMES frames reuse it, none older than
 * that. The finder is about 71% of the page's CPU at every third frame (Chromium profile, 4x slowed), so
 * this hands frames back where most reading time is spent. A moving face keeps the limits above. Measured:
 * on recorded sessions a face moves a median 0.5% of its width in 300 ms (90th percentile 3 to 6%, when people move, the
 * case this excludes); a moving face with a planted 72 bpm pulse, CPU slowed 2x: 8.4 frames analysed a second against 13.1
 * and 14.9 with the finder on every sixth frame, the same seconds with a rate (40/41 against 39/41) and error (0.4 against
 * 0.5 bpm); the generated no-pulse face made up no number in any run.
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
	private canvas: HTMLCanvasElement;
	private ctx: CanvasRenderingContext2D;
	private vfcHandle: number | null = null;
	private smoothedFaceRoi: ROI | null = null;
	private lastError: FrameSourceError | null = null;

	/** Landmark reuse: the last landmarks the face finder found and when, and how many frames in a row have reused them since. */
	private lastFound: { landmarks: FaceLandmarkPoint[]; atMs: number } | null = null;
	private reuseRun = 0;
	/** The two finder runs in a row put the face still (LANDMARK_STILL_SHIFT), so its landmarks may be reused for longer. */
	private faceStill = false;
	/** Whether a still face's landmarks may be reused for longer: set by DemoRunner when a pulse check reads the frames. */
	public stillReuse = false;

	/**
	 * Session option backgroundFrames (backgroundFrames.ts): while the page is hidden, frames come from the camera track
	 * read in a worker instead of the video element, which gets no frame callbacks hidden. Set before start().
	 * @internal Set by createRppgSession; left out of the published declarations.
	 */
	public backgroundFrames = false;
	/** A test or app may hand its own feed; otherwise start() makes the worker feed from the video's track. */
	public backgroundFeed: BackgroundFrameFeed | null = null;
	private onVisibility: (() => void) | null = null;
	/** Frames analysed from the background feed (diagnostics). */
	public backgroundFramesRead = 0;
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

	/**
	 * The face finder as the frames call it: the landmarker behind the small-face zoom (zoomFinder.ts), which shows the
	 * finder half-frame windows while it finds no face in the whole frame, so a face too small for its detector is found.
	 */
	private finder: ZoomFinder;

	/** Small-face zoom on (default) or off: off, every frame goes to the landmarker whole (the session's `smallFaceZoom`). */
	public get smallFaceZoom(): boolean {
		return this.finder.enabled;
	}
	public set smallFaceZoom(on: boolean) {
		this.finder.enabled = on;
		if (!on) this.finder.window = null;
	}
	/** Finder calls answered from a zoom window since this source was made: 0 means the zoom never engaged (for run records). */
	public get zoomedCalls(): number {
		return this.finder.zoomedCalls;
	}

	constructor(
		private video: HTMLVideoElement,
		faceLandmarker: FaceLandmarkerLike,
		private fps = 30,
		private roiGeometryProfile: RoiGeometryProfile = ELATA_FACE_YCBCR_V1_PROFILE,
	) {
		this.finder = new ZoomFinder(faceLandmarker);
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
		const vfc = (this.video as any).requestVideoFrameCallback;
		if (typeof vfc === "function") {
			const cb = (now: number, metadata: any) => {
				if (!this.running) return;
				// A late callback while the background feed has the frames: skip it, never analyse a frame twice.
				if (!this.backgroundActive()) this.detectAndEmit(now, metadata);
				this.vfcHandle = (this.video as any).requestVideoFrameCallback(cb);
			};
			this.vfcHandle = (this.video as any).requestVideoFrameCallback(cb);
		} else {
			// A camera slower than the timer is read once per frame it presents, not once per tick (frameAdvance.ts).
			const advanced = frameAdvanceGate(this.video);
			const tick = () => {
				if (!this.running) return;
				// performance.now(), the clock requestVideoFrameCallback gives: every frame time in the library is on it.
				// Date.now() here froze the page where the callback is missing (Safari before 15.4, Firefox before 132).
				const start = performance.now();
				if (advanced()) this.detectAndEmit(start, null);
				// Sleep only what is left of the frame period after the read's own work. A full period after the work made
				// the read period work + period (172 ms on a 7 fps camera with 29 ms of work: 5.8 fps, under the pulse
				// check's 6 fps floor). The read period stays max(period, work + 4 ms): never faster than the camera, so a
				// frame is not read twice even where the browser does not count frames. 4 ms lets the page draw.
				setTimeout(tick, Math.max(4, interval - (performance.now() - start)));
			};
			tick();
		}
		if (this.backgroundFrames) this.startBackground();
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
			// Hidden frames are drawn at the analysis size and read in the feed's worker, checked byte for byte against this
			// source's own read first, and off for good at one difference (backgroundFrames.ts).
			const workerRead = { workerReadMaxWidth: MAX_ANALYSIS_WIDTH, workerReadHdSize: HD_ANALYSIS_SIZE };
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
		if (this.onVisibility && typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility);
		this.onVisibility = null;
		this.backgroundFeed?.close();
		this.backgroundFeed = null;
		if (this.dutyTimer != null) clearTimeout(this.dutyTimer);
		this.dutyTimer = null;
		this.backgroundDuty?.visible(performance.now());
		this.clockPath = null;
		this.clockOffset = 0;
		this.lastTs = null;
		const cancel = (this.video as any).cancelVideoFrameCallback;
		if (this.vfcHandle !== null && typeof cancel === "function") {
			cancel.call(this.video, this.vfcHandle);
			this.vfcHandle = null;
		}
	}

	getLastError(): FrameSourceError | null {
		return this.lastError;
	}

	/**
	 * Reuse the last landmarks on the frames between finder runs (LANDMARK_REUSE_FRAMES). On unless set false; the
	 * session sets it per device kind (kindDefaults.ts landmarkEveryOtherByDefault). Off: the finder on every frame.
	 * @internal Set by createRppgSession; left out of the published declarations.
	 */
	public landmarkEveryOther = true;

	/** Canvas size for a video size (analysisSize: full size up to HD), the face finder reading the same image. */
	private frameSize(w: number, h: number): { width: number; height: number } {
		return analysisSize(w, h);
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
		// a larger copy (measured: ~62 ms of a ~77 ms frame at 1280x960), and the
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
		} catch (error) {
			this.reportError("capture_failed", "capture", error);
			return;
		}

		let landmarks: FaceLandmarkPoint[] | null = null;
		let blendshapes: FrameBlendshape[] | undefined;
		{
			// Landmark reuse: the LANDMARK_REUSE_FRAMES frames after a found face reuse its landmarks while fresh.
			const longer = this.faceStill && this.stillReuse;
			const maxFrames = longer ? LANDMARK_STILL_REUSE_FRAMES : LANDMARK_REUSE_FRAMES;
			const maxMs = longer ? LANDMARK_STILL_REUSE_MAX_MS : LANDMARK_REUSE_MAX_MS;
			const reuse =
				this.landmarkEveryOther &&
				this.lastFound != null &&
				this.reuseRun < maxFrames &&
				now - this.lastFound.atMs <= maxMs;
			if (reuse && this.lastFound) {
				landmarks = this.lastFound.landmarks;
				this.reuseRun += 1;
			} else try {
				this.reuseRun = 0;
				const result = this.finder.detectForVideo(
					this.canvas,
					now,
				);
				landmarks = result?.faceLandmarks?.[0] ?? null;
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

		try {
			const img = read
				? { data: read.pixels }
				: this.ctx.getImageData(
						0,
						0,
						this.canvas.width,
						this.canvas.height,
					);
			const ts = trackFrame
				? this.frameClock(trackFrame.timestamp / 1000, "track", now)
				: this.frameClock(
						typeof metadata?.mediaTime === "number" && metadata.mediaTime > 0
							? metadata.mediaTime * 1000
							: now,
						"video",
						now,
					);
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
