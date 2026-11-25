// The WebGL-free face finder (boxFinder.ts) and the probe that chooses it (webglProbe.ts): with any WebGL context the
// landmarker path, with none and a 2d canvas the box finder; the box as four corners whose percentile box is the box.
import {
	BOX_EVERY_MS,
	BOX_MAX_AGE_MS,
	BoxFinder,
	DEFAULT_NOWEBGL_ASSET_BASE,
	bestBox,
	boxResult,
	noWebglAssetDir,
	ultraFaceInput,
	type FaceBox,
} from "../boxFinder";
import { faceFinderFor, probeWebgl } from "../webglProbe";

declare const require: (id: string) => any;
declare const __dirname: string;

/** A canvas maker whose contexts are the given kinds. */
const canvasWith = (...kinds: string[]) => () => ({ getContext: (k: string) => (kinds.includes(k) ? {} : null) });

describe("webglProbe", () => {
	it("any WebGL 2 or 1 context on any canvas the landmarker could use: the landmarker path", () => {
		const two = canvasWith("2d");
		expect(faceFinderFor(probeWebgl([canvasWith("webgl2")], two))).toBe("landmarks");
		expect(faceFinderFor(probeWebgl([canvasWith("webgl")], two))).toBe("landmarks");
		expect(faceFinderFor(probeWebgl([canvasWith(), canvasWith("webgl")], two))).toBe("landmarks");
	});

	it("no WebGL and a 2d canvas: the box finder", () => {
		const p = probeWebgl([canvasWith("2d"), canvasWith("2d")], canvasWith("2d"));
		expect(p).toEqual({ webgl: false, canvas2d: true });
		expect(faceFinderFor(p)).toBe("box");
	});

	it("no 2d canvas either (nothing can run the box finder): the landmarker path as before", () => {
		expect(faceFinderFor(probeWebgl([canvasWith()], canvasWith()))).toBe("landmarks");
		expect(faceFinderFor(probeWebgl([], null))).toBe("landmarks");
	});

	it("a canvas that throws counts as no context, never an exception", () => {
		const throws = () => {
			throw new Error("blocked");
		};
		expect(probeWebgl([throws], throws)).toEqual({ webgl: false, canvas2d: false });
	});
});

describe("boxFinder", () => {
	// The session's percentile box (roiProfile.ts percentileBounds: x at 5th/95th, y at 3rd/97th of the sorted points).
	const pick = (v: number[], p: number) => v[Math.min(v.length - 1, Math.max(0, Math.floor((v.length - 1) * p)))];
	function percentileBox(pts: { x: number; y: number }[]) {
		const xs = pts.map((p) => p.x).sort((a, b) => a - b);
		const ys = pts.map((p) => p.y).sort((a, b) => a - b);
		return { x0: pick(xs, 0.05), x1: pick(xs, 0.95), y0: pick(ys, 0.03), y1: pick(ys, 0.97) };
	}

	it("a box becomes four corners whose percentile box is the box itself; no box is no face", () => {
		const b: FaceBox = { x0: 0.31, y0: 0.22, x1: 0.67, y1: 0.71, score: 0.98 };
		const r = boxResult(b);
		expect(r.faceLandmarks.length).toBe(1);
		expect(percentileBox(r.faceLandmarks[0])).toEqual({ x0: 0.31, x1: 0.67, y0: 0.22, y1: 0.71 });
		expect(boxResult(null)).toEqual({ faceLandmarks: [] });
	});

	it("bestBox keeps the top face score at or over 0.7, clamps to the frame, and finds nothing below it", () => {
		const scores = [0.9, 0.1, 0.2, 0.8, 0.05, 0.95];
		const boxes = [0, 0, 0.1, 0.1, 0.2, 0.2, 0.5, 0.6, -0.1, 0.3, 0.6, 1.2];
		expect(bestBox(scores, boxes)).toEqual({ x0: 0, y0: 0.3, x1: 0.6, y1: 1, score: 0.95 });
		expect(bestBox([0.4, 0.6, 0.5, 0.5], [0, 0, 1, 1, 0, 0, 1, 1])).toBeNull();
	});

	it("ultraFaceInput is planar RGB scaled (v - 127) / 128", () => {
		const x = ultraFaceInput(new Uint8ClampedArray([255, 127, 0, 9, 127, 255, 255, 9]), 2, 1);
		expect(Array.from(x)).toEqual([1, 0, 0, 1, -127 / 128, 1]);
	});

	it("the files load from the page's own origin by default, or the folder given", () => {
		expect(DEFAULT_NOWEBGL_ASSET_BASE).toBe("/elata-rppg/nowebgl");
		expect(noWebglAssetDir(undefined, "https://app.example/x/page.html")).toBe("https://app.example/elata-rppg/nowebgl/");
		expect(noWebglAssetDir("assets/nw/", "https://app.example/x/page.html")).toBe("https://app.example/x/assets/nw/");
		const fs = require("fs");
		const path = require("path");
		const src = fs.readFileSync(path.join(__dirname, "..", "boxFinder.ts"), "utf8");
		expect(src).not.toMatch(/https?:\/\//);
	});

	it("at most one run per BOX_EVERY_MS, a box only while the newest result has one and is fresh", async () => {
		let t = 0;
		let next: FaceBox | null = { x0: 0.3, y0: 0.2, x1: 0.7, y1: 0.8, score: 0.9 };
		let runs = 0;
		const f = new BoxFinder(
			async () => {
				runs += 1;
				return next;
			},
			() => new Uint8ClampedArray(4),
			() => t,
		);
		const flush = () => new Promise((r) => setTimeout(r, 0));
		expect(f.detectForVideo({}).faceLandmarks).toEqual([]);
		await flush();
		expect(f.detectForVideo({}).faceLandmarks.length).toBe(1);
		t = BOX_EVERY_MS - 1;
		f.detectForVideo({});
		await flush();
		expect(runs).toBe(1);
		next = null;
		t = BOX_EVERY_MS;
		f.detectForVideo({});
		await flush();
		expect(runs).toBe(2);
		expect(f.detectForVideo({}).faceLandmarks).toEqual([]);
		next = { x0: 0.3, y0: 0.2, x1: 0.7, y1: 0.8, score: 0.9 };
		t = 2 * BOX_EVERY_MS;
		f.detectForVideo({});
		await flush();
		expect(f.detectForVideo({}).faceLandmarks.length).toBe(1);
		// The model stalls: the last box ages out after BOX_MAX_AGE_MS.
		const stall = new BoxFinder(() => new Promise(() => {}), () => new Uint8ClampedArray(4), () => t);
		(stall as unknown as { last: unknown }).last = { box: next, atMs: t };
		t += BOX_MAX_AGE_MS + 1;
		expect(stall.detectForVideo({}).faceLandmarks).toEqual([]);
		f.close();
		t += 1000;
		f.detectForVideo({});
		await flush();
		expect(runs).toBe(3);
	});
});
