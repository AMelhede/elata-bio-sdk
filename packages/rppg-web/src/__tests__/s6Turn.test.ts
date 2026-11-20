// S6-SPEC 3.2 known answers, named "S6 K81" to "S6 K85" (the fork already holds K81 and K82 in faceFinderWorker.test.ts, S5's
// worker-throw fix). A fake thread with priorities (rendering, user-blocking, default; FIFO within one) on a fake clock: a task
// runs when the thread is free and it is the most urgent ready one. Each "off" run shows the answer red without F24.
declare const require: (id: string) => any;
declare const __dirname: string;
const { readFileSync } = require("fs");
const { join } = require("path");
import { AnalysisGovernor } from "../governor";
import { VideoFrameLoop } from "../videoFrameLoop";
import { f24For, turnOfQueue } from "../queueTurn";

type Ev = { at: number; prio: number; seq: number; fn: () => void };
class PThread {
	t = 0;
	private seq = 0;
	q: Ev[] = [];
	post(prio: number, fn: () => void, delay = 0): Ev {
		const e = { at: this.t + Math.max(0, delay), prio, seq: this.seq++, fn };
		this.q.push(e);
		return e;
	}
	cancel(e: unknown): void {
		const i = this.q.indexOf(e as Ev);
		if (i >= 0) this.q.splice(i, 1);
	}
	run(until: number): void {
		for (;;) {
			if (this.t >= until) break;
			const ready = this.q.filter((e) => e.at <= this.t);
			if (!ready.length) {
				if (!this.q.length) break;
				const nx = Math.min(...this.q.map((e) => e.at));
				if (nx > until) break;
				this.t = nx;
				continue;
			}
			ready.sort((a, b) => a.prio - b.prio || a.seq - b.seq);
			const e = ready[0];
			this.q.splice(this.q.indexOf(e), 1);
			e.fn();
		}
		this.t = Math.max(this.t, until);
	}
}
const RENDER = -1, USER_BLOCKING = 0, DEFAULT = 1;

function video(th: PThread, periodMs: number, ms: number) {
	let pending: ((now: number, meta: Record<string, number>) => void) | null = null;
	const v = {
		total: 0,
		currentTime: 0,
		readyState: 4,
		requestVideoFrameCallback(cb: (now: number, meta: Record<string, number>) => void) {
			pending = cb;
			return 1;
		},
		cancelVideoFrameCallback() {
			pending = null;
		},
		getVideoPlaybackQuality: () => ({ totalVideoFrames: v.total }),
	};
	for (let k = 0; k * periodMs < ms; k++) {
		const p = k * periodMs;
		th.q.push({ at: p, prio: RENDER, seq: -1e9 + k, fn: () => {
			v.total += 1;
			v.currentTime = p / 1000;
			const cb = pending;
			pending = null;
			if (cb) cb(th.t, { presentedFrames: v.total, mediaTime: p / 1000 });
		} });
	}
	return v;
}

/** The governor and the V2 loop on the fake thread; cost(k) the work of the k-th taken frame; onFrame runs at its start. */
function run(f24: "off" | "W1", periodMs: number, ms: number, cost: (k: number) => number, opts: { onFrame?: (k: number, th: PThread) => void; setup?: (th: PThread) => void } = {}) {
	const th = new PThread();
	const g = new AnalysisGovernor({ worker: false, now: () => th.t, firstWidth: null, f24, postTurn: (fn) => void th.post(DEFAULT, fn) });
	const v = video(th, periodMs, ms);
	const loop = new VideoFrameLoop(v, { now: () => th.t, setTimer: (fn, d) => th.post(DEFAULT, fn, d), clearTimer: (h) => th.cancel(h), postTask: (fn, d) => th.post(USER_BLOCKING, fn, d) }, { variant: "V2" });
	g.onTurn = () => loop.wake();
	const taken: number[] = [];
	let n = 0;
	loop.setTaker({
		nextAtMs: () => g.nextAt(),
		frame: () => {
			const t0 = th.t;
			if (!g.take(t0)) return false;
			g.plan();
			const k = n++;
			opts.onFrame?.(k, th);
			th.t += cost(k);
			g.done(t0, th.t, {});
			taken.push(t0);
			return true;
		},
	});
	opts.setup?.(th);
	th.run(ms);
	return { taken, g, th };
}

