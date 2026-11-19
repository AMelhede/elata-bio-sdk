import { AnalysisGovernor, GOVERNOR_RUNGS, GOVERNOR_SHED_MS, GOVERNOR_UP_AFTER_MS, GOVERNOR_UP_MS } from "../governor";

// S1c-SPEC F4 known answers (K14, K15, the ceiling), fake clock: one thread runs the frames' work and the display's tick.

const FPS = 15;
const TICK_MS = 250;

/**
 * One thread on a fake clock: frames offered every 1/FPS s (a frame whose callback finds the thread busy is not offered),
 * the tick due every TICK_MS and run as soon as the thread is free. `work(plan)` is one taken frame's W.
 */
function run(g: AnalysisGovernor, ms: number, work: (p: ReturnType<AnalysisGovernor["plan"]>, t: number) => number, from = 0, busy = { until: from }) {
	const taken: { at: number; w: number; level: number }[] = [];
	let last: ReturnType<AnalysisGovernor["plan"]> | null = null;
	let tickLate = 0;
	let nextTick = Math.ceil(from / TICK_MS) * TICK_MS;
	for (let k = Math.ceil((from * FPS) / 1000); (k * 1000) / FPS < from + ms; k++) {
		const t = (k * 1000) / FPS;
		while (nextTick <= t) {
			const ranAt = Math.max(nextTick, busy.until);
			tickLate = Math.max(tickLate, ranAt - nextTick);
			nextTick += TICK_MS;
		}
		if (t < busy.until) continue;
		if (!g.take(t)) continue;
		const level = g.rung();
		last = g.plan();
		const w = work(last, t);
		busy.until = t + w;
		taken.push({ at: t, w, level });
		// S1d F14: the finder's part and the width go with the work, as the source hands them over.
		const p = last;
		g.done(t, t + w, { finderMs: p && p.finder ? 450 * ((p.width ?? 640) / 640) : 0, width: p ? (p.width ?? 640) : null });
	}
	return { taken, tickLate, busy };
}

/** W falls with the finder share and the width: a finder call 450 ms at width 640 (scaled by the width), 50 ms the rest. */
const heavy = (p: { finder: boolean; width: number | null; assumed: boolean }) => (p.finder ? 450 * ((p.width ?? 640) / 640) : 0) + 50 * ((p.width ?? 640) / 640);

describe("F4: the analysis governor", () => {
	it("K14: work of 500 ms a frame at 15 frames a second: at most 1 frame a second before the first shed, the tick never later than 500 ms, W under 125 ms in one shed (S1d F14)", () => {
		const g = new AnalysisGovernor({ worker: false });
		const r = run(g, 60_000, heavy);
		const firstShed = g.log[0]?.atMs ?? Infinity;
		const before = r.taken.filter((f) => f.at < firstShed);
		for (let s = 0; s * 1000 < firstShed; s++) expect(before.filter((f) => f.at >= s * 1000 && f.at < (s + 1) * 1000).length).toBeLessThanOrEqual(1);
		expect(r.tickLate).toBeLessThanOrEqual(500);
		const settled = g.check();
		expect(settled.medianWorkMs).not.toBeNull();
		expect(settled.medianWorkMs!).toBeLessThan(GOVERNOR_SHED_MS);
		// S1d F14 rule 6: W_f 450, W_px 50, no worker: the finder every 16th frame (50 + 450/16 = 78 ms) in one step.
		expect(g.log.length).toBe(1);
		expect(g.check().rung).toBe("finder/16");
		// Frames taken without a finder call raise the analysed rate above the 1 a second of rung 0.
		const last10 = r.taken.filter((f) => f.at >= 50_000).length / 10;
		expect(last10).toBeGreaterThan(1);
	});

	it("K15: one rung up after 30 s with W under 40 ms, none before", () => {
		const g = new AnalysisGovernor({ worker: false });
		const a = run(g, 20_000, heavy);
		const level = g.rung();
		expect(level).toBeGreaterThanOrEqual(1);
		const light = () => 20;
		const lightFrom = a.busy.until;
		const b = run(g, GOVERNOR_UP_AFTER_MS - 1_000, light, 20_000, a.busy);
		expect(b.taken.every((f) => f.level === level)).toBe(true);
		expect(g.rung()).toBe(level);
		run(g, 3_000, light, 20_000 + GOVERNOR_UP_AFTER_MS - 1_000, b.busy);
		expect(g.rung()).toBe(level - 1);
		const up = g.log[g.log.length - 1];
		expect(up.wMs).toBeLessThan(GOVERNOR_UP_MS);
		expect(up.atMs - lightFrom).toBeGreaterThanOrEqual(GOVERNOR_UP_AFTER_MS);
		expect(up.atMs - lightFrom).toBeLessThanOrEqual(GOVERNOR_UP_AFTER_MS + 1_000);
	});

	it("the share rule: a frame is taken no sooner than W after the work ended", () => {
		const g = new AnalysisGovernor();
		expect(g.take(0)).toBe(true);
		g.plan();
		g.done(0, 200);
		expect(g.take(399)).toBe(false);
		expect(g.take(400)).toBe(true);
	});

	it("ceiling: the governor has 8 rungs or fewer to shed, ending on rung Z (no finder call)", () => {
		expect(GOVERNOR_RUNGS.length - 1).toBeLessThanOrEqual(8);
		expect(GOVERNOR_RUNGS[GOVERNOR_RUNGS.length - 1].assumed).toBe(true);
		const g = new AnalysisGovernor({ worker: false });
		run(g, 300_000, () => 1_000);
		expect(g.rung()).toBe(GOVERNOR_RUNGS.length - 1);
		expect(g.plan().finder).toBe(false);
	});
});

