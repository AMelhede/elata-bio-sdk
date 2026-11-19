import { DemoRunner, FACE_GONE_ANSWERS } from "../demoRunner";
import type { Frame, FrameSource } from "../frameSource";
import { RppgProcessor } from "../rppgProcessor";
import { RppgSession } from "../rppgSession";

// S1c-SPEC F5 and F8 known answers (K16 to K19, K24): the face is "gone" only on finder answers, never on silence, and no
// reading holds a frame after the first no-face answer. Each is red on feat/universal-g3 1d229fa (no faceState there; the
// reading went on 1 s after the face left: u-leave40-60 set a new number 1.10 s after the leave).

class Src implements FrameSource {
	onFrame: ((f: Frame) => void) | null = null;
	async start() {}
	async stop() {}
}

const S = 1000;
const FPS = 15;
const BOX = { x: 5, y: 5, w: 10, h: 10 };
const ROIS = [
	{ x: 6, y: 3, w: 8, h: 5 },
	{ x: 3, y: 10, w: 6, h: 6 },
	{ x: 11, y: 10, w: 6, h: 6 },
];

/** A session on a real DemoRunner (mock engine pipeline) and a pulse check that always has a reading of 72, on a fake clock. */
function rig() {
	let clock = 0;
	const pipeline = {
		push_sample: jest.fn(),
		push_sample_rgb_meta: jest.fn(),
		free: jest.fn(),
		get_metrics: jest.fn(() => ({ bpm: 72, confidence: 0.5, signal_quality: 0.5, reason_codes: [] })),
	};
	const processor = new RppgProcessor({ newPipeline: () => pipeline } as never, FPS, 10);
	const src = new Src();
	const runner = new DemoRunner(src, processor, { sampleRate: FPS, requireFace: true, now: () => clock });
	const check = {
		getState: () => ({ verdict: "measured", bpm: 72, snrDb: null, streak: 3 }),
		readingWith: () => ({ bpm: 72, tier: 3, source: "check" }),
		resumePoint: () => null,
	};
	const session = new RppgSession(src, processor, runner, "wasm", "face_mesh", { pulseCheck: check as never });
	const data = new Uint8ClampedArray(20 * 20 * 4).fill(128);
	/** One frame at t (ms): `answer` true a found face (with its box), false a finder that found none, null no answer (the box kept or none). */
	const frame = (t: number, answer: boolean | null, box = answer === true) => {
		clock = t;
		const f: Frame = { data, width: 20, height: 20, timestampMs: t, faceAnswer: answer };
		if (box) {
			f.roi = BOX;
			f.rois = ROIS;
		}
		src.onFrame?.(f);
	};
	return { session, runner, frame, setClock: (t: number) => (clock = t), start: () => runner.start() };
}

const frames = (from: number, to: number) => Array.from({ length: Math.round(((to - from) * FPS) / S) }, (_, i) => from + (i * S) / FPS);

describe("F5: one face state from finder answers", () => {
	it("K16: frames stop for 3 s: the face is 'unknown', never 'gone'", async () => {
		const r = rig();
		await r.start();
		for (const t of frames(0, 10 * S)) r.frame(t, true);
		expect(r.session.getMetrics().faceState).toBe("in");
		const seen = new Set<string | undefined>();
		for (let t = 10 * S; t <= 13 * S; t += 100) {
			r.setClock(t);
			seen.add(r.session.getMetrics().faceState);
		}
		expect(seen.has("gone")).toBe(false);
		expect(r.session.getMetrics().faceState).toBe("unknown");
	});

	it("K17: a finder that answers a face every 1.5 s (no box between): never 'gone'", async () => {
		const r = rig();
		await r.start();
		const states: (string | undefined)[] = [];
		for (const t of frames(0, 30 * S)) {
			const answers = Math.round(t) % 1500 < 1000 / FPS;
			r.frame(t, answers ? true : null);
			states.push(r.session.getMetrics().faceState);
		}
		expect(states.every((s) => s === "in" || s === "unknown")).toBe(true);
		expect(states.includes("in")).toBe(true);
	});

	it("K18: two no-face answers 1.2 s apart (none between): 'gone', and 'in' again at the next found face", async () => {
		const r = rig();
		await r.start();
		for (const t of frames(0, 10 * S)) r.frame(t, true);
		r.frame(10 * S, false, false);
		for (const t of frames(10 * S + 1000 / FPS, 11.2 * S)) r.frame(t, null, false);
		expect(r.session.getMetrics().faceState).not.toBe("gone");
		r.frame(11.2 * S, false, false);
		expect(FACE_GONE_ANSWERS).toBe(2);
		expect(r.session.getMetrics().faceState).toBe("gone");
		expect(r.session.getMetrics().faceInView).toBe(false);
		r.frame(11.3 * S, true);
		expect(r.session.getMetrics().faceState).toBe("in");
	});

	it("K19: one no-face answer between two found faces: 'in'", async () => {
		const r = rig();
		await r.start();
		for (const t of frames(0, 10 * S)) r.frame(t, true);
		r.frame(10 * S, false, false);
		for (const t of frames(10 * S + 1000 / FPS, 12 * S)) r.frame(t, null, true);
		r.frame(12 * S, true);
		expect(r.session.getMetrics().faceState).toBe("in");
	});

	it("a source that does not say (no faceAnswer): the box stands for the answer, as before", async () => {
		const r = rig();
		await r.start();
		const src = (r.session.source as Src);
		for (const t of frames(0, 5 * S)) src.onFrame?.({ data: new Uint8ClampedArray(1600).fill(128), width: 20, height: 20, timestampMs: t, roi: BOX, rois: ROIS });
		expect(r.session.getMetrics().faceState).toBe("in");
		for (const t of frames(5 * S, 6.5 * S)) { r.setClock(t); src.onFrame?.({ data: new Uint8ClampedArray(1600).fill(128), width: 20, height: 20, timestampMs: t }); }
		expect(r.session.getMetrics().faceState).toBe("gone");
	});
});

describe("F8: no reading after the first no-face answer", () => {
	it("K24: no-face answers from 40.0 s at 15 frames a second: no reading after 40.0 s (red: 72 until 41 s)", async () => {
		const r = rig();
		await r.start();
		const after: (number | null)[] = [];
		let before: number | null = null;
		for (const t of frames(0, 45 * S)) {
			const face = t < 40 * S;
			r.frame(t, face, face);
			const m = r.session.getMetrics();
			if (face) before = m.reading?.bpm ?? null;
			else after.push(m.reading?.bpm ?? null);
		}
		expect(before).toBe(72);
		expect(after.length).toBeGreaterThan(0);
		expect(after.every((b) => b == null)).toBe(true);
	});
});
