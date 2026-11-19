// S4-SPEC known answers kept by S5 (2026-11-19): K66 (fast thread takes every frame), K68 (the meter on the loop), K70 (one
// requestVideoFrameCallback file). K65 (no request inside a callback), K66b and K67 (settle) are deleted by S5-SPEC 2.
declare const require: (id: string) => any;
declare const __dirname: string;
const { readdirSync, readFileSync, statSync } = require("fs");
const { join } = require("path");
import { CAMERA_STALL_MS, CameraAliveMeter } from "../displayTick";
import { Thread, fakeVideo, loopModule, faceSourceRun, legacyTakenAt } from "./loopFake";

describe("S4 L1 the one frame loop", () => {
	it("K66 the same take set on a thread that is not slow (update 0): work 8 ms takes 150 of 150, as the 59f67da arm", async () => {
		const a = await faceSourceRun(33, 4_950, 8, 0);
		expect(a.takenAt.length).toBe(150);
		expect(a.takenAt).toEqual(legacyTakenAt(33, 4_950, 8, 0));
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
		loop.setTaker({ nextAtMs: () => th.t + 5_000, frame: () => false });
		th.run(6_000);
		const gaps = at.slice(1).map((x, i) => x - at[i]);
		expect(at.length).toBeGreaterThan(3);
		expect(Math.max(...gaps)).toBeLessThanOrEqual(CAMERA_STALL_MS / 2 + 33);
		loop.setTaker(null);
		m.stop();
	});
});
