import { DemoRunner } from "../demoRunner";
import type { Frame, FrameSource } from "../frameSource";
import { PulseDisplay } from "../pulseDisplay";
import { RppgProcessor } from "../rppgProcessor";
import { RppgSession } from "../rppgSession";

// The first number by 30 s of wall time with a face in view, on a device that analyses a frame only every few seconds
// (a slow CPU, many tabs). A frame that does not arrive is no evidence that the face left: presence is the last analysed
// frame's finding, held until a frame says otherwise or the camera is off by evidence (its track ended or muted).
// The page here is the README's: a timer that pushes the session's reading and reads the view with the session's faceInView.

class Source implements FrameSource {
	onFrame: ((f: Frame) => void) | null = null;
	async start() {}
	async stop() {}
	emit(f: Frame) {
		this.onFrame?.(f);
	}
}

function frame(tMs: number, withFace: boolean): Frame {
	const data = new Uint8ClampedArray(20 * 20 * 4).fill(150);
	return { data, width: 20, height: 20, timestampMs: tMs, ...(withFace ? { roi: { x: 5, y: 5, w: 10, h: 10 } } : {}) };
}

type Track = { readyState: string; muted: boolean };

async function setup() {
	const pipeline = {
		push_sample: jest.fn(),
		push_sample_rgb_meta: jest.fn(),
		free: jest.fn(),
		get_metrics: jest.fn(() => ({ bpm: 72, confidence: 0.5, signal_quality: 0.5, hrv_rmssd: null, reason_codes: [] })),
	};
	const processor = new RppgProcessor({ newPipeline: () => pipeline } as never, 30, 10);
	const src = new Source();
	const clock = { ms: 0 };
	const runner = new DemoRunner(src, processor, { sampleRate: 30, requireFace: true, now: () => clock.ms });
	// A check that holds an unproven estimate of 72 (tier 0): the display shows it only at the forced first number.
	const pulseCheck = {
		getState: () => ({ verdict: "building", bpm: null }),
		readingWith: () => ({ bpm: 72, tier: 0, source: "argmax" }),
		resumePoint: () => null,
	} as never;
	const track: Track = { readyState: "live", muted: false };
	const video = { srcObject: { getVideoTracks: () => [track] } } as never;
	const session = new RppgSession(src, processor, runner, "wasm", "face_mesh", { pulseCheck, video });
	await runner.start();
	const display = new PulseDisplay();
	const cameraOf = () => (session as unknown as { cameraState?: () => "alive" | "starved" | "off" }).cameraState?.();
	/** One page tick at the wall clock now: push the reading, read the view (the camera's state passed when `withCamera`). */
	const tick = (withCamera = false) => {
		const m = session.getMetrics();
		const rd = m.reading ?? null;
		display.push(clock.ms, rd?.bpm ?? null, rd?.tier ?? null, rd?.bpm ?? null, rd?.source ?? null);
		return withCamera ? display.view(clock.ms, m.faceInView ?? true, cameraOf() as never) : display.view(clock.ms, m.faceInView ?? true);
	};
	/**
	 * Wall time runs to `untilMs`, an analysed frame every `gapMs` (from 0) and a page tick every `tickMs`; returns the
	 * wall time of the first view with a number, and every view.
	 */
	const run = (untilMs: number, gapMs: number, tickMs = 250, face = (_t: number) => true) => {
		let nextFrame = clock.ms;
		let nextTick = clock.ms;
		let first: number | null = null;
		const views: { t: number; v: ReturnType<PulseDisplay["view"]> }[] = [];
		while (clock.ms <= untilMs) {
			if (clock.ms >= nextFrame) {
				src.emit(frame(clock.ms, face(clock.ms)));
				nextFrame += gapMs;
			}
			if (clock.ms >= nextTick) {
				const v = tick();
				views.push({ t: clock.ms, v });
				if (first == null && "bpm" in v) first = clock.ms;
				nextTick += tickMs;
			}
			clock.ms += 10;
		}
		return { first, views };
	};
	return { session, src, clock, display, track, tick, run };
}

