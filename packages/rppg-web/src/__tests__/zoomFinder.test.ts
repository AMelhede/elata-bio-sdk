import { ZOOM_AFTER_MS, ZoomFinder, type ZoomWindow, zoomWindows } from "../zoomFinder";
import type { FaceLandmarkerResult } from "../mediapipeLoader";

// A 640x480 frame with one face of `facePx` pixels wide centred at (fx, fy) in frame pixels. The fake finder sees a face only
// when it is at least `minPx` wide at its 128 px input (BlazeFace short-range: about 15 px found, 8 px never; measured 2026-12-09).
const W = 640, H = 480;
type Img = { width: number; height: number; win?: ZoomWindow };
const whole: Img = { width: W, height: H };
const crop = (_img: unknown, win: ZoomWindow) => ({ width: win.w, height: win.h, win }) as unknown as HTMLCanvasElement;

function scene(face: { fx: number; fy: number; px: number } | null, minPx = 15) {
	const calls: Img[] = [];
	const finder = {
		detectForVideo: (image: unknown, _t?: number): FaceLandmarkerResult => {
			const img = image as Img; calls.push(img);
			if (!face) return { faceLandmarks: [] };
			const win = img.win ?? { x: 0, y: 0, w: W, h: H };
			const atInput = face.px * (128 / Math.max(win.w, win.h));
			const half = face.px / 2;
			const inside = face.fx - half >= win.x && face.fx + half <= win.x + win.w && face.fy - half >= win.y && face.fy + half <= win.y + win.h;
			if (atInput < minPx || !inside) return { faceLandmarks: [] };
			const nx = (x: number) => (x - win.x) / win.w, ny = (y: number) => (y - win.y) / win.h;
			return { faceLandmarks: [[
				{ x: nx(face.fx - half), y: ny(face.fy - half), z: 0.01 },
				{ x: nx(face.fx + half), y: ny(face.fy + half), z: 0.02 },
			]] };
		},
	};
	return { finder, calls };
}

function run(z: ZoomFinder, ms: number, every = 50) {
	const out: (FaceLandmarkerResult["faceLandmarks"][0] | null)[] = [];
	for (let t = 0; t <= ms; t += every) out.push(z.detectForVideo(whole as unknown as HTMLCanvasElement, t).faceLandmarks[0] ?? null);
	return out;
}

