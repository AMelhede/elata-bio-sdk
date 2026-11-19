// S4-SPEC known answers K65, K66, K66b, K67, K68, K70 (2026-11-19). One thread on a fake clock: events run in time order when the
// thread is free; a video presents a frame every `periodMs`; a pending frame request is answered by the first frame presented at
// or after the request; the callback runs, then the rendering update (`updateMs`) and only then the tasks posted from it.
// The loop module is loaded by name so these answers also run (red) on a build without it (59f67da).
// Jest provides require and __dirname; this package's tests carry no Node type declarations.
declare const require: (id: string) => any;
declare const __dirname: string;
const { readdirSync, readFileSync, statSync } = require("fs");
const { join } = require("path");
import { AnalysisGovernor } from "../governor";
import { CAMERA_STALL_MS, CameraAliveMeter } from "../displayTick";

type Ev = { at: number; seq: number; fn: () => void };
class Thread {
	t = 0;
	private q: Ev[] = [];
	private seq = 0;
	posted: (() => void)[] = [];
	at(at: number, fn: () => void): Ev {
		const e = { at, seq: this.seq++, fn };
		this.q.push(e);
		return e;
	}
	cancel(e: unknown): void {
		const i = this.q.indexOf(e as Ev);
		if (i >= 0) this.q.splice(i, 1);
	}
	run(until: number): void {
		for (;;) {
			this.q.sort((a, b) => a.at - b.at || a.seq - b.seq);
			const e = this.q[0];
			if (!e || e.at > until) break;
			this.q.shift();
			this.t = Math.max(this.t, e.at);
			e.fn();
		}
		this.t = Math.max(this.t, until);
	}
	deps() {
		return {
			now: () => this.t,
			setTimer: (fn: () => void, ms: number) => this.at(this.t + ms, fn),
			clearTimer: (h: unknown) => this.cancel(h),
			post: (fn: () => void) => void this.posted.push(fn),
		};
	}
}

type Cb = (now: number, meta: Record<string, number>) => void;
/** A video presenting a frame every periodMs from t = 0 for `ms`; callbacks are answered as described above. */
function fakeVideo(th: Thread, periodMs: number, ms: number, updateMs = 0, opts: { rvfcDead?: boolean; frozenFrom?: number } = {}) {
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
		getVideoPlaybackQuality: () => ({ totalVideoFrames: v.total }),
	};
	for (let k = 0; k * periodMs < ms; k++) {
		const p = k * periodMs;
		th.at(p, () => {
			if (opts.frozenFrom != null && p >= opts.frozenFrom) return;
			v.total += 1;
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

function loopModule(): { frameLoopFor: (v: object, deps?: unknown) => { check(): Record<string, number>; subscribe(fn: (f: unknown) => void, o?: { maxGapMs?: number }): () => void; setTaker(t: unknown): void } } | null {
	const name = "../videoFrameLoop";
	try {
		return require(name);
	} catch {
		return null;
	}
}

/** The face source on the fake thread: every frame's work (`workMs`) is spent in its picture read. */
async function faceSourceRun(periodMs: number, ms: number, workMs: number, updateMs: number) {
	const { MediaPipeFaceFrameSource } = await import("../mediaPipeFaceFrameSource");
	const th = new Thread();
	const nowSpy = jest.spyOn(performance, "now").mockImplementation(() => th.t);
	const takenAt: number[] = [];
	const ctx = {
		drawImage() {
			takenAt.push(th.t);
			th.t += workMs;
		},
		getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).map((_, i) => (i * 13) % 251) }) as ImageData,
	};
	const orig = document.createElement.bind(document);
	document.createElement = ((tag: string) => (tag === "canvas" ? ({ width: 64, height: 48, getContext: () => ctx } as unknown as HTMLCanvasElement) : orig(tag))) as typeof document.createElement;
	try {
		const video = fakeVideo(th, periodMs, ms, updateMs);
		const fl = loopModule();
		const loop = fl ? fl.frameLoopFor(video, th.deps()) : null;
		const FACE = Array.from({ length: 40 }, (_, i) => ({ x: 0.3 + (i % 8) * 0.05, y: 0.25 + Math.floor(i / 8) * 0.1 }));
		const src = new MediaPipeFaceFrameSource(video as unknown as HTMLVideoElement, { detectForVideo: () => ({ faceLandmarks: [FACE] }) } as never, 30, undefined, { landmarkEveryOther: false });
		const g = new AnalysisGovernor();
		src.governor = g;
		src.onFrame = () => {};
		await src.start();
		th.run(ms);
		const out = { video, takenAt, gov: g.check(), loop: loop ? loop.check() : null, render: g.check().work?.render ?? null, nextAt: (g as unknown as { nextAt?: () => number }).nextAt?.() };
		await src.stop();
		return out;
	} finally {
		document.createElement = orig;
		nowSpy.mockRestore();
	}
}