describe("the first number by 30 s of wall time on a device that analyses few frames", () => {
	it("is there by 30.5 s with an analysed frame every 0.9 s", async () => {
		const { run } = await setup();
		const { first } = run(40_000, 900);
		expect(first).not.toBeNull();
		expect(first as number).toBeLessThanOrEqual(30_500);
	});

	it.each([1100, 5000, 9500])("is there by 30.5 s with an analysed frame every %i ms", async (gapMs) => {
		const { run } = await setup();
		const { first } = run(40_000, gapMs);
		expect(first).not.toBeNull();
		expect(first as number).toBeLessThanOrEqual(30_500);
	});

	// Over 10 s between analysed frames is a stopped camera by the wall clock (a frozen driver keeps its track live): from 10 s
	// after each frame the camera is off (noFrames), no new number comes and the 30 s clock does not run, until the next frame.
	// A number already on screen stays there (held, its own time unchanged).
	it.each([12_000, 31_000])("with an analysed frame every %i ms, the camera is off from 10 s after each frame and no new number comes while it is", async (gapMs) => {
		const { run, session, clock, tick } = await setup();
		run(40_000, gapMs);
		const lastFrame = Math.floor(40_000 / gapMs) * gapMs;
		let heldAt: number | undefined;
		for (let t = lastFrame + 10_010; t < lastFrame + gapMs && t <= lastFrame + 20_000; t += 250) {
			clock.ms = t;
			expect(session.cameraState()).toBe("off");
			const v = tick(true);
			expect(v).toMatchObject({ kind: "measuring", reason: "noFrames" });
			const at = (v as { held?: { atMs: number } }).held?.atMs;
			heldAt ??= at;
			expect(at).toBe(heldAt);
		}
	});

	it("is there by 30.5 s when the page's own timer also runs only every 3 s", async () => {
		const { run } = await setup();
		const { first } = run(40_000, 5000, 3000);
		expect(first).not.toBeNull();
		expect(first as number).toBeLessThanOrEqual(30_500);
	});

	it("never reads no face between two analysed frames that both found the face", async () => {
		const { run } = await setup();
		const { views } = run(40_000, 5000);
		expect(views.filter(({ v }) => v.kind === "measuring" && (v as { reason?: string }).reason === "noFace")).toEqual([]);
	});

	it("takes the number off at the first tick after a frame that found no face, and never paints one while it holds", async () => {
		const { run, src, clock, tick } = await setup();
		const { first } = run(32_000, 5000);
		expect(first).not.toBeNull();
		// The next analysed frame finds no face, 5 s after the one before.
		clock.ms = 35_000;
		src.emit(frame(clock.ms, false));
		clock.ms += 250;
		const v = tick();
		expect(v).toMatchObject({ kind: "measuring", state: "noFace" });
		for (let i = 0; i < 40; i++) {
			clock.ms += 250;
			expect("bpm" in tick()).toBe(false);
		}
	});

	it.each(["muted", "ended"])("pauses with the track %s, and the 30 s clock does not run while it is", async (how) => {
		const { run, track, clock, tick, display } = await setup();
		run(10_000, 5000);
		if (how === "muted") track.muted = true;
		else track.readyState = "ended";
		const before = display.faceTimeMs();
		// No frame comes while the track is off; the page's timer keeps running.
		let v = tick(true);
		for (let i = 0; i < 80; i++) {
			clock.ms += 250;
			v = tick(true);
		}
		expect(v).toMatchObject({ kind: "measuring", reason: "noFrames", state: "paused" });
		// At most the second before the camera is seen off counts (no frame for FRAME_GAP_MS is not yet evidence).
		expect(display.faceTimeMs() - before).toBeLessThanOrEqual(1250);
	});
});
