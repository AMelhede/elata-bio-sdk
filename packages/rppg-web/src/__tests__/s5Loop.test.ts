// S5-SPEC known answers K73 to K76 and K78 (2026-11-19): one main-thread turn per frame (push when the next frame is used, pull
// when it is not), L2 settle deleted. Fake thread and video from loopFake.ts. Each was red on ecb8a65.
declare const require: (id: string) => any;
declare const __dirname: string;
const { readFileSync } = require("fs");
const { join } = require("path");
import { Thread, loopModule, faceSourceRun, legacyTakenAt } from "./loopFake";

/** K73 on ecb8a65 (measured 2026-11-19 with this file's scenario): frames taken in 10 s. */
const ECB_K73_TAKEN = 6;

describe("S5 one turn per frame", () => {
	it("K73 one turn: frames every 66 ms, work 300 ms, a 500 ms filler always queued: at least 1.5 x ecb8a65's frames, delivered = taken", async () => {
		const r = await faceSourceRun(66, 10_000, 300, 0, { fillerMs: 500 });
		const lc = r.loop as Record<string, number> | null;
		// eslint-disable-next-line no-console
		console.log(`K73 taken ${r.takenAt.length} (ecb8a65 ${ECB_K73_TAKEN}) delivered ${lc?.delivered} loop taken ${lc?.taken} pulled ${lc?.pulled}`);
		expect(r.takenAt.length).toBeGreaterThanOrEqual(1.5 * ECB_K73_TAKEN);
		expect(lc?.delivered).toBe(lc?.taken);
	});

	it("K74 fast guard: work 8 ms at 33 ms frames and the K66b band (work 14 to 16 ms, update 6 ms): 150 of 150 at 59f67da's times", async () => {
		const a = await faceSourceRun(33, 4_950, 8, 0);
		expect(a.takenAt).toEqual(legacyTakenAt(33, 4_950, 8, 0));
		expect(a.takenAt.length).toBe(150);
		for (const w of [14, 15, 16]) {
			const r = await faceSourceRun(33, 4_950, w, 6);
			const o = legacyTakenAt(33, 4_950, w, 6);
			expect(o.length).toBe(150);
			expect(r.takenAt).toEqual(o);
		}
	});

	it("K75 mode rule: work 50 ms at 33 ms frames: the next delivery is a pull at end + 50, none pending; work 10 ms: a request inside the callback", async () => {
		const slow = await faceSourceRun(33, 3_000, 50, 0);
		const d = slow.takenAt.slice(5).map((x, i, a) => (i ? x - a[i - 1] : null)).filter((x): x is number => x != null);
		const lc = slow.loop as Record<string, number> | null;
		// eslint-disable-next-line no-console
		console.log(`K75 work 50: gaps ${d.slice(0, 6).join(",")} pulled ${lc?.pulled} requests ${slow.video.requests}`);
		expect(d.every((x) => x === 100)).toBe(true);
		expect(lc?.pulled ?? 0).toBeGreaterThan(20);
		expect(slow.video.requests).toBeLessThanOrEqual(3);
		const fast = await faceSourceRun(33, 3_000, 10, 0);
		expect(fast.video.insideCallback).toBeGreaterThan(80);
		expect((fast.loop as Record<string, number> | null)?.pulled ?? 0).toBe(0);
	});

	it("K76 pull identity: the same frame delivers nothing (one callback is asked instead); a new frame is delivered with pulled: true", () => {
		const fl = loopModule();
		expect(fl).not.toBeNull();
		// Pull check on a loop of its own: a video that never presents by callback (rvfc dead) after two callback frames.
		const th2 = new Thread();
		let pending: ((n: number, m: Record<string, number>) => void) | null = null;
		const vid = {
			total: 0,
			currentTime: 0,
			readyState: 4,
			requests: 0,
			requestVideoFrameCallback(cb: (n: number, m: Record<string, number>) => void) {
				vid.requests += 1;
				pending = cb;
				return vid.requests;
			},
			getVideoPlaybackQuality: () => ({ totalVideoFrames: vid.total }),
		};
		const l2 = fl!.frameLoopFor(vid, th2.deps());
		const got: Record<string, unknown>[] = [];
		let nextAt = -Infinity;
		l2.setTaker({ nextAtMs: () => nextAt, frame: (_n: number, m: Record<string, unknown> | null) => (got.push(m ?? {}), true) });
		const callbackFrame = (t: number) => {
			th2.run(t);
			vid.total += 1;
			vid.currentTime = t / 1000;
			const cb = pending;
			pending = null;
			cb?.(t, { presentedFrames: vid.total, mediaTime: t / 1000 });
		};
		callbackFrame(0);
		callbackFrame(33);
		nextAt = 33 + 500; // far: the rule pulls at nextAt
		callbackFrame(66);
		const reqBefore = vid.requests;
		th2.run(66 + 500 + 1); // the pull task: no new frame since 66 ms
		expect(got.length).toBe(3);
		expect(vid.requests).toBe(reqBefore + 1);
		// a new frame presented (by the video, no callback answered), then the next pull reads it
		nextAt = 700;
		callbackFrame(600);
		vid.total += 1;
		vid.currentTime = 0.633;
		th2.run(701);
		expect(got.length).toBe(5);
		expect(got[4].pulled).toBe(true);
		expect(got[4].mediaTime).toBe(0.633);
		expect((l2.check() as Record<string, number>).pulled).toBe(1);
	});

	it("K78 ceiling: no settle, no job render, no MessageChannel in the loop; the governor has no render job", () => {
		const src = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");
		const loopSrc = src("videoFrameLoop.ts");
		expect(/settle/.test(loopSrc)).toBe(false);
		expect(/MessageChannel/.test(loopSrc)).toBe(false);
		const gov = src("governor.ts");
		expect(/settle\(|record\("render"|over_unit render/.test(gov)).toBe(false);
	});
});
