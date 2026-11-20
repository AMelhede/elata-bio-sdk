/**
 * The display's tick (SPEC-UNIVERSAL G1 and G2): one timer started when the camera opens, before any model loads, that asks
 * the display what the screen shows. Its clock is performance.now. Whether the camera is alive comes from the browser's own
 * frame counter, never from how fast the analysis keeps up, so the 30 s and 60 s deadlines count the person's time in front
 * of a delivering camera on any device, however slow.
 */
import type { CameraState, FaceState, PulseDisplay, PulseDisplayView } from "./pulseDisplay";
import { frameLoopFor } from "./videoFrameLoop";

/** The tick's period: four views a second, so a deadline is met within a quarter second of its moment. */
export const DISPLAY_TICK_MS = 250;
/** A live camera whose frame counter has not moved for this long is stalled. */
export const CAMERA_STALL_MS = 2_000;
/**
 * S2 F19: a state() call this long after the previous one (2 tick periods: the governor's GOV_VIEW_LATE_TICKS x 250 ms) finds
 * the page thread was away: only this much of the gap counts toward a stall, the rest is unknown (the camera may have delivered
 * frames nobody could count). Long-term mechanism: the page never blames the camera for its own absence (built in the meter).
 */
export const METER_LATE_MS = 500;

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
/** F2: a vouched step needs the frame counter to move at least one frame per this long of the step. */
export const VOUCH_FRAME_EVERY_MS = 2_000;
/** F2: state() samples kept for vouch (one per tick: about 16 s at 4 a second, longer when the ticks are slow). */
const VOUCH_SAMPLES = 64;
type MeterSample = { ms: number; frames: number | null; quality: number | null; time: number | null; events: number; hidden: boolean; ok: boolean };

export class CameraAliveMeter {
	private presented: number | null = null;
	private unsub: (() => void) | null = null;
	private lastCount: number | null = null;
	private lastQuality: number | null = null;
	private movedAtMs: number | null = null;
	private restart = false;
	private lastCallMs: number | null = null;
	/** F2: page events (visibilitychange, freeze, pagehide) seen, and the samples state() took. */
	private events = 0;
	private samples: MeterSample[] = [];
	private unlisten: (() => void) | null = null;
	private video: MeterVideo | null;
	private track: () => MeterTrack | null;
	constructor(
		video: MeterVideo | null,
		track: () => MeterTrack | null = () => null,
		private readonly hidden: () => boolean = () => typeof document !== "undefined" && document.visibilityState === "hidden",
		private readonly pictureStalled: () => boolean = () => false,
	) {
		this.video = video;
		this.track = track;
		this.unlisten = listenPageEvents(() => {
			this.events += 1;
		});
		this.watch(video);
	}

	/** F3: a camera restart the page made points the meter at the new video and track (one meter per page load). */
	retarget(video: MeterVideo | null, track?: () => MeterTrack | null): void {
		this.stopFrames();
		this.video = video;
		if (track) this.track = track;
		this.presented = null;
		this.lastCount = null;
		this.lastQuality = null;
		this.samples = [];
		this.watch(video);
	}

	/**
	 * S4-SPEC L3: the meter owns no frame callback. It subscribes to the video's one frame loop with a keep-alive (a frame at least
	 * every CAMERA_STALL_MS / 2, however far the governor's next frame is) and reads the loop's presentedFrames.
	 */
	private watch(video: MeterVideo | null): void {
		const v = video;
		if (v && typeof v.requestVideoFrameCallback === "function") {
			const loop = frameLoopFor(v);
			this.unsub = loop.subscribe((f) => {
				const p = f.meta?.presentedFrames;
				this.presented = typeof p === "number" ? p : (this.presented ?? 0) + 1;
			}, { maxGapMs: CAMERA_STALL_MS / 2 });
		}
	}