describe("S6 F24 a free window is a turn of the queue", () => {
	it("S6 K82 token: frames every 66 ms, work 150 ms, frame 1 costs 1000 ms, a default task queued during frame 1 behind 1200 ms of default work: it runs before frame 2 is pulled", () => {
		const at = (f24: "off" | "W1") => {
			let d = -1;
			const r = run(f24, 66, 6000, (k) => (k === 0 ? 1000 : 150), {
				onFrame: (k, th) => {
					if (k !== 0) return;
					th.post(DEFAULT, () => void (th.t += 1200));
					th.post(DEFAULT, () => {
						d = th.t;
						th.t += 5;
					});
				},
			});
			return { d, frame2: r.taken[1] };
		};
		const off = at("off");
		const on = at("W1");
		// eslint-disable-next-line no-console
		console.log(`S6 K82 off: default task at ${off.d}, frame 2 at ${off.frame2}; W1: ${on.d}, ${on.frame2}`);
		expect(off.d).toBeGreaterThan(off.frame2);
		expect(on.d).toBeLessThan(on.frame2);
	});

	it("S6 K83 engine: no frame between engine ready and the turn before its first frame, and one turn follows that frame", () => {
		const posted: (() => void)[] = [];
		const g = new AnalysisGovernor({ worker: false, f24: "W1", postTurn: (fn) => void posted.push(fn) });
		expect(g.take(0)).toBe(true);
		g.done(0, 10);
		posted.splice(0).forEach((f) => f());
		g.engineReady();
		expect(g.take(5000)).toBe(false);
		expect(g.nextAt()).toBe(Infinity);
		posted.splice(0).forEach((f) => f());
		expect(g.take(5001)).toBe(true);
		g.done(5001, 6020);
		expect(posted.length).toBe(1);
		expect(g.take(99_999)).toBe(false);
		const off = new AnalysisGovernor({ worker: false });
		off.take(0);
		off.done(0, 10);
		off.engineReady();
		expect(off.take(5000)).toBe(true); // red without F24: the engine's first frame is pulled at once
	});

	it("S6 K84 fast guard: work 8 ms at 33 ms frames, one-time pieces 30 ms: the same frames at the same times as without F24, every token wait under one frame period", () => {
		const cost = (k: number) => (k === 0 ? 30 : 8);
		const off = run("off", 33, 4950, cost);
		const on = run("W1", 33, 4950, cost);
		expect(on.taken).toEqual(off.taken);
		expect(on.taken.length).toBeGreaterThanOrEqual(149);
		const t = on.g.turns();
		expect(t.waits.every((w) => w < 33)).toBe(true);
	});

	it("S6 K85 steady guard: steady work 600 ms with a filler task always queued: the same frames taken, 0 tokens after frame 2", () => {
		const filler = (th: PThread) => {
			const f = () => {
				th.t += 500;
				th.post(DEFAULT, f);
			};
			th.post(DEFAULT, f);
		};
		const off = run("off", 66, 20_000, () => 600, { setup: filler });
		const on = run("W1", 66, 20_000, () => 600, { setup: filler });
		// eslint-disable-next-line no-console
		console.log(`S6 K85 taken off ${off.taken.length} W1 ${on.taken.length} tokens ${on.g.turns().asked}`);
		expect(Math.abs(on.taken.length - off.taken.length)).toBeLessThanOrEqual(1);
		expect(on.g.turns().asked).toBe(1);
	});

	it("S6 K81 start yields: three start steps and a default task queued during step 1: it runs after at most one step (red with resolved-promise awaits)", async () => {
		const busy = (ms: number) => {
			const e = Date.now() + ms;
			while (Date.now() < e) {}
		};
		const order = async (yieldBetween: () => Promise<void>) => {
			const log: string[] = [];
			const p = (async () => {
				busy(5);
				log.push("step1");
				setTimeout(() => log.push("D"), 0);
				await yieldBetween();
				busy(5);
				log.push("step2");
				await yieldBetween();
				busy(5);
				log.push("step3");
			})();
			await p;
			await new Promise((r) => setTimeout(r, 20));
			return log.indexOf("D");
		};
		expect(await order(() => Promise.resolve())).toBe(3);
		expect(await order(() => turnOfQueue((fn) => void setTimeout(fn, 0)))).toBeLessThanOrEqual(2);
		const src = readFileSync(join(__dirname, "../rppgSession.ts"), "utf8");
		expect((src.match(/await startTurn\(\)/g) ?? []).length).toBeGreaterThanOrEqual(4);
	});

	it("S6 ceiling: no held( and no wall-time window in the governor; one token helper; one askTurn per piece kind", () => {
		const gov = readFileSync(join(__dirname, "../governor.ts"), "utf8");
		expect(gov.includes("held(")).toBe(false);
		expect(/endMs \+ Math\.min\(endMs - startMs, GOV_UNIT_MS\)/.test(gov)).toBe(false);
		expect((gov.match(/this\.askTurn\(\)/g) ?? []).length).toBeLessThanOrEqual(3);
		expect((gov.match(/this\.post\(/g) ?? []).length).toBe(2);
		const q = readFileSync(join(__dirname, "../queueTurn.ts"), "utf8");
		expect((q.match(/export const postTurn/g) ?? []).length).toBe(1);
		// S6B ceiling: f24 values 2 (off, W1); W2 and the bench's global read deleted
		expect(/export type F24Variant = "off" \| "W1";/.test(q)).toBe(true);
		const ses = readFileSync(join(__dirname, "../rppgSession.ts"), "utf8");
		expect(ses.includes("__rppgF24")).toBe(false);
		expect(/f24 === "W2"/.test(ses)).toBe(false);
	});
});

describe("S6B F24 W1 is the default under governor", () => {
	it("S6B K99: a session made with { governor: true } and no f24 runs W1 and its governor asks turns (turns.asked > 0)", () => {
		expect(f24For({ governor: true })).toBe("W1");
		expect(f24For({ governor: true, f24: "off" })).toBe("off");
		expect(f24For({})).toBe("off");
		const posted: (() => void)[] = [];
		const g = new AnalysisGovernor({ worker: false, f24: f24For({ governor: true }), postTurn: (fn) => void posted.push(fn) });
		g.piece("start", 0, 200);
		g.take(300);
		expect(g.check().turns?.asked ?? 0).toBeGreaterThan(0);
		const src = readFileSync(join(__dirname, "../rppgSession.ts"), "utf8");
		expect(src.includes("const f24 = f24For(options);")).toBe(true);
	});
});
