// Shared fake thread and video for the frame loop answers (S4 K65 to K70, S5 K73 to K78). One thread on a fake clock: events run in
// time order when the thread is free; a video presents a frame every `periodMs`; a pending frame request is answered by the first
// frame presented at or after the request; the callback runs, then the rendering update (`updateMs`) and only then the tasks posted
// from it. The loop module is loaded by name so these answers also run (red) on a build without it.
declare const require: (id: string) => any;
import { AnalysisGovernor } from "../governor";

type Ev = { at: number; seq: number; fn: () => void; prio: number };
export class Thread {
	t = 0;
	private q: Ev[] = [];
	private seq = 0;
	posted: (() => void)[] = [];
	/** `prio` 0 is a user-blocking task (scheduler.postTask), 1 everything else; among tasks already due the lower runs first. */
	at(at: number, fn: () => void, prio = 1): Ev {
		const e = { at, seq: this.seq++, fn, prio };
		this.q.push(e);
		return e;
	}
	cancel(e: unknown): void {
		const i = this.q.indexOf(e as Ev);
		if (i >= 0) this.q.splice(i, 1);
	}
	run(until: number): void {
		for (;;) {
			// S10 (2026-11-20): with one priority this is the time order it always was; a due user-blocking task goes first.
			const due = this.q.filter((x) => x.at <= this.t);
			const pool = due.length ? due : this.q;
			pool.sort((a, b) => a.prio - b.prio || a.at - b.at || a.seq - b.seq);
			const e = pool[0];
			if (!e || e.at > until) break;
			this.q.splice(this.q.indexOf(e), 1);
			this.t = Math.max(this.t, e.at);
			e.fn();
		}
		this.t = Math.max(this.t, until);
	}
	/** `postTask`: the engine has scheduler.postTask (a user-blocking task after ms); without it the deps have none. */
	deps(o: { postTask?: boolean } = {}) {
		return {
			now: () => this.t,
			setTimer: (fn: () => void, ms: number) => (this.timers += 1, this.at(this.t + ms, fn)),
			clearTimer: (h: unknown) => this.cancel(h),
			post: (fn: () => void) => void this.posted.push(fn),
			postTask: o.postTask ? (fn: () => void, ms: number) => (this.tasks += 1, this.taskMs.push(ms), this.at(this.t + ms, fn, 0)) : null,
		};
	}
	/** setTimer and postTask calls made through deps(). */
	timers = 0;
	tasks = 0;
	/** each postTask call's delay, ms */
	taskMs: number[] = [];
}

export type Cb = (now: number, meta: Record<string, number>) => void;
/** A video presenting a frame every periodMs from t = 0 for `ms`; callbacks are answered as described above. */
export function fakeVideo(th: Thread, periodMs: number, ms: number, updateMs = 0, opts: { rvfcDead?: boolean; frozenFrom?: number } = {}) {
	let pending: { cb: Cb; at: number } | null = null;
	let inCb = false;
	const v = {
		videoWidth: 64,
		videoHeight: 48,
		requests: 0,
		insideCallback: 0,
		delivered: 0,
		total: 0,
		requestVideoFrameCallback(cb: Cb) {
			v.requests += 1;
			if (inCb) v.insideCallback += 1;
			pending = { cb, at: th.t };
			return v.requests;
		},
		cancelVideoFrameCallback() {
			pending = null;
		},
		currentTime: 0,
		readyState: 4,
		getVideoPlaybackQuality: () => ({ totalVideoFrames: v.total }),
	};
	for (let k = 0; k * periodMs < ms; k++) {
		const p = k * periodMs;
		th.at(p, () => {
			if (opts.frozenFrom != null && p >= opts.frozenFrom) return;
			v.total += 1;
			v.currentTime = p / 1000;
			if (opts.rvfcDead || !pending || pending.at > p) return;
			const { cb } = pending;
			pending = null;
			v.delivered += 1;
			inCb = true;
			try {
				cb(th.t, { presentedFrames: v.total, mediaTime: p / 1000 });
			} finally {
				inCb = false;
			}
			th.t += updateMs; // the rendering update after the callbacks
			const posted = th.posted.splice(0);
			for (const fn of posted) th.at(th.t, fn);
		});
	}
	return v;
}