	/**
	 * F2: whether the camera vouches for the step from `fromMs` to `toMs` (two state() calls): the page visible at both ends with
	 * no visibilitychange, freeze or pagehide between, the track live and unmuted, the picture not stalled, and the frame counter
	 * (presentedFrames or totalVideoFrames, either) moved at least one frame per VOUCH_FRAME_EVERY_MS of the step; with only
	 * currentTime, it moved at least half the step. Uses only the browser's own counters, a timer and the visibility state.
	 */
	vouch(fromMs: number, toMs: number): boolean {
		if (!(toMs > fromMs)) return false;
		const at = (ms: number) => {
			for (let i = this.samples.length - 1; i >= 0; i--) if (this.samples[i].ms <= ms) return this.samples[i];
			return null;
		};
		const a = at(fromMs), b = at(toMs);
		if (!a || !b || b.ms <= a.ms || a.hidden || b.hidden || !b.ok || a.events !== b.events) return false;
		const need = Math.max(1, Math.floor((b.ms - a.ms) / VOUCH_FRAME_EVERY_MS));
		const moved = (x: number | null, y: number | null) => x != null && y != null && y - x >= need;
		if (moved(a.frames, b.frames) || moved(a.quality, b.quality)) return true;
		if (a.frames != null || a.quality != null) return false;
		return a.time != null && b.time != null && (b.time - a.time) * 1000 >= (b.ms - a.ms) / 2;
	}

