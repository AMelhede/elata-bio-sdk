import { AnalysisGovernor, GOVERNOR_RUNGS } from "../governor";
import { PulseDisplay, UNTESTED_LEVEL_CUTS } from "../pulseDisplay";

// S3-SPEC F21 known answers K55 to K57 (fake clock): the face question is asked on every rung while the finder ladder owns the
// worker and a rung of it is alive; rung Z without a finder only where none is alive (K56, the add-back).
type Alive = { ladderAlive: () => boolean };

function slowGovernor(alive: boolean) {
	let t = 0;
	const g = new AnalysisGovernor({ worker: true, now: () => t });
	g.ladderOwnsWorker();
	(g as unknown as Alive).ladderAlive = () => alive;
	const plans: ReturnType<AnalysisGovernor["plan"]>[] = [];
	// five full-width frames of 320 ms each (u-noface-t12's 132 ms median and 319 ms frames, rounded up)
	for (let k = 0; k < 5; k++) {
		t = k * 700;
		if (!g.take(t)) continue;
		g.plan();
		g.done(t, t + 320, { width: 640 });
	}
	for (let k = 5; k < 40; k++) {
		t = k * 700;
		if (!g.take(t)) continue;
		const p = g.plan();
		plans.push(p);
		g.done(t, t + 60, { width: p.width ?? 640, finderMs: 1 });
	}
	return { g, plans };
}

describe("F21: the face question is asked on every rung", () => {
	it("K55: after ladderOwnsWorker with the ladder alive and five 320 ms frames: every later plan asks the ladder, width 320 or less", () => {
		const { g, plans } = slowGovernor(true);
		expect(plans.length).toBeGreaterThan(10);
		expect(plans.every((p) => p.finder && (p.where as string) === "ladder" && !p.assumed && (p.width ?? 640) <= 320)).toBe(true);
		expect(g.check().worker).toBe(false);
		expect(g.check()).toMatchObject({ ladderFinder: true, ladderAskBanned: false });
	});
	it("K56: the same with no ladder rung alive: rung Z, assumed, no finder call (K51 stands)", () => {
		const { g, plans } = slowGovernor(false);
		expect(g.check().rung).toBe("Z");
		expect(plans.every((p) => !p.finder && p.assumed)).toBe(true);
	});
	it("rule 5 as built: one ask over GOV_UNIT_MS stops the asks; the plan goes back to the rung's own (assumed on Z)", () => {
		let t = 0;
		const g = new AnalysisGovernor({ worker: true, now: () => t });
		g.ladderOwnsWorker();
		(g as unknown as Alive).ladderAlive = () => true;
		(g as unknown as { move: (l: number, a: number, w: number) => void }).move(GOVERNOR_RUNGS.length - 1, 0, 999);
		g.take(0);
		expect(g.plan()).toMatchObject({ finder: true, where: "ladder" });
		g.done(0, 700, { finderMs: 600, width: 160 });
		t = 5000;
		g.take(5000);
		expect(g.plan()).toMatchObject({ finder: false, assumed: true });
		expect((g.check() as Record<string, unknown>).ladderAskBanned).toBe(true);
	});
	it("K57: a source on that plan, a ladder answering none twice over 1000 ms: the ladder is called once per taken frame, the answers are 'no face', the display shows NO FACE and forces no number at 30 s", async () => {
		const { MediaPipeFaceFrameSource } = await import("../mediaPipeFaceFrameSource");
		const ctx = { drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).map((_, i) => (i * 13) % 251) }) as ImageData };
		const orig = document.createElement.bind(document);
		document.createElement = ((tag: string) => (tag === "canvas" ? ({ width: 64, height: 48, getContext: () => ctx } as unknown as HTMLCanvasElement) : orig(tag))) as typeof document.createElement;
		try {
			let cb: ((now: number, meta: unknown) => void) | null = null;
			const video = { videoWidth: 64, videoHeight: 48, requestVideoFrameCallback: (f: typeof cb) => { cb = f; return 1; }, cancelVideoFrameCallback() {} } as unknown as HTMLVideoElement;
			let calls = 0;
			let answerAt: number | null = null;
			// the ladder's off-thread rung: its answers arrive at 400 and 1300 ms, both "none" (no landmarks)
			const ladder = {
				detectForVideo: (_i: unknown, now: number) => { calls += 1; if (answerAt == null && now >= 400) answerAt = 400; else if (answerAt === 400 && now >= 1300) answerAt = 1300; return { faceLandmarks: [] }; },
				faceKnown: () => true,
				answerAtMs: () => answerAt,
			};
			const src = new MediaPipeFaceFrameSource(video, ladder as never, 15, undefined, { landmarkEveryOther: false });
			let t = 0;
			// one fake clock for the source, the governor and the ladder (the source times its frames on performance.now)
			const spy = jest.spyOn(performance, "now").mockImplementation(() => t);
			const g = new AnalysisGovernor({ worker: true, now: () => t });
			g.ladderOwnsWorker();
			(g as unknown as Alive).ladderAlive = () => true;
			(g as unknown as { move: (l: number, a: number, w: number) => void }).move(GOVERNOR_RUNGS.length - 1, 0, 999);
			src.governor = g;
			const frames: { faceAnswer?: boolean | null }[] = [];
			src.onFrame = (f) => frames.push(f);
			await src.start();
			for (let k = 0; k < 30; k++) { t = k * 67; cb!(t, { mediaTime: k / 15, presentedFrames: k + 1 }); }
			const taken = g.check().taken;
			expect(taken).toBeGreaterThan(0);
			expect(calls).toBe(taken);
			const answers = frames.filter((f) => f.faceAnswer != null);
			expect(answers.length).toBe(2);
			expect(answers.every((f) => f.faceAnswer === false)).toBe(true);
			await src.stop();
			spy.mockRestore();
			// the display fed the face state the answers give (no face): NO FACE, and no number forced by 30 s
			const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
			let forced = false;
			for (let ms = 0; ms <= 32_000; ms += 250) {
				d.push(ms, null, null, 72);
				const v = d.view(ms, ms < 1300 ? true : false) as { kind: string; state?: string };
				if (ms >= 1300 && v.kind !== "measuring") forced = true;
				if (ms === 30_000) expect(v).toMatchObject({ kind: "measuring", state: "noFace" });
			}
			expect(forced).toBe(false);
		} finally {
			document.createElement = orig;
		}
	});
});
