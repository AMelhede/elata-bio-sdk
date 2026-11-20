/**
 * S5-SPEC 3.1 items 1 to 3 (2026-11-19): the one video frame loop, one per video element. The only file in the library and the page
 * that calls requestVideoFrameCallback.
 *
 * Physical mechanism: a thread with less free time than frame work plus its rendering update per camera interval cannot take every
 * frame, so it must spend exactly one thread turn per frame it does take. The arm rule is decided once per delivered frame, inside
 * that frame's own task, after the taker returns (`end`): T = the median interval of the last 5 presented frames.
 *  - PUSH when the taker's `nextAtMs()` is at or before end + T: the next callback is requested now, inside the task (0 extra turns;
 *    a thread that is not slow takes every presented frame, as before S4).
 *  - PULL otherwise: no request pending; one timer at min(nextAt, last delivered + the smallest subscriber maxGapMs). The timer task
 *    reads the video's current frame itself and delivers it (newest wins: CameraX STRATEGY_KEEP_ONLY_LATEST, AVFoundation
 *    alwaysDiscardsLateVideoFrames); with no new frame it requests one callback (push once).
 * An engine with no callback runs the pull path only (it replaces the sources' own timer branches).
 * Variants (S5a screen, chosen by the `variant` option or globalThis.__rppgLoopVariant from the bench's ?loop=): V0 push always;
 * V1 the rule above with setTimeout; V2 the rule above with scheduler.postTask user-blocking where it exists, else V1.
 *
 * Long-term mechanism: one turn per taken frame, the governor's done() as the only share rule (built here).
 */
import { frameAdvanceGate } from "./frameAdvance";

/** The callback's metadata (VideoFrameCallbackMetadata); any field may be missing. `pulled` marks a frame the loop read itself. */
export type VideoFrameMeta = { presentedFrames?: number; mediaTime?: number; captureTime?: number; expectedDisplayTime?: number; pulled?: boolean; [k: string]: unknown };
/** One delivered frame, told to every subscriber: `taken` and `workMs` are the taker's (false and 0 without one). */
export type LoopFrame = { now: number; meta: VideoFrameMeta | null; armedAtMs: number; taken: boolean; workMs: number };
export type FrameTaker = { nextAtMs(): number; frame(now: number, meta: VideoFrameMeta | null): boolean; pollMs?: number };
export type LoopVariant = "V0" | "V1" | "V2";
/** The loop's self-check (S5 T14): delivered minus taken is the frames offered and not used; pulled the frames the loop read itself. */
export type FrameLoopCheck = {
	variant: LoopVariant;
	armed: number;
	delivered: number;
	taken: number;
	pulled: number;
	keepAlive: number;
	workMs: number;
	presentedFrames: number | null;
	firstTakenMs: number | null;
	/** S7 T19 (record-only): page ms at which the first 3 taken frames' work was done (the third is the first number's frame floor). */
	doneAtMs: number[];
	/** K76: pulled frames whose mediaTime did not rise or sat more than one camera interval off the elapsed time. */
	pullStampBad: number;
};
type LoopVideo = {
	requestVideoFrameCallback?: (cb: (now: number, meta: VideoFrameMeta) => void) => number;
	cancelVideoFrameCallback?: (handle: number) => void;
	getVideoPlaybackQuality?: () => { totalVideoFrames?: number };
	currentTime?: number;
	readyState?: number;
};
/** The loop's clock and task hooks (tests inject a fake thread; the browser's by default). */
export type FrameLoopDeps = {
	now: () => number;
	setTimer: (fn: () => void, ms: number) => unknown;
	clearTimer: (h: unknown) => void;
	/** V2: a user-blocking task after `ms` (scheduler.postTask); absent where the engine has none (V2 is V1 there). */
	postTask?: ((fn: () => void, ms: number) => unknown) | null;
};
export type FrameLoopOptions = { variant?: LoopVariant };

