/**
 * The display's tick (SPEC-UNIVERSAL G1 and G2): one timer started when the camera opens, before any model loads, that asks
 * the display what the screen shows. Its clock is performance.now. Whether the camera is alive comes from the browser's own
 * frame counter, never from how fast the analysis keeps up, so the 30 s and 60 s deadlines count the person's time in front
 * of a delivering camera on any device, however slow.
 */
import type { CameraState, FaceState, PulseDisplay, PulseDisplayView } from "./pulseDisplay";

/** The tick's period: four views a second, so a deadline is met within a quarter second of its moment. */
export const DISPLAY_TICK_MS = 250;
/** A live camera whose frame counter has not moved for this long is stalled. */
export const CAMERA_STALL_MS = 2_000;

/** What the meter reads from a video element: any of these may be missing on an old engine. */
export type MeterVideo = {
	currentTime?: number;
	getVideoPlaybackQuality?: () => { totalVideoFrames?: number };
	requestVideoFrameCallback?: (cb: (now: number, meta: { presentedFrames?: number }) => void) => number;
	cancelVideoFrameCallback?: (handle: number) => void;
};
/** The camera track: readyState "ended" and muted are the browser's own word that no frames come. */
export type MeterTrack = { readyState?: string; muted?: boolean };

/**
 * The browser's frame counter, whichever exists first: presentedFrames from requestVideoFrameCallback, else
 * getVideoPlaybackQuality().totalVideoFrames, else currentTime. state() is "alive" while it advanced within CAMERA_STALL_MS,
 * "stalled" when it did not, "off" with the track ended or muted or the page hidden. restarting(true) marks a camera restart
 * the page itself makes: alive until restarting(false). pictureStalled (frameHealth.ts) turns a counter that moves over a
 * picture that does not change, or reads that fail, into "stalled" too.
 */
export class CameraAliveMeter {
	private presented: number | null = null;
	private vfcHandle: number | null = null;
	private lastCount: number | null = null;
	private movedAtMs: number | null = null;
	private restart = false;
	constructor(
		private readonly video: MeterVideo | null,
		private readonly track: () => MeterTrack | null = () => null,
		private readonly hidden: () => boolean = () => typeof document !== "undefined" && document.visibilityState === "hidden",
		private readonly pictureStalled: () => boolean = () => false,
	) {
		const v = video;
		if (v && typeof v.requestVideoFrameCallback === "function") {
			const cb = (_now: number, meta: { presentedFrames?: number }) => {
				this.presented = typeof meta?.presentedFrames === "number" ? meta.presentedFrames : (this.presented ?? 0) + 1;
				this.vfcHandle = v.requestVideoFrameCallback!(cb);
			};
			this.vfcHandle = v.requestVideoFrameCallback(cb);
		}
	}

	/** The frame count the browser reports now, or null when the engine gives none. */
	private count(): number | null {
		if (this.presented != null) return this.presented;
		const v = this.video;
		if (!v) return null;
		const q = typeof v.getVideoPlaybackQuality === "function" ? v.getVideoPlaybackQuality()?.totalVideoFrames : undefined;
		if (typeof q === "number" && q > 0) return q;
		return typeof v.currentTime === "number" ? v.currentTime : null;
	}

	restarting(on: boolean): void {
		this.restart = on;
	}

	state(nowMs: number): CameraState {
		const c = this.count();
		if (c != null && c !== this.lastCount) {
			this.lastCount = c;
			this.movedAtMs = nowMs;
		}
		this.movedAtMs ??= nowMs;
		if (this.restart) {
			this.movedAtMs = nowMs;
			return "alive";
		}
		const t = this.track();
		if (this.hidden() || (t != null && (t.readyState === "ended" || t.muted === true))) return "off";
		if (this.pictureStalled()) return "stalled";
		return nowMs - this.movedAtMs > CAMERA_STALL_MS ? "stalled" : "alive";
	}

	stop(): void {
		if (this.vfcHandle != null && typeof this.video?.cancelVideoFrameCallback === "function") this.video.cancelVideoFrameCallback(this.vfcHandle);
		this.vfcHandle = null;
	}
}

export type DisplayTickOptions = {
	display: PulseDisplay;
	/** The camera now (a CameraAliveMeter's state, or the page's own). */
	camera: (nowMs: number) => CameraState;
	/** The face now: "unknown" until a finder answers. */
	face: () => FaceState;
	/** Called before each view, for the page to push the session's reading on the same clock (optional). */
	beforeView?: (nowMs: number) => void;
	onView: (view: PulseDisplayView, nowMs: number) => void;
	now?: () => number;
	intervalMs?: number;
	setTimer?: (fn: () => void, ms: number) => unknown;
	clearTimer?: (handle: unknown) => void;
};

/**
 * Starts the tick: one view at once (the early first tick, so the clock starts when the camera opens), then every intervalMs,
 * plus one extra view at the moment the forced rules fall due when that comes before the next interval (PulseDisplay.dueInMs),
 * so a forced number never waits for the timer's phase. stop() ends both.
 */
export function startDisplayTick(o: DisplayTickOptions): { stop: () => void; tickNow: () => void } {
	const now = o.now ?? (() => performance.now());
	const every = o.intervalMs ?? DISPLAY_TICK_MS;
	const set = o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
	const clear = o.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
	let stopped = false;
	let early: unknown = null;
	let regular: unknown = null;
	const tickNow = () => {
		if (stopped) return;
		const t = now();
		o.beforeView?.(t);
		o.onView(o.display.view(t, o.face(), o.camera(t)), t);
		if (early != null) clear(early);
		early = null;
		const due = o.display.dueInMs();
		// Due now: this view was the forced one (or nothing exists to force); never a zero-delay loop.
		if (due != null && due > 0 && due < every) early = set(() => { early = null; tickNow(); }, due);
	};
	const loop = () => {
		if (stopped) return;
		tickNow();
		regular = set(loop, every);
	};
	loop();
	return {
		tickNow,
		stop: () => {
			stopped = true;
			if (early != null) clear(early);
			if (regular != null) clear(regular);
		},
	};
}
