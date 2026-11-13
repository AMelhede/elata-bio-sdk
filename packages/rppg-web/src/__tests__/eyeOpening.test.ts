import { DemoRunner } from "../demoRunner";
import { EYE_MESH, eyeOpening } from "../eyeOpening";
import type { Frame, FrameSource } from "../frameSource";

// Record-only eye opening by the face mesh (SPEC-LIVE-1 T4): lid distance over eye width in the head's own frame, so a head
// tilted back (6c03d8b8: pitch -30 degrees, blink score median 0.43) reads the same opening as one sitting upright.

type P = [number, number, number];
/** A face in its own frame (pixels, x to the person's left, y up, z towards the camera), eyes `open` (lid over width). */
function face(open: [number, number]): Map<number, P> {
	const m = new Map<number, P>();
	const eye = (e: typeof EYE_MESH.left, cx: number, o: number, side: 1 | -1) => {
		m.set(e.outer, [cx + side * 15, 0, -2]);
		m.set(e.inner, [cx - side * 15, 0, 0]);
		m.set(e.upper, [cx, (o * 30) / 2, 1]);
		m.set(e.lower, [cx, (-o * 30) / 2, 1]);
	};
	eye(EYE_MESH.left, 32, open[0], 1);
	eye(EYE_MESH.right, -32, open[1], -1);
	m.set(EYE_MESH.axisUp[0], [0, -110, 3]); // chin
	m.set(EYE_MESH.axisUp[1], [0, 70, 3]); // forehead top
	return m;
}
/** The face turned (pitch about x, yaw about y, roll about z, degrees), placed in a w x h picture, as normalised landmarks. */
function seen(m: Map<number, P>, pitch: number, yaw: number, roll: number, w = 640, h = 480) {
	const r = (d: number) => (d * Math.PI) / 180;
	const rot = ([x, y, z]: P): P => {
		let a = r(pitch), b = r(yaw), c = r(roll);
		[y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
		[x, z] = [x * Math.cos(b) + z * Math.sin(b), -x * Math.sin(b) + z * Math.cos(b)];
		[x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)];
		return [x, y, z];
	};
	const pts = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
	for (const [i, p] of m) {
		const [x, y, z] = rot(p);
		// picture: x to the right is the person's left mirrored away; y down; MediaPipe's z on x's scale
		pts[i] = { x: (w / 2 - x) / w, y: (h / 2 - y) / h, z: -z / w };
	}
	return pts;
}

describe("eyeOpening", () => {
	it("is the lid distance over the eye's width, each eye", () => {
		const o = eyeOpening(seen(face([0.3, 0.25]), 0, 0, 0), 640, 480)!;
		expect(o[0]).toBeCloseTo(0.3, 6);
		expect(o[1]).toBeCloseTo(0.25, 6);
	});
	it("does not change with the head tilted back, turned or rolled, where the picture's own ratio does", () => {
		for (const [p, y, r] of [[-30, 0, 0], [25, 0, 0], [0, 35, 0], [-30, 20, 10]] as const) {
			const pts = seen(face([0.3, 0.1]), p, y, r);
			const o = eyeOpening(pts, 640, 480)!;
			expect(o[0]).toBeCloseTo(0.3, 6);
			expect(o[1]).toBeCloseTo(0.1, 6);
		}
		// The picture alone (no depth) reads a head tilted back 30 degrees as more shut.
		const flat = seen(face([0.3, 0.3]), -30, 0, 0).map((q) => ({ x: q.x, y: q.y }));
		expect(eyeOpening(flat, 640, 480)![0]).toBeLessThan(0.28);
	});
	it("is null without a full mesh or a size", () => {
		expect(eyeOpening(null, 640, 480)).toBeNull();
		expect(eyeOpening(seen(face([0.3, 0.3]), 0, 0, 0).slice(0, 300), 640, 480)).toBeNull();
		expect(eyeOpening(seen(face([0.3, 0.3]), 0, 0, 0), 0, 480)).toBeNull();
	});
});

class Source implements FrameSource {
	onFrame: ((frame: Frame) => void) | null = null;
	async start(): Promise<void> {}
	async stop(): Promise<void> {}
}

test("the runner keeps it beside the latest blendshapes, read from the same frame's mesh", async () => {
	const src = new Source();
	const proc = { pushFusedSample: jest.fn(), pushSampleRgbMeta: jest.fn(), getMetrics: () => ({ bpm: null }), getBackendFailure: () => null, reset: jest.fn(), resetSignal: jest.fn() };
	const runner = new DemoRunner(src, proc as never, {});
	await runner.start();
	const data = new Uint8ClampedArray(640 * 480 * 4).fill(128);
	src.onFrame?.({ data, width: 640, height: 480, timestampMs: 1000, landmarks: seen(face([0.28, 0.27]), -30, 0, 0), blendshapes: [{ categoryName: "eyeBlinkLeft", score: 0.4 }] });
	const last = runner.getLastBlendshapes()!;
	expect(last.eyeOpen![0]).toBeCloseTo(0.28, 6);
	expect(last.eyeOpen![1]).toBeCloseTo(0.27, 6);
});