function defaultPostTask(): FrameLoopDeps["postTask"] {
	const s = (globalThis as { scheduler?: { postTask?: (fn: () => void, o: { priority: string; delay: number; signal?: unknown }) => Promise<unknown> } }).scheduler;
	if (!s || typeof s.postTask !== "function" || typeof AbortController !== "function") return null;
	return (fn, ms) => {
		const c = new AbortController();
		s.postTask!(fn, { priority: "user-blocking", delay: Math.max(0, ms), signal: c.signal }).catch(() => {});
		return c;
	};
}

const browserDeps = (): FrameLoopDeps => ({
	now: () => performance.now(),
	setTimer: (fn, ms) => setTimeout(fn, ms),
	clearTimer: (h) => {
		if (h && typeof (h as AbortController).abort === "function") (h as AbortController).abort();
		else clearTimeout(h as ReturnType<typeof setTimeout>);
	},
	postTask: defaultPostTask(),
});

const variantOf = (v: unknown): LoopVariant => (v === "V0" || v === "V2" ? v : "V1");
const median = (a: number[]): number | null => {
	if (!a.length) return null;
	const s = [...a].sort((x, y) => x - y);
	return s[s.length >> 1];
};

type Sub = { fn: (f: LoopFrame) => void; maxGapMs: number | null };

export class VideoFrameLoop {
	private subs = new Set<Sub>();
	private taker: FrameTaker | null = null;
	private handle: number | null = null;
	private pending = false;
	private timer: unknown = null;
	private inFrame = false;
	private armedAtMs = -Infinity;
	private lastDeliveredMs: number | null = null;
	private presented: number | null = null;
	/** presentedFrames minus totalVideoFrames at the last callback (a pulled frame's presentedFrames is on the callback's counter). */
	private countOffset: number | null = null;
	private lastTotal: number | null = null;
	private lastMediaTime: number | null = null;
	private lastStampMs: number | null = null;
	private recent: { t: number; c: number }[] = [];
	private firstTakenMs: number | null = null;
	private doneAtMs: number[] = [];
	private n = { armed: 0, delivered: 0, taken: 0, pulled: 0, keepAlive: 0, workMs: 0, pullStampBad: 0 };
	private onVisible: (() => void) | null = null;
	/** No callback on this engine: frameAdvance.ts decides a new frame (it trusts every read where the count is missing). */
	private gate: (() => boolean) | null = null;
	private readonly cb = (now: number, meta: VideoFrameMeta) => this.onCallback(now, meta ?? null);
	private readonly deps: FrameLoopDeps;
	readonly variant: LoopVariant;

	constructor(private readonly video: LoopVideo, deps?: Partial<FrameLoopDeps>, opts?: FrameLoopOptions) {
		this.deps = { ...browserDeps(), ...(deps ?? {}) };
		this.variant = variantOf(opts?.variant ?? (globalThis as { __rppgLoopVariant?: unknown }).__rppgLoopVariant);
	}

	/** Whether this engine has the callback (else the loop runs the pull path only). */
	get supported(): boolean {
		return typeof this.video?.requestVideoFrameCallback === "function";
	}

	subscribe(fn: (f: LoopFrame) => void, opts?: { maxGapMs?: number }): () => void {
		const s: Sub = { fn, maxGapMs: opts?.maxGapMs != null && opts.maxGapMs > 0 ? opts.maxGapMs : null };
		this.subs.add(s);
		this.listen();
		this.kick();
		return () => {
			this.subs.delete(s);
			this.idleCheck();
		};
	}

	setTaker(t: FrameTaker | null): void {
		this.taker = t;
		if (t) {
			this.listen();
			this.kick();
		} else this.idleCheck();
	}

	check(): FrameLoopCheck {
		return {
			variant: this.variant,
			armed: this.n.armed,
			delivered: this.n.delivered,
			taken: this.n.taken,
			pulled: this.n.pulled,
			keepAlive: this.n.keepAlive,
			workMs: Math.round(this.n.workMs),
			presentedFrames: this.presented,
			firstTakenMs: this.firstTakenMs == null ? null : Math.round(this.firstTakenMs),
			doneAtMs: [...this.doneAtMs],
			pullStampBad: this.n.pullStampBad,
		};
	}