/** The 59f67da arm (a request inside every callback, the governor's share rule on JavaScript only), for K66's take set. */
function legacyTakenAt(periodMs: number, ms: number, workMs: number, updateMs: number): number[] {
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

describe("S4 L1 the one frame loop", () => {
	it("K65 one arm point: frames every 66 ms, frame work 300 ms, 10 s: delivered <= taken + 11, 0 requests inside a callback", async () => {
		const r = await faceSourceRun(66, 10_000, 300, 0);
		const taken = r.gov.taken;
		// eslint-disable-next-line no-console
		console.log(`K65 delivered ${r.video.delivered} taken ${taken} requests ${r.video.requests} inside a callback ${r.video.insideCallback}`);
		expect(r.video.delivered).toBeLessThanOrEqual(taken + 11);
		expect(r.video.insideCallback).toBe(0);
	});

	it("K66 the same take set on a thread that is not slow (update 0): work 8 ms takes 150 of 150; work 50 ms the same set as the 59f67da arm", async () => {
		const a = await faceSourceRun(33, 4_950, 8, 0);
		expect(a.takenAt.length).toBe(150);
		expect(a.takenAt).toEqual(legacyTakenAt(33, 4_950, 8, 0));
		const b = await faceSourceRun(33, 4_950, 50, 0);
		expect(b.takenAt).toEqual(legacyTakenAt(33, 4_950, 50, 0));
	});

	it("K66b prints the band: work 14, 15, 16 ms with a 6 ms rendering update at 33 ms frames (taken in 5 s, loop against the 59f67da arm)", async () => {
		const rows: string[] = [];
		for (const w of [12, 13, 14, 15, 16]) {
			const n = (await faceSourceRun(33, 4_950, w, 6)).takenAt.length;
			const o = legacyTakenAt(33, 4_950, w, 6).length;
			rows.push(`work ${w} ms: ${n} (59f67da ${o})`);
			expect(n).toBeLessThanOrEqual(o);
		}
		// eslint-disable-next-line no-console
		console.log(`K66b band (update 6 ms, 150 offered): ${rows.join("; ")}`);
	});

	it("K70 ceiling: files outside tests that call requestVideoFrameCallback: 1 in the library (videoFrameLoop.ts)", () => {
		const root = join(__dirname, "..");
		const hits: string[] = [];
		const walk = (d: string) => {
			for (const n of readdirSync(d)) {
				const p = join(d, n);
				if (statSync(p).isDirectory()) {
					if (n !== "__tests__" && n !== "node_modules") walk(p);
				} else if (/\.tsx?$/.test(n) && /requestVideoFrameCallback!?\s*\(/.test(readFileSync(p, "utf8").replace(/requestVideoFrameCallback\?:\s*\(/g, ""))) hits.push(n);
			}
		};
		walk(root);
		expect(hits).toEqual(["videoFrameLoop.ts"]);
	});
});

describe("S4 L2 the governor counts the rendering update", () => {
	it("K67 start 0, end 100, after-task at 400: nextAt() 500 and job render median 300", () => {
		let t = 0;
		const g = new AnalysisGovernor({ now: () => t });
		expect(g.take(0)).toBe(true);
		g.plan();
		t = 100;
		g.done(0, 100, { width: 64 });
		t = 400;
		const gg = g as unknown as { settle?: (a: number, b: number) => void; nextAt?: () => number };
		gg.settle?.(0, 400);
		const next = gg.nextAt ? gg.nextAt() : (g as unknown as { nextAtMs: number }).nextAtMs;
		expect(next).toBe(500);
		expect(g.check().work?.render?.median).toBe(300);
	});
});

describe("S4 L3 the meter on the loop", () => {
	it("K68 a CameraAliveMeter makes 0 callback requests of its own; loop frames moving: alive", () => {
		const th = new Thread();
		const video = fakeVideo(th, 33, 3_000);
		const fl = loopModule();
		const loop = fl ? fl.frameLoopFor(video, th.deps()) : null;
		const m = new CameraAliveMeter(video as never);
		th.run(1_000);
		const own = video.requests - (loop ? loop.check().armed : 0);
		expect(own).toBe(0);
		expect(m.state(th.t)).toBe("alive");
		m.stop();
	});

	it("K68 loop silent 900 ms with totalVideoFrames moving: alive; neither moving for CAMERA_STALL_MS: stalled", () => {
		const th = new Thread();
		const video = fakeVideo(th, 33, 10_000, 0, { rvfcDead: true, frozenFrom: 3_000 });
		const fl = loopModule();
		if (fl) fl.frameLoopFor(video, th.deps());
		const m = new CameraAliveMeter(video as never);
		const states: string[] = [];
		for (let t = 0; t <= 900; t += 250) {
			th.run(t);
			states.push(m.state(th.t));
		}
		expect(states.every((s) => s === "alive")).toBe(true);
		for (let t = 1000; t <= 3_000 + CAMERA_STALL_MS + 500; t += 250) {
			th.run(t);
			states.push(m.state(th.t));
		}
		expect(states[states.length - 1]).toBe("stalled");
		m.stop();
	});

	it("K68 with nextAtMs 5 s away a callback still arrives within CAMERA_STALL_MS / 2 plus one frame", () => {
		const fl = loopModule();
		expect(fl).not.toBeNull();
		const th = new Thread();
		const video = fakeVideo(th, 33, 6_000);
		const loop = fl!.frameLoopFor(video, th.deps());
		const at: number[] = [];
		loop.subscribe(() => at.push(th.t));
		const m = new CameraAliveMeter(video as never);
		loop.setTaker({ nextAtMs: () => th.t + 5_000, frame: () => false, settle: () => {} });
		th.run(6_000);
		const gaps = at.slice(1).map((x, i) => x - at[i]);
		expect(at.length).toBeGreaterThan(3);
		expect(Math.max(...gaps)).toBeLessThanOrEqual(CAMERA_STALL_MS / 2 + 33);
		loop.setTaker(null);
		m.stop();
	});
});
