import { DemoRunner, FACE_GONE_ANSWERS, FACE_GONE_RESET_MS } from "../demoRunner";
import { FinderLadder, LADDER_GONE_ANSWERS, LADDER_GONE_SPAN_MS, LADDER_SECOND_OPINION, type LadderFinder } from "../finderLadder";
import type { Frame, FrameSource } from "../frameSource";
import type { FaceLandmarkerPoint } from "../mediapipeLoader";
import { type FaceState, PulseDisplay, UNTESTED_LEVEL_CUTS } from "../pulseDisplay";
import { RppgProcessor } from "../rppgProcessor";

// S1d-SPEC F11, K29 to K32: a "no face" from a finder that never found a face is unknown until a second finder agrees; a verified
// "gone" sets the display's deadline clock back to the first unverified none. Fake clocks; pictures are tokens.
const S = 1000;
const FPS = 15;
const FACE: FaceLandmarkerPoint[] = Array.from({ length: 40 }, (_, i) => ({ x: 0.3 + (i % 8) * 0.05, y: 0.25 + Math.floor(i / 8) * 0.1 }));
type Pic = { pic: "face" | "wall" };
const pic = (p: Pic["pic"]) => ({ pic: p }) as unknown as HTMLCanvasElement;
const copier = (image: HTMLVideoElement | HTMLCanvasElement) => ({ pic: (image as unknown as Pic).pic, copy: true }) as unknown as HTMLCanvasElement;
const flush = () => new Promise((r) => setTimeout(r, 0));
/** A synchronous finder that sees a face on a "face" picture; blind (none on everything) with `blind`. */
const seer = (blind = false): LadderFinder => ({ detectForVideo: (image) => ({ faceLandmarks: !blind && (image as unknown as Pic).pic === "face" ? [FACE] : [] }) });

/** A lazy rung B that is ready `readyAfterMs` after it is asked to load (fake clock), or whose load fails. */
function lazyB(now: () => number, finder: LadderFinder | "fails", readyAfterMs = 3 * S) {
	const st = { askedAt: null as number | null, resolve: null as ((f: LadderFinder) => void) | null, reject: null as ((e: Error) => void) | null };
	return {
		st,
		tick() {
			if (st.askedAt == null) return;
			if (finder === "fails") st.reject?.(new Error("blocked"));
			else if (now() - st.askedAt >= readyAfterMs) st.resolve?.(finder);
		},
		rung: { name: "B", lazy: true, load: () => new Promise<LadderFinder | null>((res, rej) => { st.askedAt = now(); st.resolve = res; st.reject = rej; }) },
	};
}

/** Frames at 15 a second through the ladder into a display, as a page does: face true/false from a known answer, else "unknown". */
async function run(picture: Pic["pic"], b: "face" | "wall" | "fails" | null, toMs: number, bestFrom = 8 * S) {
	let t = 0;
	const B = b ? lazyB(() => t, b === "fails" ? "fails" : seer(), 3 * S) : null;
	const ladder = new FinderLadder([{ name: "A", load: () => seer(true) }, ...(B ? [B.rung] : [])], { now: () => t, copyFrame: copier });
	const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
	const rows: { t: number; face: FaceState; known: boolean; kind: string; bpm?: number; faceMs: number; due: number | null; gone: number | null }[] = [];
	for (let k = 0; k * S / FPS <= toMs; k++) {
		t = (k * S) / FPS;
		B?.tick();
		await flush();
		const res = ladder.detectForVideo(pic(picture), t);
		const face: FaceState = ladder.faceKnown() ? (res.faceLandmarks[0]?.length ? true : false) : "unknown";
		// Optional calls, so the same test runs (and fails on behaviour) on a build before F11.
		const gone = (ladder as { faceGoneFromMs?: () => number | null }).faceGoneFromMs?.() ?? null;
		// As the page does: the session's read pushes, then hands the verified "gone" to the display, then the tick's view.
		d.push(t, null, null, t >= bestFrom ? 72 : null);
		if (gone != null) (d as { noteFaceGoneFrom?: (ms: number) => void }).noteFaceGoneFrom?.(gone);
		const v = d.view(t, face, "alive") as { kind: string; bpm?: number };
		rows.push({ t, face, known: ladder.faceKnown(), kind: v.kind, bpm: v.bpm, faceMs: d.faceTimeMs(), due: d.dueInMs(), gone });
	}
	return { rows, ladder };
}
const firstNumber = (rows: { t: number; kind: string; bpm?: number }[]) => rows.find((r) => r.kind !== "measuring" && Number.isFinite(r.bpm))?.t ?? null;