	/** S6 F24: the governor's turn of the queue ran: pull the newest frame now, inside that task (the next governed piece is pulled from it). */
	wake(): void {
		if (this.pending || this.inFrame) return;
		if (!this.taker && this.subs.size === 0) return;
		this.clearTimer();
		this.pull();
	}

	/** The browser's own presented-frame count as of the last delivered frame (null before one). */
	presentedFrames(): number | null {
		return this.presented;
	}

	/** Start (or restart) the loop when nothing is armed: a callback where the engine has one, else a pull now. */
	private kick(): void {
		if (this.pending || this.inFrame) return;
		if (!this.taker && this.subs.size === 0) return;
		this.clearTimer();
		if (this.supported) this.request(this.deps.now(), false);
		else this.pull(); // no callback: the first read now, as the timer path did
	}

	private clearTimer(): void {
		if (this.timer != null) this.deps.clearTimer(this.timer);
		this.timer = null;
	}

	private request(now: number, keep: boolean): void {
		this.pending = true;
		this.armedAtMs = now;
		this.n.armed += 1;
		if (keep) this.n.keepAlive += 1;
		this.handle = this.video.requestVideoFrameCallback!(this.cb);
	}

	private total(): number | null {
		try {
			const q = this.video.getVideoPlaybackQuality?.();
			return typeof q?.totalVideoFrames === "number" ? q.totalVideoFrames : null;
		} catch {
			return null;
		}
	}

	private onCallback(now: number, meta: VideoFrameMeta | null): void {
		this.pending = false;
		this.handle = null;
		const tot = this.total();
		if (typeof meta?.presentedFrames === "number" && tot != null) this.countOffset = meta.presentedFrames - tot;
		this.deliver(now, meta, tot);
	}

	/** One delivered frame: the taker, the subscribers, then the arm rule, all inside this task. */
	private deliver(now: number, meta: VideoFrameMeta | null, tot: number | null): void {
		const startMs = this.deps.now();
		this.lastDeliveredMs = startMs;
		this.n.delivered += 1;
		if (typeof meta?.presentedFrames === "number") this.presented = meta.presentedFrames;
		const c = tot ?? (typeof meta?.presentedFrames === "number" ? meta.presentedFrames : null);
		if (c != null) {
			this.recent.push({ t: startMs, c });
			if (this.recent.length > 6) this.recent.shift();
		}
		this.lastTotal = tot;
		if (typeof meta?.mediaTime === "number") {
			this.lastMediaTime = meta.mediaTime;
			this.lastStampMs = startMs;
		}
		this.inFrame = true;
		let taken = false;
		let workMs = 0;
		try {
			const t = this.taker;
			if (t) {
				taken = t.frame(now, meta) === true;
				if (taken) {
					workMs = Math.max(0, this.deps.now() - startMs);
					this.n.taken += 1;
					this.n.workMs += workMs;
					this.firstTakenMs ??= startMs;
					if (this.doneAtMs.length < 3) this.doneAtMs.push(Math.round(startMs + workMs));
				}
			}
			const f: LoopFrame = { now, meta, armedAtMs: this.armedAtMs, taken, workMs };
			for (const s of [...this.subs]) {
				try {
					s.fn(f);
				} catch {
					/* a subscriber's fault never stops the loop */
				}
			}
		} finally {
			this.inFrame = false;
		}
		this.arm(this.deps.now());
	}

	/** The median interval of the last 5 presented frames (null before 2 frames). */
	private intervalMs(): number | null {
		const d: number[] = [];
		for (let i = 1; i < this.recent.length; i++) {
			const a = this.recent[i - 1];
			const b = this.recent[i];
			if (b.c > a.c) d.push((b.t - a.t) / (b.c - a.c));
		}
		return median(d.slice(-5));
	}

