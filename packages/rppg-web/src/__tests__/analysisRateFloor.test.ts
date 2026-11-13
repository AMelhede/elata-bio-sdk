import type { Frame } from "../frameSource";
import {
	ANALYSIS_RATE_FLOOR_FPS,
	FACE_HOLD_KEEP_SHIFT,
	FACE_HOLD_MAX_MS,
	FINDER_COST_RUNS,
	LANDMARK_STILL_SHIFT,
	landmarkShift,
	MediaPipeFaceFrameSource,
	unheldRate,
} from "../mediaPipeFaceFrameSource";
import type { FaceLandmarkerLike, FaceLandmarkerResult } from "../mediapipeLoader";

// Session option analysisRateFloor (2026-11-12, evsave specs/SPEC-L1-SLOW.md): the pulse keeps its samples on any CPU.
// The model here is the slowed bench's own numbers (evsave scratchpad c5/keep, android-go-vga15 and tablet cells at 6x):
// a 15 fps camera, a finder run of 200 to 330 ms on the page's thread, so every analysed frame was a finder frame.
// Each test drives the source as a browser does: a callback at the first camera frame after the thread is free.

class FakeCtx {
	private data: Uint8ClampedArray;
	constructor(w: number, h: number) {
		this.data = new Uint8ClampedArray(w * h * 4).fill(128);
	}
	drawImage() {}
	getImageData(_x: number, _y: number, w: number, h: number) {
		return { data: this.data.slice(0, w * h * 4) } as ImageData;
	}
}
function setupCanvas(w: number, h: number) {
	const orig = document.createElement.bind(document);
	document.createElement = ((tag: string) =>
		tag === "canvas"
			? ({ width: w, height: h, getContext: () => new FakeCtx(w, h) } as unknown as HTMLCanvasElement)
			: orig(tag)) as any;
	return () => {
		document.createElement = orig;
	};
}

type Lm = { x: number; y: number };
const FACE: Lm[] = [
	{ x: 0.4, y: 0.4 },
	{ x: 0.6, y: 0.4 },
	{ x: 0.5, y: 0.55 },
];
/** The face moved by `dx` of the frame's width (the face is 0.2 wide, so 0.004 is 2% of it). */
const moved = (dx: number): Lm[] => FACE.map((p) => ({ x: p.x + dx, y: p.y }));

type Run = {
	frames: Frame[];
	/** Callback times of the frames that went out with a face. */
	analysed: number[];
	/** Callback times of the finder runs. */
	finds: number[];
	src: MediaPipeFaceFrameSource;
};

/**
 * `seconds` of a camera at `cameraFps` on a thread where a finder run takes `finderMs` and every frame `workMs` more.
 * `face(i)` is what the i-th finder run returns. `floor` is the option as the session hands it, or null for off.
 */
function run(o: {
	cameraFps: number;
	/** How long a finder run takes, or what the i-th one takes. */
	finderMs: number | ((i: number) => number);
	workMs?: number;
	seconds: number;
	floor: { fps: number; keepShift: number; holdMs: number } | null;
	face?: (i: number) => Lm[] | null;
	gateOpen?: boolean;
	track?: boolean;
	presented?: boolean;
}): Run {
	const restore = setupCanvas(200, 100);
	const T = 1000 / o.cameraFps;
	let clock = 0;
	let calls = 0;
	const finds: number[] = [];
	let nowCb = 0;
	const detectForVideo = jest.fn((): FaceLandmarkerResult => {
		finds.push(nowCb);
		clock += typeof o.finderMs === "function" ? o.finderMs(calls) : o.finderMs;
		const lm = o.face ? o.face(calls) : FACE;
		calls += 1;
		return { faceLandmarks: lm ? [lm] : [] };
	});
	const src = new MediaPipeFaceFrameSource(
		{ videoWidth: 200, videoHeight: 100 } as unknown as HTMLVideoElement,
		{ detectForVideo } as unknown as FaceLandmarkerLike,
		o.cameraFps,
	);
	src.clock = () => clock;
	src.blinkGateOpen = () => o.gateOpen !== false;
	src.rateFloor = o.floor;
	const frames: Frame[] = [];
	const analysed: number[] = [];
	src.onFrame = (f) => {
		frames.push(f);
		if (f.landmarks) analysed.push(nowCb);
	};
	for (let k = 0; k * T < o.seconds * 1000; ) {
		nowCb = k * T;
		clock = Math.max(clock, nowCb);
		const md = o.presented === false ? null : { mediaTime: 0, presentedFrames: k + 1 };
		if (o.track) (src as any).detectAndEmit(nowCb, null, { displayWidth: 200, displayHeight: 100, timestamp: nowCb * 1000 });
		else (src as any).detectAndEmit(nowCb, md);
		clock += o.workMs ?? 1;
		// The next callback is the first camera frame after the thread is free; the frames between were never read.
		k = Math.max(k + 1, Math.ceil(clock / T - 1e-9));
	}
	restore();
	return { frames, analysed, finds, src };
}

