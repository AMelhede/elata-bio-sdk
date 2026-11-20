import { FinderLadder, asyncLadderFinder, type AsyncFinderLike, type LadderFinder } from "../finderLadder";
import { MediaPipeFaceFrameSource } from "../mediaPipeFaceFrameSource";
import type { Frame } from "../frameSource";
import { BLINK_BASE_MS, BLINK_MAX_MS, BlinkDetector, PulseCheck, eyeBlink } from "../pulseCheck";
import * as PC from "../pulseCheck";

// SPEC-S8 (2026-11-20, evidence repo lane/lean/universal/SPEC-S8.md). F29: the off-thread finder rung hands on the worker's
// blink scores (blendshapes) on the one frame that takes a new answer. F30: the blink gate is in force only while its own
// detector is measured to be receiving scores (BlinkDetector.observable), so a finder that cannot deliver scores never holds
// "Measuring" to the 30 s force. Known answers K131 to K133 and K138 here; K134 to K137 replay stored files (s8k.mjs).

const FACE = Array.from({ length: 40 }, (_, i) => ({ x: 0.3 + (i % 8) * 0.05, y: 0.25 + Math.floor(i / 8) * 0.1 }));
const B = [
	{ categoryName: "eyeBlinkLeft", score: 0.2 },
	{ categoryName: "eyeBlinkRight", score: 0.4 },
];
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A worker answering each picture D ms after it was sent, with the face (and B) or none. */
function worker(now: () => number, D: number, face: () => boolean) {
	const inflight: { readyMs: number; atMs: number; face: boolean }[] = [];
	const w: AsyncFinderLike = {
		get busy() {
			return inflight.length > 0;
		},
		request: (_img, atMs) => {
			inflight.push({ readyMs: now() + D, atMs, face: face() });
		},
		take: () => {
			const done = inflight.filter((x) => x.readyMs <= now());
			inflight.splice(0, done.length);
			return done.map((x) => ({ atMs: x.atMs, landmarks: x.face ? FACE : null, blendshapes: x.face ? B : undefined }));
		},
		close: () => {},
		error: null,
	};
	return w;
}

describe("S8 K131: the off-thread rung carries the worker's blendshapes once per new answer (F29)", () => {
	it("B on the first frame after a new answer with landmarks; none on a kept answer, none from a copy check, none with no landmarks", async () => {
		let t = 0;
		let face = true;
		const w = worker(() => t, 150, () => face);
		const finder = asyncLadderFinder(w, { now: () => t, bitmap: (i) => Promise.resolve(i as HTMLCanvasElement) });
		const ladder = new FinderLadder([{ name: "A", load: () => finder }], { now: () => t, copyFrame: () => ({}) as HTMLCanvasElement });
		const seen: { t: number; lm: boolean; bs: boolean; at: number | null }[] = [];
		for (t = 0; t <= 6000; t += 50) {
			if (t === 4000) face = false;
			const res = ladder.detectForVideo({} as HTMLCanvasElement, t);
			seen.push({ t, lm: (res.faceLandmarks?.[0]?.length ?? 0) > 0, bs: !!res.faceBlendshapes?.[0]?.categories?.length, at: ladder.answerAtMs() });
			await flush();
		}
		const withB = seen.filter((s) => s.bs);
		expect(withB.length).toBeGreaterThan(5);
		// every frame with B has landmarks and a new answer time (never twice for one answer)
		expect(withB.every((s) => s.lm)).toBe(true);
		const ats = withB.map((s) => s.at);
		expect(new Set(ats).size).toBe(ats.length);
		// a kept answer (landmarks repeated on the next frame, same answer) carries none
		const kept = seen.filter((s, i) => i > 0 && s.lm && s.at === seen[i - 1].at);
		expect(kept.length).toBeGreaterThan(0);
		expect(kept.some((s) => s.bs)).toBe(false);
		// none once the landmarks are null (the face left), and none from the copy check
		expect(seen.filter((s) => s.t >= 4300).some((s) => s.bs)).toBe(false);
	});
	it("the blendshapes' scores are the worker's: eyeBlink 0.3", async () => {
		let t = 0;
		const w = worker(() => t, 100, () => true);
		const finder = asyncLadderFinder(w, { now: () => t, bitmap: (i) => Promise.resolve(i as HTMLCanvasElement) });
		const ladder = new FinderLadder([{ name: "A", load: () => finder }], { now: () => t });
		let got: number | null = null;
		for (t = 0; t <= 2000 && got == null; t += 50) {
			const res = ladder.detectForVideo({} as HTMLCanvasElement, t);
			const c = res.faceBlendshapes?.[0]?.categories;
			if (c?.length) got = eyeBlink(c);
			await flush();
		}
		expect(got).toBeCloseTo(0.3, 6);
	});
});