describe("zoomFinder", () => {
	it("tiles the frame: the centre window first, then the four quadrants, each half the frame", () => {
		const w = zoomWindows(W, H);
		expect(w[0]).toEqual({ x: 160, y: 120, w: 320, h: 240 });
		expect(w.slice(1)).toEqual([
			{ x: 0, y: 0, w: 320, h: 240 }, { x: 320, y: 0, w: 320, h: 240 }, { x: 0, y: 240, w: 320, h: 240 }, { x: 320, y: 240, w: 320, h: 240 },
		]);
	});

	it("a face the whole frame finds: every call whole, landmarks unchanged", () => {
		const s = scene({ fx: 320, fy: 240, px: 150 });
		const z = new ZoomFinder(s.finder, crop);
		const got = run(z, 5000);
		expect(got.every((l) => l != null)).toBe(true);
		expect(s.calls.every((c) => c.win == null)).toBe(true);
		expect(got[0]![0].x).toBeCloseTo((320 - 75) / 640, 6);
	});

	it("a 40 px face in 640 (8 px at the finder's input): never found whole, found in the centre window after ZOOM_AFTER_MS", () => {
		const s = scene({ fx: 320, fy: 240, px: 40 });
		const z = new ZoomFinder(s.finder, crop);
		const got = run(z, 6000);
		const first = got.findIndex((l) => l != null) * 50;
		expect(first).toBeGreaterThanOrEqual(ZOOM_AFTER_MS);
		expect(first).toBeLessThanOrEqual(ZOOM_AFTER_MS + 100);
		// Mapped back to the whole frame.
		const l = got[got.length - 1]!;
		expect(l[0].x).toBeCloseTo(300 / 640, 6);
		expect(l[1].y).toBeCloseTo(260 / 480, 6);
		expect(l[0].z).toBeCloseTo(0.01 * 320 / 640, 6);
		// One finder call per frame throughout, and every frame after the first find has the face.
		expect(s.calls.length).toBe(got.length);
		expect(got.slice(first / 50).every((l) => l != null)).toBe(true);
	});

	it("the same face off-centre is found in its quadrant and the window follows it onto the face", () => {
		const s = scene({ fx: 520, fy: 380, px: 40 });
		const z = new ZoomFinder(s.finder, crop);
		const got = run(z, 6000);
		expect(got[got.length - 1]).not.toBeNull();
		expect(got[got.length - 1]![0].x).toBeCloseTo(500 / 640, 6);
		expect(z.window).not.toBeNull();
		const w = z.window!;
		expect(Math.abs(w.x + w.w / 2 - 520)).toBeLessThanOrEqual(0.2 * w.w);
	});

	it("no face in view: never a face, one call per frame", () => {
		const s = scene(null);
		const z = new ZoomFinder(s.finder, crop);
		const got = run(z, 10000);
		expect(got.every((l) => l == null)).toBe(true);
		expect(s.calls.length).toBe(got.length);
		// Whole frame on every other call once the windows start: the whole frame still sees a face walk in at once.
		const late = s.calls.slice(ZOOM_AFTER_MS / 50 + 1);
		expect(late.filter((c) => c.win == null).length).toBeGreaterThanOrEqual(Math.floor(late.length / 2));
	});

	it("a face too small even for a window (20 px: 8 px at the window's input) stays unfound", () => {
		const s = scene({ fx: 320, fy: 240, px: 20 });
		expect(run(new ZoomFinder(s.finder, crop), 6000).every((l) => l == null)).toBe(true);
	});

	it("a window's face wider than ZOOM_OUT_FACE, or cut by the window's edge, is not taken from the window", () => {
		// 140 px face: 0.44 of a 320 window, and big enough whole only every so often (finder misses it whole: minPx 30).
		const big = scene({ fx: 320, fy: 240, px: 140 }, 30);
		const zb = new ZoomFinder({ detectForVideo: (i: unknown, t: number) => ((i as Img).win ? big.finder.detectForVideo(i, t) : { faceLandmarks: [] }) }, crop);
		expect(run(zb, 6000).every((l) => l == null)).toBe(true);
		// 40 px face straddling the centre window's left edge (x 160): no window holds it whole.
		const ze = new ZoomFinder({ detectForVideo: (i: unknown, t: number) => {
			const img = i as Img; if (!img.win || img.win.x !== 160) return { faceLandmarks: [] };
			// The finder places a cut face at the window's edge.
			return { faceLandmarks: [[{ x: 0.0, y: 0.45 }, { x: 0.06, y: 0.55 }]] };
		} }, crop);
		expect(run(ze, 6000).every((l) => l == null)).toBe(true);
	});

	it("off: every call goes to the finder whole, as before", () => {
		const s = scene({ fx: 320, fy: 240, px: 40 });
		const z = new ZoomFinder(s.finder, crop, false);
		expect(run(z, 6000).every((l) => l == null)).toBe(true);
		expect(s.calls.every((c) => c.win == null)).toBe(true);
	});

	// Review of 2026-12-10 (B1): the 2 s clock ran from the last whole-frame face, so a finder called 2 s or more apart (a slow
	// device, landmark reuse) sent every other call to a window, which gave "no face" for a normal face. The clock now starts
	// at the first whole-frame miss: a face found whole takes the old path at any cadence, with no window call.
	it.each([133, 1000, 1900, 2000, 2500, 5000].flatMap((every) => [200, 300].map((px) => [every, px])))(
		"a %i ms call cadence with a %i px face: the face on every call, never a window",
		(every, px) => {
			const s = scene({ fx: 320, fy: 240, px });
			const z = new ZoomFinder(s.finder, crop);
			const got = run(z, every * 12, every);
			expect(got.length).toBe(13);
			expect(got.every((l) => l != null)).toBe(true);
			expect(s.calls.every((c) => c.win == null)).toBe(true);
			expect(z.zoomedCalls).toBe(0);
		},
	);

	it.each([50, 133, 1000])("a 40 px face at a %i ms cadence: the zoom engages after 2 s of whole-frame misses", (every) => {
		const s = scene({ fx: 320, fy: 240, px: 40 });
		const z = new ZoomFinder(s.finder, crop);
		const got = run(z, 8000, every);
		const first = got.findIndex((l) => l != null) * every;
		expect(first).toBeGreaterThanOrEqual(ZOOM_AFTER_MS);
		expect(first).toBeLessThanOrEqual(ZOOM_AFTER_MS + 3 * every);
		expect(z.zoomedCalls).toBeGreaterThan(0);
	});

	it("a face found whole after misses stops the clock: the next misses wait 2 s again", () => {
		let hide = true;
		const s = scene({ fx: 320, fy: 240, px: 200 });
		const z = new ZoomFinder({ detectForVideo: (i: unknown, t: number) => (hide ? { faceLandmarks: [] } : s.finder.detectForVideo(i, t)) }, crop);
		run(z, 1500);
		hide = false;
		z.detectForVideo(whole as unknown as HTMLCanvasElement, 1550);
		hide = true;
		const before = s.calls.length;
		for (let t = 1600; t < 1600 + ZOOM_AFTER_MS; t += 50) z.detectForVideo(whole as unknown as HTMLCanvasElement, t);
		expect(s.calls.slice(before).every((c) => c.win == null)).toBe(true);
	});

	it("a new frame size drops a kept window", () => {
		const s = scene({ fx: 320, fy: 240, px: 40 });
		const z = new ZoomFinder(s.finder, crop);
		run(z, 3000);
		expect(z.window).toEqual({ x: 160, y: 120, w: 320, h: 240 });
		z.detectForVideo({ width: 1280, height: 720 } as unknown as HTMLCanvasElement, 3050);
		const last = s.calls[s.calls.length - 1];
		expect(last.win == null || last.win.w === 640).toBe(true);
		expect(z.window == null || z.window.w === 640).toBe(true);
	});

	it("a face lost in its window is looked for in that window again first", () => {
		let hide = false;
		const s = scene({ fx: 320, fy: 240, px: 40 });
		const z = new ZoomFinder({ detectForVideo: (i: unknown, t: number) => (hide ? { faceLandmarks: [] } : s.finder.detectForVideo(i, t)) }, crop);
		run(z, 3000);
		expect(z.window).not.toBeNull();
		hide = true;
		z.detectForVideo(whole as unknown as HTMLCanvasElement, 3050);
		expect(z.window).toBeNull();
		hide = false;
		const a = z.detectForVideo(whole as unknown as HTMLCanvasElement, 3100);
		const b = z.detectForVideo(whole as unknown as HTMLCanvasElement, 3150);
		expect([a, b].some((r) => r.faceLandmarks.length === 1)).toBe(true);
	});
});