	private sample(nowMs: number, ok: boolean): void {
		const v = this.video;
		const q = v && typeof v.getVideoPlaybackQuality === "function" ? v.getVideoPlaybackQuality()?.totalVideoFrames : undefined;
		this.samples.push({
			ms: nowMs,
			frames: this.presented,
			quality: typeof q === "number" && q > 0 ? q : null,
			time: v && typeof v.currentTime === "number" ? v.currentTime : null,
			events: this.events,
			hidden: this.hidden(),
			ok,
		});
		if (this.samples.length > VOUCH_SAMPLES) this.samples.shift();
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

	private quality(): number | null {
		const v = this.video;
		const q = v && typeof v.getVideoPlaybackQuality === "function" ? v.getVideoPlaybackQuality()?.totalVideoFrames : undefined;
		return typeof q === "number" && q > 0 ? q : null;
	}

	restarting(on: boolean): void {
		this.restart = on;
	}

	state(nowMs: number): CameraState {
		// F19: the stall clock runs only while the page thread was awake to count frames.
		if (this.lastCallMs != null && this.movedAtMs != null) {
			const gap = nowMs - this.lastCallMs;
			if (gap > METER_LATE_MS) this.movedAtMs = Math.min(nowMs, this.movedAtMs + gap - METER_LATE_MS);
		}
		this.lastCallMs = nowMs;
		// S4-SPEC L3: the camera moved when the loop's presentedFrames or the video's totalVideoFrames changed (both kept: the loop's
		// frames are sparse by design on a slow thread, the quality counter moves with every decoded frame).
		const c = this.count();
		if (c != null && c !== this.lastCount) {
			this.lastCount = c;
			this.movedAtMs = nowMs;
		}
		const q = this.quality();
		if (q != null && q !== this.lastQuality) {
			if (this.lastQuality != null) this.movedAtMs = nowMs;
			this.lastQuality = q;
		}
		this.movedAtMs ??= nowMs;
		if (this.restart) {
			this.movedAtMs = nowMs;
			this.sample(nowMs, false);
			return "alive";
		}
		const t = this.track();
		const off = t != null && (t.readyState === "ended" || t.muted === true);
		const pic = !off && this.pictureStalled();
		this.sample(nowMs, !off && !pic);
		if (this.hidden() || off) return "off";
		if (pic) return "stalled";
		return nowMs - this.movedAtMs > CAMERA_STALL_MS ? "stalled" : "alive";
	}

	private stopFrames(): void {
		this.unsub?.();
		this.unsub = null;
	}

	stop(): void {
		this.stopFrames();
		this.unlisten?.();
		this.unlisten = null;
	}
}

/** F2: visibilitychange, freeze and pagehide (the browser's word that the page did not run all through a step). */
function listenPageEvents(on: () => void): (() => void) | null {
	if (typeof document === "undefined" || typeof document.addEventListener !== "function") return null;
	document.addEventListener("visibilitychange", on);
	document.addEventListener("freeze", on);
	const w = typeof window !== "undefined" && typeof window.addEventListener === "function" ? window : null;
	w?.addEventListener("pagehide", on);
	return () => {
		document.removeEventListener("visibilitychange", on);
		document.removeEventListener("freeze", on);
		w?.removeEventListener("pagehide", on);
	};
}

/** F4 (G6 of SPEC-UNIVERSAL): a tick period over this is a broken "unread" bar (the screen not asked for that long). */
export const DEADLINE_UNREAD_MS = 2_000;
/** F4: a bar broken at run time: "unread" (the tick's own period, ms) or "owed" (a forced number due and not set, ms owed so far). */
export type DeadlineMiss = { atMs: number; bar: "unread" | "owed"; ms: number };
/** F4: the tick's own period: the last, the longest and how many periods were measured. */
/** S5 T14: `longs` holds [start, ms] of every period over TICK_LONG_MS (at most 200), so a reader takes the longest after any moment. */
export type TickTimer = { lastMs: number | null; maxMs: number | null; n: number; longs: [number, number][] };
export const TICK_LONG_MS = 500;

export type DisplayTickOptions = {
	/** F4: called whenever a bar is broken at run time (deadline_miss rows). */
	onMiss?: (row: DeadlineMiss) => void;
	display: PulseDisplay;
	/** The camera now (a CameraAliveMeter's state, or the page's own). */
	camera: (nowMs: number) => CameraState;
	/** The face now: "unknown" until a finder answers. */
	face: () => FaceState;
	/** F2: whether the camera vouches for the step between two ticks (CameraAliveMeter.vouch); left out, no step is vouched. */
	vouch?: (fromMs: number, toMs: number) => boolean;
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
export function startDisplayTick(o: DisplayTickOptions): { stop: () => void; tickNow: () => void; timerMs: () => TickTimer; lastViewMs: () => number | null } {
	const now = o.now ?? (() => performance.now());
	const every = o.intervalMs ?? DISPLAY_TICK_MS;
	const set = o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
	const clear = o.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
	let stopped = false;
	let early: unknown = null;
	let regular: unknown = null;
	let prevT: number | null = null;
	const timer: TickTimer = { lastMs: null, maxMs: null, n: 0, longs: [] };
	let owedFrom: number | null = null;
	let owedSaid = false;
	const tickNow = () => {
		if (stopped) return;
		const t = now();
		// F4: the tick measures its own period; one over DEADLINE_UNREAD_MS is a broken "unread" bar.
		if (prevT != null) {
			const p = t - prevT;
			timer.lastMs = Math.round(p);
			timer.maxMs = Math.max(timer.maxMs ?? 0, timer.lastMs);
			timer.n += 1;
			if (p > TICK_LONG_MS && timer.longs.length < 200) timer.longs.push([Math.round(prevT), Math.round(p)]);
			if (p > DEADLINE_UNREAD_MS) o.onMiss?.({ atMs: Math.round(t), bar: "unread", ms: Math.round(p) });
		}
		// F2: the camera's word for the step since the last tick, noted before the pushes and the view at this moment.
		const cam = o.camera(t);
		const vouched = prevT != null && (o.vouch?.(prevT, t) ?? false);
		prevT = t;
		if (typeof o.display.noteCamera === "function") o.display.noteCamera(t, cam, vouched);
		o.beforeView?.(t);
		o.onView(o.display.view(t, o.face(), cam), t);
		if (early != null) clear(early);
		early = null;
		const due = o.display.dueInMs();
		// F4: a forced number due at two views in a row was owed and not set: one "owed" row per stretch.
		if (due === 0) {
			if (owedFrom == null) owedFrom = t;
			else if (!owedSaid && t > owedFrom) {
				owedSaid = true;
				o.onMiss?.({ atMs: Math.round(t), bar: "owed", ms: Math.round(t - owedFrom) });
			}
		} else {
			owedFrom = null;
			owedSaid = false;
		}
		// Due now: this view was the forced one (or nothing exists to force); never a zero-delay loop.
		if (due != null && due > 0 && due < every) early = set(() => { early = null; tickNow(); }, due);
	};
	// SHIP4 F32 (DECISION-11): the regular tick is a schedule, not a delay after the last run: it keeps its due time, so a wait
	// behind a frame job under half an interval is absorbed (the period is `every` on average); a thread later than that restarts
	// the schedule from now (as the chained tick did), so a starved thread never gets more views than before.
	let dueAt: number | null = null;
	const loop = () => {
		if (stopped) return;
		tickNow();
		const t = now();
		dueAt = (dueAt ?? t) + every;
		if (dueAt < t + every / 2) dueAt = t + every;
		regular = set(loop, dueAt - t);
	};
	loop();
	return {
		tickNow,
		timerMs: () => ({ ...timer, longs: timer.longs.slice() }),
		/** S1d F14 rule 3: the time of the last view (null before the first), for the governor's view first. */
		lastViewMs: () => prevT,
		stop: () => {
			stopped = true;
			if (early != null) clear(early);
			if (regular != null) clear(regular);
		},
	};
}
