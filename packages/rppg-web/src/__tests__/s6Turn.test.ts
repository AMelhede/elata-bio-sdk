// S6-SPEC 3.2 known answers, named "S6 K81" to "S6 K85" (the fork already holds K81 and K82 in faceFinderWorker.test.ts, S5's
// worker-throw fix). A fake thread with priorities (rendering, user-blocking, default; FIFO within one) on a fake clock: a task
// runs when the thread is free and it is the most urgent ready one. Each "off" run shows the answer red without F24.
declare const require: (id: string) => any;
declare const __dirname: string;
const { readFileSync } = require("fs");
const { join } = require("path");
import { AnalysisGovernor } from "../governor";
import { VideoFrameLoop } from "../videoFrameLoop";
import { f24For, turnOfQueue, sessionFirstNumber, numberOnScreen, FirstNumber } from "../queueTurn";
import { PulseDisplay } from "../pulseDisplay";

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
// S7 F28: `unset` runs the governor before the session's first number (no turn waited); by default the number is set first, so
// K82 to K85 test F24 W1 as it runs after the first number (restated 2026-11-20, S7-SPEC K128). `turnMs`: a turn answers that late.
function run(f24: "off" | "W1", periodMs: number, ms: number, cost: (k: number) => number, opts: { onFrame?: (k: number, th: PThread) => void; setup?: (th: PThread, g: AnalysisGovernor) => void; unset?: boolean; turnMs?: number } = {}) {
	const th = new PThread();
	const g = new AnalysisGovernor({ worker: false, now: () => th.t, firstWidth: null, f24, postTurn: (fn) => void th.post(DEFAULT, fn, opts.turnMs ?? 0) });
	if (!opts.unset) g.numberSet();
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
	opts.setup?.(th, g);
	th.run(ms);
	return { taken, g, th, loop };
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
		g.numberSet();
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
		g.numberSet(); // S7 F28: turns are asked from the first number on (restated 2026-11-20)
		g.piece("start", 0, 200);
		g.take(300);
		expect(g.check().turns?.asked ?? 0).toBeGreaterThan(0);
		const src = readFileSync(join(__dirname, "../rppgSession.ts"), "utf8");
		expect(src.includes("const f24 = f24For(options);")).toBe(true);
	});
});

describe("S7 F28 no queue turn is waited before the session's first number", () => {
	// The start as S7-SPEC 1(b) measured it: 5 start steps, the start piece, frame 1 and the engine's first frame are one-time pieces;
	// every turn answers 4200 ms after it is asked (the S5 u-t40-1core probe median). Work 300 ms a frame at 66 ms frames.
	const start = async (gate: FirstNumber) => {
		let waited = 0;
		const post = (fn: () => void) => {
			waited += 4200;
			fn();
		};
		for (let i = 0; i < 5; i++) await gate.startTurn(post);
		return waited;
	};
	const frames = (unset: boolean) =>
		run("W1", 66, 60_000, () => 300, {
			unset,
			turnMs: 4200,
			setup: (th, g) => {
				g.piece("start", 0, 0);
				th.post(DEFAULT, () => g.engineReady(), 500);
			},
		});

	it("S7 K127 fake clock, turns answer after 4200 ms: start to the third done frame waits 0 ms of turns, turns.beforeNumber 0 (red with the number set: F24 W1 before F28)", async () => {
		const on = sessionFirstNumber();
		expect(await start(on)).toBe(0);
		const f = frames(true);
		const t3 = f.taken[2];
		expect(f.g.turns().asked).toBe(0);
		expect(f.g.turns().beforeNumber).toBe(0);
		// the third frame comes when the share rule alone (no token: "off") brings it: work, never a wait on a turn
		expect(t3).toBe(run("off", 66, 60_000, () => 300).taken[2]);
		// S7 T19 (record-only): the loop's self-check holds the page ms of the first 3 done frames
		expect(f.loop.check().doneAtMs).toEqual([f.taken[0] + 300, f.taken[1] + 300, t3 + 300]);
		// red arm: the same start with the flag set (the a394f30 rule): 5 start turns and the turns before frame 3
		const red = new FirstNumber();
		red.numberSet();
		const w = await start(red);
		const r = frames(false);
		const turnsBefore3 = r.g.turns().waits.length;
		// eslint-disable-next-line no-console
		console.log(`S7 K127 F28: start turns 0 ms, frame 3 at ${t3} ms; before F28: start ${w} ms, frame 3 at ${r.taken[2]} ms, ${turnsBefore3} turns`);
		expect(w).toBe(21_000);
		expect(r.taken[2]).toBeGreaterThan(t3 + 4200);
	});

	it("S7 K128 after numberSet(): a piece() and an engine-fresh frame each wait one turn (F24 kept)", () => {
		const posted: (() => void)[] = [];
		const g = new AnalysisGovernor({ worker: false, f24: "W1", postTurn: (fn) => void posted.push(fn) });
		expect(g.take(0)).toBe(true);
		g.done(0, 10);
		g.piece("start", 20, 30);
		expect(posted.length).toBe(0);
		expect(g.take(40)).toBe(true);
		g.done(40, 50);
		g.numberSet();
		g.piece("restart", 60, 70);
		expect(posted.length).toBe(1);
		expect(g.take(80)).toBe(false);
		posted.splice(0).forEach((f) => f());
		expect(g.take(90)).toBe(true);
		g.done(90, 100);
		g.engineReady();
		expect(posted.length).toBe(1);
		expect(g.take(200)).toBe(false);
		posted.splice(0).forEach((f) => f());
		expect(g.take(210)).toBe(true);
		g.done(210, 220);
		expect(posted.length).toBe(1);
		expect(g.turns().beforeNumber).toBe(0);
	});

	it("S7 K129 a second session starts unset; the display's first stamp sets the newest session's flag only", () => {
		const a = sessionFirstNumber();
		const d = new PulseDisplay();
		d.push(0, 72);
		expect(a.isSet).toBe(false);
		d.view(10);
		expect(a.isSet).toBe(true);
		const b = sessionFirstNumber();
		expect(b.isSet).toBe(false);
		d.view(20); // the same number again: no new stamp
		expect(b.isSet).toBe(false);
		numberOnScreen();
		expect(b.isSet).toBe(true);
		const posted: (() => void)[] = [];
		const g = new AnalysisGovernor({ worker: false, f24: "W1", postTurn: (fn) => void posted.push(fn), firstNumber: sessionFirstNumber() });
		g.piece("start", 0, 10);
		expect(g.take(20)).toBe(true);
		expect(posted.length).toBe(0);
	});

	it("S7 K130 ceiling: exported constants of queueTurn and governor unchanged in count (F28 adds none)", () => {
		const n = (f: string) => (readFileSync(join(__dirname, f), "utf8").match(/^export const /gm) ?? []).length;
		expect(n("../queueTurn.ts")).toBe(3);
		expect(n("../governor.ts")).toBe(14);
	});
});