/** The fewest analysed frames in any whole second from `fromMs` on (windows stepped by 100 ms). */
function worstSecond(analysed: number[], fromMs: number, toMs: number): number {
	let worst = Infinity;
	for (let a = fromMs; a + 1000 <= toMs; a += 100) worst = Math.min(worst, analysed.filter((t) => t >= a && t < a + 1000).length);
	return worst;
}
const ON = { fps: ANALYSIS_RATE_FLOOR_FPS, keepShift: FACE_HOLD_KEEP_SHIFT, holdMs: FACE_HOLD_MAX_MS };
const sameFinds = (a: Run, b: Run) => {
	expect(b.finds).toEqual(a.finds);
	expect(b.analysed).toEqual(a.analysed);
	expect(b.frames.map((f) => f.landmarks)).toEqual(a.frames.map((f) => f.landmarks));
};

describe("analysisRateFloor: a finder slower than the camera no longer sets the analysed rate", () => {
	test("the constants: 9 frames a second (a 3 Hz pulse at a third of the frame rate), a 2% shift, a hold whose rhythm is under the band", () => {
		expect(ANALYSIS_RATE_FLOOR_FPS).toBe(9);
		expect(FACE_HOLD_KEEP_SHIFT).toBe(LANDMARK_STILL_SHIFT);
		expect(FACE_HOLD_MAX_MS).toBe(1500);
		// One finder frame per hold: its period (the hold and at least one more frame) is longer than the 0.7 Hz band edge's.
		expect(FACE_HOLD_MAX_MS).toBeGreaterThan(1000 / 0.7);
	});

	test.each([
		[200, 15],
		[267, 15],
		[330, 15],
		[267, 30],
		[400, 30],
	])("a %i ms finder on a %i fps camera: under 9 analysed frames a second today, 9 or more in every second with the floor", (finderMs, cameraFps) => {
		const off = run({ cameraFps, finderMs, seconds: 20, floor: null });
		const on = run({ cameraFps, finderMs, seconds: 20, floor: ON });
		expect(off.analysed.length / 20).toBeLessThan(9);
		// After the first five finder frames (their median time is the device's), every whole second holds the floor.
		expect(worstSecond(on.analysed, 3000, 20_000)).toBeGreaterThanOrEqual(9);
		expect(on.analysed.length).toBeGreaterThan(off.analysed.length);
		// The finder still runs, and no frame reads a face older than the cap.
		expect(on.finds.length).toBeGreaterThan(8);
		expect(on.src.rateFloorRecord()?.max_age_ms).toBeLessThanOrEqual(FACE_HOLD_MAX_MS);
	});

	test("the worst bench cell (a 330 ms finder, 15 fps): analysed frames against delivered go from under a third to over two thirds", () => {
		const off = run({ cameraFps: 15, finderMs: 330, seconds: 30, floor: null });
		const on = run({ cameraFps: 15, finderMs: 330, seconds: 30, floor: ON });
		expect(off.analysed.length / (15 * 30)).toBeLessThan(0.34);
		expect(on.analysed.length / (15 * 30)).toBeGreaterThan(0.66);
	});

	test("a device over the floor is untouched: the same finder runs and the same points on every frame", () => {
		// 30 fps, a 10 ms finder (a laptop); 30 fps, a 40 ms finder (a phone at 15 to 20 analysed a second).
		for (const finderMs of [10, 40]) sameFinds(run({ cameraFps: 30, finderMs, seconds: 10, floor: null }), run({ cameraFps: 30, finderMs, seconds: 10, floor: ON }));
	});

	test("a slow camera on a fast thread is untouched: the finder costs it no frame (7.5 fps, a 20 ms finder)", () => {
		const off = run({ cameraFps: 7.5, finderMs: 20, seconds: 10, floor: null });
		const on = run({ cameraFps: 7.5, finderMs: 20, seconds: 10, floor: ON });
		expect(off.analysed.length / 10).toBeLessThan(9);
		sameFinds(off, on);
		expect(on.src.rateFloorRecord()?.held_frames).toBe(0);
	});

	test("a moving face is never held: 5% of its width between finds, the finder keeps its own schedule", () => {
		const face = (i: number) => moved(0.01 * i);
		const off = run({ cameraFps: 15, finderMs: 267, seconds: 10, floor: null, face });
		const on = run({ cameraFps: 15, finderMs: 267, seconds: 10, floor: ON, face });
		sameFinds(off, on);
	});

	test("nothing is held until the check's blink gate is open (the finder keeps sampling the eyes)", () => {
		const off = run({ cameraFps: 15, finderMs: 267, seconds: 10, floor: null, gateOpen: false });
		const on = run({ cameraFps: 15, finderMs: 267, seconds: 10, floor: ON, gateOpen: false });
		sameFinds(off, on);
	});

	test("a lost face is never held: the finder runs on every frame until it is back", () => {
		const on = run({ cameraFps: 15, finderMs: 267, seconds: 20, floor: ON, face: (i) => (i >= 3 && i < 7 ? null : FACE) });
		expect(on.frames.filter((f) => !f.landmarks).length).toBe(4);
		// Four finder runs in a row, one per frame the thread was free for, none held between them.
		const lost = on.finds.slice(3, 8);
		for (let i = 1; i < lost.length; i++) expect(lost[i] - lost[i - 1]).toBeLessThan(400);
	});

	test("holdMs sets the oldest find a frame is read from: 1 s gives one finder run a second", () => {
		const on = run({ cameraFps: 15, finderMs: 267, seconds: 20, floor: { ...ON, holdMs: 1000 } });
		const gaps = on.finds.slice(3).map((t, i) => t - on.finds[i + 2]);
		expect(Math.max(...gaps)).toBeLessThanOrEqual(1000 + 1000 / 15 + 1);
		expect(on.src.rateFloorRecord()?.max_age_ms).toBeLessThanOrEqual(1000);
		expect(worstSecond(on.analysed, 3000, 20_000)).toBeGreaterThanOrEqual(9);
	});

	test("the cap: a 900 ms finder cannot reach the floor, and still runs within FACE_HOLD_MAX_MS of the last find", () => {
		const on = run({ cameraFps: 15, finderMs: 900, seconds: 60, floor: ON });
		const gaps = on.finds.slice(1).map((t, i) => t - on.finds[i]);
		// From one find's frame to the next: the hold's cap plus one camera frame at most.
		expect(Math.max(...gaps.slice(2))).toBeLessThanOrEqual(FACE_HOLD_MAX_MS + 1000 / 15 + 1);
		expect(on.analysed.length / 60).toBeGreaterThan(5);
		expect(run({ cameraFps: 15, finderMs: 900, seconds: 60, floor: null }).analysed.length / 60).toBeLessThan(1.2);
	});

	test("without the callback's frame count (the timer path) the camera's interval is the rate the source started at", () => {
		const on = run({ cameraFps: 15, finderMs: 267, seconds: 20, floor: ON, presented: false });
		expect(worstSecond(on.analysed, 3000, 20_000)).toBeGreaterThanOrEqual(9);
	});

	test("hidden-page frames (the track feed) keep their own schedule", () => {
		const off = run({ cameraFps: 15, finderMs: 267, seconds: 6, floor: null, track: true });
		const on = run({ cameraFps: 15, finderMs: 267, seconds: 6, floor: ON, track: true });
		sameFinds(off, on);
	});

	test("the floor is where it starts: a device at 12 analysed frames a second is left alone at 9 and held at 14", () => {
		// 30 fps, a 200 ms finder with the still-face reuse: 4 frames every 333 ms, 12 a second.
		const cfg = { cameraFps: 30, finderMs: 200, seconds: 20 };
		const off = run({ ...cfg, floor: null });
		expect(off.analysed.length / 20).toBeGreaterThan(11);
		expect(off.analysed.length / 20).toBeLessThan(13);
		sameFinds(off, run({ ...cfg, floor: ON }));
		const at14 = run({ ...cfg, floor: { ...ON, fps: 14 } });
		expect(at14.analysed.length / 20).toBeGreaterThan(24);
	});

	test("unheldRate: the schedule's own rate from a finder frame's time and the camera's interval", () => {
		const T15 = 1000 / 15, T30 = 1000 / 30;
		// The bench's slow cells: every analysed frame a finder frame (3 to 3.75 a second), or one reuse after it (6).
		expect(unheldRate(331, T15)).toBeCloseTo(3, 5);
		expect(unheldRate(268, T15)).toBeCloseTo(3, 5);
		expect(unheldRate(201, T15)).toBeCloseTo(6, 5);
		expect(unheldRate(268, T30)).toBeCloseTo(6, 5);
		// Over the floor: a 200 ms finder frame at 30 fps (12), a 41 ms one (25.7), a finder inside the frame (the camera's rate).
		expect(unheldRate(201, T30)).toBeCloseTo(12, 5);
		expect(unheldRate(41, T30)).toBeCloseTo(25.71, 1);
		expect(unheldRate(11, T30)).toBeCloseTo(30, 5);
		// The model is the code: it gives the rate the source really runs at, floor off, for each of these.
		for (const [finderMs, cameraFps] of [[200, 15], [267, 15], [330, 15], [267, 30], [200, 30], [40, 30], [120, 24]] as const) {
			const off = run({ cameraFps, finderMs, seconds: 30, floor: null });
			const real = off.analysed.filter((t) => t >= 5000).length / 25;
			expect(Math.abs(real - unheldRate(finderMs + 1, 1000 / cameraFps))).toBeLessThan(0.5);
		}
		// Fix landmarkEveryOther off: the finder on every frame.
		expect(unheldRate(41, T30, false)).toBeCloseTo(15, 5);
	});

	test("one slow finder run (a pause on the thread) starts no hold: the device's time is the median of its last five", () => {
		const finderMs = (i: number) => (i % 7 === 3 ? 900 : 10);
		const off = run({ cameraFps: 30, finderMs, seconds: 20, floor: null });
		const on = run({ cameraFps: 30, finderMs, seconds: 20, floor: ON });
		sameFinds(off, on);
		expect(on.src.rateFloorRecord()?.held_frames).toBe(0);
	});

	test("a device that speeds up stops holding once three of its last five finder frames are fast; one that slows starts", () => {
		// 267 ms for the first 12 finder runs (about 16 s with holds), then 10 ms.
		const on = run({ cameraFps: 15, finderMs: (i) => (i < 12 ? 267 : 10), seconds: 60, floor: ON });
		const fast = on.finds[14];
		// From the third fast run on, the finder is back on its own schedule: no gap between finds over 300 ms + a frame.
		const after = on.finds.filter((t) => t >= fast);
		for (let i = 1; i < after.length; i++) expect(after[i] - after[i - 1]).toBeLessThanOrEqual(300 + 1000 / 15 + 1);
		const slow = run({ cameraFps: 15, finderMs: (i) => (i < 40 ? 10 : 267), seconds: 60, floor: ON });
		expect(worstSecond(slow.analysed, slow.finds[40 + FINDER_COST_RUNS], 60_000)).toBeGreaterThanOrEqual(9);
		expect(slow.analysed.filter((t) => t < slow.finds[40]).length).toBe(slow.frames.filter((_, i) => i * (1000 / 15) < slow.finds[40]).length);
	});

	test("a hold runs to its limits: one finder run every FACE_HOLD_MAX_MS, so the analysed rate follows the camera", () => {
		const on = run({ cameraFps: 15, finderMs: 267, seconds: 30, floor: ON });
		const gaps = on.finds.slice(FINDER_COST_RUNS + 1).map((t, i) => t - on.finds[i + FINDER_COST_RUNS]);
		expect(Math.min(...gaps)).toBeGreaterThan(FACE_HOLD_MAX_MS - 1);
		// 15 delivered a second, 4 lost to each finder frame every 1.5 s: 12 or more analysed a second (0.8 of delivered).
		// Counted once the hold has started (after the first five finder frames).
		expect(on.analysed.filter((t) => t >= 3000).length / 27).toBeGreaterThanOrEqual(12);
	});
});