export function loopModule(): { frameLoopFor: (v: object, deps?: unknown) => { check(): Record<string, number>; subscribe(fn: (f: unknown) => void, o?: { maxGapMs?: number }): () => void; setTaker(t: unknown): void } } | null {
	const name = "../videoFrameLoop";
	try {
		return require(name);
	} catch {
		return null;
	}
}

/** The face source on the fake thread: every frame's work (`workMs`) is spent in its picture read. */
export async function faceSourceRun(periodMs: number, ms: number, workMs: number | ((width: number) => number), updateMs: number, opts: { fillerMs?: number; governor?: AnalysisGovernor; postTask?: boolean } = {}) {
	const { MediaPipeFaceFrameSource } = await import("../mediaPipeFaceFrameSource");
	const th = new Thread();
	const nowSpy = jest.spyOn(performance, "now").mockImplementation(() => th.t);
	const takenAt: number[] = [];
	const widths: number[] = [];
	const ctx = {
		drawImage(_img: unknown, _x: number, _y: number, w?: number) {
			takenAt.push(th.t);
			widths.push(w ?? 64);
			th.t += typeof workMs === "function" ? workMs(w ?? 64) : workMs;
		},
		getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).map((_, i) => (i * 13) % 251) }) as ImageData,
	};
	const orig = document.createElement.bind(document);
	document.createElement = ((tag: string) => (tag === "canvas" ? ({ width: 64, height: 48, getContext: () => ctx } as unknown as HTMLCanvasElement) : orig(tag))) as typeof document.createElement;
	try {
		const video = fakeVideo(th, periodMs, ms, updateMs);
		const fl = loopModule();
		const loop = fl ? fl.frameLoopFor(video, th.deps({ postTask: opts.postTask })) : null;
		const FACE = Array.from({ length: 40 }, (_, i) => ({ x: 0.3 + (i % 8) * 0.05, y: 0.25 + Math.floor(i / 8) * 0.1 }));
		const src = new MediaPipeFaceFrameSource(video as unknown as HTMLVideoElement, { detectForVideo: () => ({ faceLandmarks: [FACE] }) } as never, 30, undefined, { landmarkEveryOther: false });
		const g = opts.governor ?? new AnalysisGovernor();
		if (opts.fillerMs) {
			const fill = () => {
				th.t += opts.fillerMs!;
				th.at(th.t, fill);
			};
			th.at(0, fill);
		}
		src.governor = g;
		src.onFrame = () => {};
		await src.start();
		th.run(ms);
		const out = { video, takenAt, widths, g, gov: g.check(), loop: loop ? loop.check() : null, timers: th.timers, tasks: th.tasks, taskMs: th.taskMs };
		await src.stop();
		return out;
	} finally {
		document.createElement = orig;
		nowSpy.mockRestore();
	}
}

/** The 59f67da arm (a request inside every callback, the governor's share rule on JavaScript only), for K66's take set. */
export function legacyTakenAt(periodMs: number, ms: number, workMs: number, updateMs: number): number[] {
	const th = new Thread();
	const g = new AnalysisGovernor({ now: () => th.t });
	const video = fakeVideo(th, periodMs, ms, updateMs);
	const taken: number[] = [];
	const cb: Cb = () => {
		const t0 = th.t;
		if (g.take(t0)) {
			g.plan();
			taken.push(t0);
			th.t += workMs;
			g.done(t0, th.t, { width: 64 });
		}
		video.requestVideoFrameCallback(cb);
	};
	video.requestVideoFrameCallback(cb);
	th.run(ms);
	return taken;
}