	/** The arm rule at the end of a delivered frame's task (S5-SPEC 3.1 item 1). */
	private arm(end: number): void {
		if (!this.taker && this.subs.size === 0) return;
		this.clearTimer();
		let gap = Infinity;
		for (const s of this.subs) if (s.maxGapMs != null && s.maxGapMs < gap) gap = s.maxGapMs;
		const tAt = this.taker ? this.taker.nextAtMs() : Infinity;
		const gAt = gap === Infinity || this.lastDeliveredMs == null ? Infinity : this.lastDeliveredMs + gap;
		if (!this.supported) {
			const poll = this.taker?.pollMs ?? this.intervalMs() ?? 1000 / 30;
			this.pullAt(Math.min(Math.max(tAt, end + poll), gAt));
			return;
		}
		const T = this.intervalMs();
		if (this.variant === "V0" || T == null || tAt <= end + T) {
			if (tAt !== Infinity || gAt !== Infinity) this.request(end, tAt > end + (T ?? 0) && gAt < tAt);
			return;
		}
		const at = Math.min(tAt, gAt);
		if (at === Infinity) return;
		if (gAt < tAt) this.n.keepAlive += 1;
		this.pullAt(at);
	}

	private pullAt(at: number): void {
		const ms = Math.max(0, at - this.deps.now());
		const run = () => {
			this.timer = null;
			this.pull();
		};
		this.timer = this.variant === "V2" && this.deps.postTask ? this.deps.postTask(run, ms) : this.deps.setTimer(run, ms);
	}

	/** The pull task: the video's current frame, delivered when it is new; else one callback (push once). */
	private pull(): void {
		if (this.pending || this.inFrame) return;
		const v = this.video;
		const tot = this.total();
		const ct = typeof v.currentTime === "number" ? v.currentTime : null;
		const ready = v.readyState == null || v.readyState >= 2;
		if (!this.supported) this.gate ??= frameAdvanceGate(v);
		const fresh = this.gate ? ready && this.gate() : ready && (tot != null && this.lastTotal != null ? tot > this.lastTotal : tot != null && this.lastTotal == null ? true : ct != null && ct !== this.lastMediaTime);
		const now = this.deps.now();
		if (!fresh) {
			if (this.supported) this.request(now, false);
			else this.pullAt(now + (this.taker?.pollMs ?? this.intervalMs() ?? 1000 / 30));
			return;
		}
		const meta: VideoFrameMeta = { pulled: true };
		if (ct != null) meta.mediaTime = ct;
		if (tot != null) meta.presentedFrames = this.countOffset != null ? tot + this.countOffset : tot;
		// K76: a pulled stamp rises and sits within one camera interval of the elapsed time since the last stamped frame.
		if (ct != null && this.lastMediaTime != null && this.lastStampMs != null) {
			const T = this.intervalMs() ?? 1000 / 30;
			const el = (now - this.lastStampMs) / 1000;
			const dm = ct - this.lastMediaTime;
			if (!(dm > 0) || dm > el + T / 1000) this.n.pullStampBad += 1;
		}
		this.n.pulled += 1;
		this.deliver(now, meta, tot);
	}

	private listen(): void {
		if (this.onVisible || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
		this.onVisible = () => {
			if (document.visibilityState === "visible") this.kick();
		};
		document.addEventListener("visibilitychange", this.onVisible);
	}

	/** No taker and no subscriber: cancel what is armed and stop listening. */
	private idleCheck(): void {
		if (this.taker || this.subs.size > 0) return;
		this.clearTimer();
		if (this.pending && this.handle != null && typeof this.video.cancelVideoFrameCallback === "function") this.video.cancelVideoFrameCallback(this.handle);
		this.pending = false;
		this.handle = null;
		if (this.onVisible && typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisible);
		this.onVisible = null;
	}
}

const loops = new WeakMap<object, VideoFrameLoop>();

/** The one loop of this video element (made on first use; `deps` and `opts` only on that first call, for tests and the bench). */
export function frameLoopFor(video: object, deps?: Partial<FrameLoopDeps>, opts?: FrameLoopOptions): VideoFrameLoop {
	let l = loops.get(video);
	if (!l) {
		l = new VideoFrameLoop(video as LoopVideo, deps, opts);
		loops.set(video, l);
	}
	return l;
}