// ---- K132: the frame source, off-thread rung against the page-thread rung ----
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
class FakeCanvas {
	private ctx: FakeCtx;
	constructor(public width: number, public height: number) {
		this.ctx = new FakeCtx(width, height);
	}
	getContext() {
		return this.ctx as unknown as CanvasRenderingContext2D;
	}
}

describe("S8 K132: off-thread frames carry the blink score the page-thread path carries (F29)", () => {
	const origCreate = document.createElement.bind(document);
	const origBitmap = (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
	beforeEach(() => {
		document.createElement = ((tag: string) => (tag === "canvas" ? (new FakeCanvas(200, 100) as unknown as HTMLCanvasElement) : origCreate(tag))) as typeof document.createElement;
		(globalThis as { createImageBitmap?: unknown }).createImageBitmap = jest.fn(async () => ({ close() {} }));
	});
	afterEach(() => {
		document.createElement = origCreate;
		(globalThis as { createImageBitmap?: unknown }).createImageBitmap = origBitmap;
	});

	async function run(ladderOf: (now: () => number) => FinderLadder) {
		let t = 1000;
		const video = { videoWidth: 200, videoHeight: 100 } as unknown as HTMLVideoElement;
		const ladder = ladderOf(() => t);
		const src = new MediaPipeFaceFrameSource(video, ladder as never, 30);
		const frames: Frame[] = [];
		src.onFrame = (fr) => frames.push(fr);
		(src as unknown as { running: boolean }).running = true;
		const answers = new Set<number>();
		for (; t <= 5000; t += 33) {
			(src as unknown as { detectAndEmit: (t: number, m: unknown) => void }).detectAndEmit(t, null);
			const at = ladder.answerAtMs();
			const f = frames[frames.length - 1];
			if (f?.blendshapes && at != null) answers.add(at);
			await flush();
		}
		return { frames, answers };
	}

	it("off-thread: eyeBlink of the frames' blendshapes is 0.3 (the page-thread value), once per answer (red: absent)", async () => {
		const page = await run(
			(now) =>
				new FinderLadder(
					[{ name: "A", load: () => ({ detectForVideo: () => ({ faceLandmarks: [FACE], faceBlendshapes: [{ categories: B } as never] }) }) as LadderFinder }],
					{ now },
				),
		);
		const pageVals = page.frames.map((f) => eyeBlink(f.blendshapes)).filter((v) => v != null);
		expect(pageVals.length).toBeGreaterThan(0);
		const off = await run((now) => {
			const w = worker(now, 120, () => true);
			const finder = asyncLadderFinder(w, { now, bitmap: (i) => Promise.resolve(i as HTMLCanvasElement) });
			return new FinderLadder([{ name: "A", load: () => finder }], { now });
		});
		const offVals = off.frames.map((f) => eyeBlink(f.blendshapes)).filter((v) => v != null);
		expect(offVals.length).toBeGreaterThan(3);
		expect(new Set(offVals)).toEqual(new Set(pageVals));
		expect(offVals.every((v) => Math.abs((v as number) - 0.3) < 1e-9)).toBe(true);
		// exactly the answer frames: never more frames with a score than answers taken
		expect(offVals.length).toBe(off.answers.size);
	});
});

describe("S8 K133: BlinkDetector.observable (F30)", () => {
	it("4 = BLINK_BASE_MS / BLINK_MAX_MS: derived, no new constant", () => {
		expect(BLINK_BASE_MS / BLINK_MAX_MS).toBe(4);
	});
	it("a score every 177 ms: false before the 4th, true after", () => {
		const d = new BlinkDetector();
		const obs: boolean[] = [];
		for (let i = 0; i < 12; i++) {
			const t = 1000 + i * 177;
			d.push(t, 0.1);
			obs.push(d.observable(t));
		}
		expect(obs.slice(0, 3)).toEqual([false, false, false]);
		expect(obs.slice(3).every(Boolean)).toBe(true);
	});
	it("a score every 700 ms: never", () => {
		const d = new BlinkDetector();
		for (let i = 0; i < 20; i++) {
			const t = 1000 + i * 700;
			d.push(t, 0.1);
			expect(d.observable(t)).toBe(false);
		}
	});
	it("no score: false", () => {
		expect(new BlinkDetector().observable(5000)).toBe(false);
	});
	it("2.1 s of silence after a fast run: false again", () => {
		const d = new BlinkDetector();
		let t = 1000;
		for (let i = 0; i < 30; i++, t += 50) d.push(t, 0.1);
		expect(d.observable(t - 50)).toBe(true);
		expect(d.observable(t - 50 + 2100)).toBe(false);
	});
});

describe("S8 K130b: the gate stands down with no score and withholds with scores (F30, pulseCheck)", () => {
	// A clean 72 bpm pulse on three regions; head present on every frame. scoreEvery: ms between blink scores (0: none).
	function drive(scoreEvery: number, seconds = 40) {
		const check = new PulseCheck({ rules: { blinkGate: true } as never });
		let firstBpm: number | null = null;
		let lastScore = -Infinity;
		for (let t = 0; t <= seconds * 1000; t += 33) {
			const s = Math.sin((2 * Math.PI * 72 * t) / 60000);
			const rgb = { r: 120 + s * 0.6, g: 100 + s * 1.2, b: 80 + s * 0.4 };
			const head: { x: number; y: number; faceWidth: number; blink?: number } = { x: 0.5, y: 0.5, faceWidth: 0.3 };
			if (scoreEvery > 0 && t - lastScore >= scoreEvery) {
				head.blink = 0.1;
				lastScore = t;
			}
			check.push(t, [rgb, rgb, rgb], undefined, undefined, head as never);
			const st = check.getState();
			const b = st.bpm ?? st.buildingBpm ?? null;
			if (firstBpm == null && b != null) firstBpm = t;
		}
		return { firstBpm, check };
	}
	it("no blink score at all: a rate shows (red: withheld every second)", () => {
		const { firstBpm, check } = drive(0);
		expect(firstBpm).not.toBeNull();
		const bc = check.blinkCheck();
		expect(bc.scores).toBe(0);
		expect(bc.standDownS).toBeGreaterThan(20);
		expect(bc.firstSeenS).toBeNull();
	});
	it("a score every 700 ms (under 2 a second): a rate shows", () => {
		expect(drive(700).firstBpm).not.toBeNull();
	});
	it("scores every 33 ms that never blink (a photo): withheld, as today", () => {
		const { firstBpm, check } = drive(1);
		expect(firstBpm).toBeNull();
		const bc = check.blinkCheck();
		expect(bc.standDownS).toBeLessThan(2.5);
		expect(bc.observableS).toBeGreaterThan(35);
		expect(bc.perS).toBeGreaterThan(25);
	});
});

declare const require: (id: string) => unknown;
describe("S8 K138: ceilings: pulseCheck's exported constants and the rule count unchanged by F30", () => {
	const ceiling = require("./fixtures/s8-ceiling.json") as { constants: string[]; rules: number };
	it("exported numeric constants are the same set as 852dbd1", () => {
		const now = Object.entries(PC)
			.filter(([, v]) => typeof v === "number")
			.map(([k]) => k)
			.sort();
		expect(now).toEqual(ceiling.constants);
	});
	it("the rule count is the same as 852dbd1", () => {
		expect(PC.PULSE_CHECK_RULE_NAMES.length).toBe(ceiling.rules);
	});
});