describe("F4 in the source and the tick", () => {
	it("a frame the governor plans without a finder call keeps the last box and calls no finder; the self-check shows the governor", async () => {
		const { MediaPipeFaceFrameSource } = await import("../mediaPipeFaceFrameSource");
		const ctx = { drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).map((_, i) => (i * 13) % 251) }) as ImageData };
		const orig = document.createElement.bind(document);
		document.createElement = ((tag: string) => (tag === "canvas" ? ({ width: 64, height: 48, getContext: () => ctx } as unknown as HTMLCanvasElement) : orig(tag))) as typeof document.createElement;
		try {
			let cb: ((now: number, meta: unknown) => void) | null = null;
			const video = { videoWidth: 64, videoHeight: 48, requestVideoFrameCallback: (f: typeof cb) => { cb = f; return 1; }, cancelVideoFrameCallback() {} } as unknown as HTMLVideoElement;
			const FACE = Array.from({ length: 40 }, (_, i) => ({ x: 0.3 + (i % 8) * 0.05, y: 0.25 + Math.floor(i / 8) * 0.1 }));
			let calls = 0;
			const src = new MediaPipeFaceFrameSource(video, { detectForVideo: () => { calls += 1; return { faceLandmarks: [FACE] }; } } as never, 15, undefined, { landmarkEveryOther: false });
			const g = new AnalysisGovernor();
			src.governor = g;
			const frames: { roi?: unknown; faceAnswer?: boolean | null }[] = [];
			src.onFrame = (f) => frames.push(f);
			await src.start();
			// Drive the governor to rung Z with heavy work, then check frames there call no finder.
			(g as unknown as { move: (l: number, a: number, w: number) => void }).move(GOVERNOR_RUNGS.length - 1, 0, 999);
			expect(g.rung()).toBe(GOVERNOR_RUNGS.length - 1);
			for (let k = 0; k < 30; k++) cb!(k * 67, { mediaTime: k / 15, presentedFrames: k + 1 });
			expect(calls).toBe(0);
			expect(frames.length).toBeGreaterThan(0);
			expect(frames.every((f) => f.faceAnswer == null)).toBe(true);
			expect(src.getGovernor()?.rung).toBe("Z");
			await src.stop();
		} finally {
			document.createElement = orig;
		}
	});

	it("the tick writes an 'unread' row for a period over 2 s and one 'owed' row while a forced number is due and not set", async () => {
		const { startDisplayTick, DEADLINE_UNREAD_MS } = await import("../displayTick");
		let t = 0;
		let due: number | null = 5000;
		const timers: (() => void)[] = [];
		const rows: { bar: string; ms: number }[] = [];
		const display = { view: () => ({ kind: "measuring" }), dueInMs: () => due } as never;
		const tick = startDisplayTick({ display, camera: () => "alive", face: () => true, onView: () => {}, now: () => t, intervalMs: 250, setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {}, onMiss: (r) => rows.push(r) });
		t = 250; tick.tickNow();
		t = 250 + DEADLINE_UNREAD_MS + 500; tick.tickNow();
		expect(rows).toEqual([{ atMs: t, bar: "unread", ms: DEADLINE_UNREAD_MS + 500 }]);
		due = 0;
		for (let i = 1; i <= 4; i++) { t += 250; tick.tickNow(); }
		expect(rows.filter((r) => r.bar === "owed").length).toBe(1);
		expect(tick.timerMs().maxMs).toBe(DEADLINE_UNREAD_MS + 500);
		tick.stop();
	});
});