describe("analysisRateFloor: a find after held frames moves the regions only when the face moved", () => {
	test("a still face (finds 0.5% of its width apart) is read from the first find's points for the whole run", () => {
		// 0.001 of the frame is 0.5% of a face 0.2 wide; the finds wander around the first, never 2% from it.
		const face = (i: number) => moved(i === 0 ? 0 : i % 2 ? 0.001 : -0.001);
		const on = run({ cameraFps: 15, finderMs: 267, seconds: 20, floor: ON, face });
		const rec = on.src.rateFloorRecord();
		expect(rec?.held_frames).toBeGreaterThan(60);
		// After the hold starts every frame carries the same points object: the regions sample the same pixels.
		const pts = on.frames.filter((f) => f.landmarks).map((f) => f.landmarks);
		const fromHold = pts.slice(pts.findIndex((p, i) => i > 0 && p === pts[i - 1]));
		expect(new Set(fromHold).size).toBe(1);
		expect(rec?.kept_finds).toBeGreaterThan(4);
	});

	test("a face that drifted 3% of its width since the held find gets the new points (one step, not one per find)", () => {
		// Slow drift: 0.25% of the face's width per find; the regions step once the held points are 2% off, then hold again.
		const face = (i: number) => moved(0.0005 * i);
		const on = run({ cameraFps: 15, finderMs: 267, seconds: 90, floor: ON, face });
		const pts = on.frames.filter((f) => f.landmarks).map((f) => f.landmarks!);
		const steps = pts.filter((p, i) => i > 0 && p !== pts[i - 1]).length;
		const finds = on.finds.length;
		expect(steps).toBeGreaterThanOrEqual(2);
		expect(steps).toBeLessThan(finds / 3);
		expect(on.src.rateFloorRecord()?.kept_finds).toBeGreaterThan(steps);
		// The points in use are never further than the keep shift plus one find's drift from the face.
		expect(landmarkShift(pts[pts.length - 1] as Lm[], face(finds - 1) as Lm[])).toBeLessThanOrEqual(FACE_HOLD_KEEP_SHIFT + 0.003);
	});

	test("keepShift 0: every find's points are taken (the bench arm that measures what keeping buys)", () => {
		const face = (i: number) => moved(i % 2 ? 0.001 : -0.001);
		const on = run({ cameraFps: 15, finderMs: 267, seconds: 12, floor: { ...ON, keepShift: 0 }, face });
		expect(on.src.rateFloorRecord()?.kept_finds).toBe(0);
		expect(on.src.rateFloorRecord()?.held_frames).toBeGreaterThan(60);
	});

	test("landmarkShift: the mean distance between two finds' points over the face's width", () => {
		expect(landmarkShift(FACE, FACE)).toBe(0);
		expect(landmarkShift(FACE, moved(0.004))).toBeCloseTo(0.02, 6);
		expect(landmarkShift([], FACE)).toBe(Infinity);
	});
});

describe("analysisRateFloor: the record for the saved file", () => {
	test("null without the option; with it the floor, the frames held, the finder's runs and median time", () => {
		expect(run({ cameraFps: 15, finderMs: 267, seconds: 2, floor: null }).src.rateFloorRecord()).toBeNull();
		const rec = run({ cameraFps: 15, finderMs: 267, seconds: 10, floor: ON }).src.rateFloorRecord();
		// A finder frame is timed whole, draw to handed on; the unheld rate is the schedule's at that time (3 a second).
		expect(rec).toMatchObject({ fps: 9, keep_shift: 0.02, hold_ms: 1500, finder_ms_median: 267, unheld_fps: 3 });
		expect(rec?.camera_frame_ms).toBeCloseTo(66.7, 1);
		expect(rec?.held_frames).toBeGreaterThan(50);
		expect(rec?.finder_runs).toBeGreaterThan(5);
	});
});