describe("F11: an unverified 'no face' is unknown, never gone", () => {
	it("constants: the second finder's 'gone' rule is the runner's", () => {
		expect(LADDER_GONE_ANSWERS).toBe(FACE_GONE_ANSWERS);
		expect(LADDER_GONE_SPAN_MS).toBe(FACE_GONE_RESET_MS);
		expect(LADDER_SECOND_OPINION).toBe(5 * S);
	});
	it("K29: A none from frame 0 over a face, B (ready 3 s after asked) finds it: never 'gone', the clock counts from frame 0, the first number by 30.0 s", async () => {
		const { rows, ladder } = await run("face", "face", 40 * S);
		expect(rows.filter((r) => r.face === false).length).toBe(0);
		expect(rows.find((r) => r.t >= 4 * S)!.face).toBe("unknown");
		const first = firstNumber(rows)!;
		expect(first).not.toBeNull();
		expect(first).toBeLessThanOrEqual(30 * S);
		expect(ladder.rung()).toBe("B");
		expect(ladder.selfCheck().rungs[0].dropped).toBe("second opinion found a face");
	});
	it("K30: A none, B none (a wall): 'unknown' until B's 2nd none 1 s apart, then 'gone'; the clock goes back to the first unverified none", async () => {
		const { rows, ladder } = await run("wall", "wall", 20 * S);
		const firstGone = rows.find((r) => r.face === false)!;
		expect(firstGone).toBeDefined();
		// B asked at 5 s, ready at 8 s, two nones 1 s apart: verified at 9 s; every view before it "unknown".
		expect(firstGone.t).toBeGreaterThanOrEqual(LADDER_SECOND_OPINION + 3 * S + LADDER_GONE_SPAN_MS);
		expect(firstGone.t).toBeLessThanOrEqual(LADDER_SECOND_OPINION + 3 * S + LADDER_GONE_SPAN_MS + 200);
		expect(rows.filter((r) => r.t < firstGone.t).every((r) => r.face === "unknown")).toBe(true);
		expect(firstGone.gone).toBe(0);
		expect(ladder.faceGoneFromMs()).toBe(0);
		// The deadline clock at the gone view equals its value at the first unverified none (frame 0); the due time within one step's margin.
		expect(firstGone.faceMs).toBe(rows[0].faceMs);
		expect(Math.abs((firstGone.due ?? 0) - (rows[0].due ?? 0))).toBeLessThanOrEqual(150);
		expect(rows.every((r) => r.kind === "measuring")).toBe(true);
		expect(rows.slice(-1)[0].face).toBe(false);
	});
	it("K31: B's load fails: 'gone' from the failure on, the clock set back the same way", async () => {
		const { rows, ladder } = await run("wall", "fails", 12 * S);
		const firstGone = rows.find((r) => r.face === false)!;
		expect(firstGone.t).toBeGreaterThanOrEqual(LADDER_SECOND_OPINION);
		expect(firstGone.t).toBeLessThanOrEqual(LADDER_SECOND_OPINION + 200);
		expect(rows.filter((r) => r.t < firstGone.t).every((r) => r.face === "unknown")).toBe(true);
		expect(firstGone.faceMs).toBe(rows[0].faceMs);
		expect(ladder.selfCheck().rungs[1].status).toBe("dropped");
	});
	it("K32: a single-rung ladder answering none from frame 0: the none stands at once (known, no face), nothing to set back", async () => {
		const { rows, ladder } = await run("wall", null, 5 * S);
		expect(rows.every((r) => r.known && r.face === false)).toBe(true);
		expect((ladder as { faceGoneFromMs?: () => number | null }).faceGoneFromMs?.() ?? null).toBeNull();
	});
});

describe("F11: the runner counts a verified 'gone' from its first unverified none", () => {
	it("one no-face frame carrying faceGoneFromMs 8 s back: 'gone' at once, not 1 s later", () => {
		let clock = 0;
		const pipeline = { push_sample: jest.fn(), push_sample_rgb_meta: jest.fn(), free: jest.fn(), get_metrics: jest.fn(() => ({ bpm: 72, confidence: 0.5, signal_quality: 0.5, reason_codes: [] })) };
		const processor = new RppgProcessor({ newPipeline: () => pipeline } as never, FPS, 10);
		const src: FrameSource = { onFrame: null, start: async () => {}, stop: async () => {} } as FrameSource;
		const runner = new DemoRunner(src, processor, { sampleRate: FPS, requireFace: true, now: () => clock });
		const data = new Uint8ClampedArray(20 * 20 * 4).fill(128);
		void runner.start();
		for (let t = 0; t < 9 * S; t += S / FPS) { clock = t; src.onFrame?.({ data, width: 20, height: 20, timestampMs: t, faceAnswer: null, roi: { x: 5, y: 5, w: 10, h: 10 } } as Frame); }
		expect(runner.faceState()).not.toBe("gone");
		clock = 9 * S;
		src.onFrame?.({ data, width: 20, height: 20, timestampMs: 9 * S, faceAnswer: false, faceGoneFromMs: 1 * S } as Frame);
		expect(runner.faceState()).toBe("gone");
	});
});
