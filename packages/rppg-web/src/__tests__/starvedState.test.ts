import { DemoRunner } from "../demoRunner";
import type { Frame, FrameSource } from "../frameSource";
import { type CameraState, PulseDisplay, type PulseDisplayView } from "../pulseDisplay";
import { RppgProcessor } from "../rppgProcessor";
import { RppgSession } from "../rppgSession";

// The starved state: the camera on and under 2 analysed frames a second over the last 5 s of wall time, with 5 s of history
// since the first analysed frame or the camera's last return. It is read at each view, never latched, and it acts only while it
// holds: the first number is due at once with any estimate held, and a number on screen is re-committed from 15 s of face time.
// Outside it the display runs exactly as before. The page is host.ts's: each tick pushes the session's reading and reads the
// view with the session's faceInView and cameraState.

class Source implements FrameSource {
	onFrame: ((f: Frame) => void) | null = null;
	emitted = 0;
	async start() {}
	async stop() {}
	emit(f: Frame) {
		this.emitted += 1;
		this.onFrame?.(f);
	}
}

function frame(tMs: number, withFace = true): Frame {
	const data = new Uint8ClampedArray(20 * 20 * 4).fill(150);
	return { data, width: 20, height: 20, timestampMs: tMs, ...(withFace ? { roi: { x: 5, y: 5, w: 10, h: 10 } } : {}) };
}

type Track = { readyState: string; muted: boolean };
type Row = { t: number; v: PulseDisplayView; camera: string };

function setHidden(hidden: boolean) {
	Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
	document.dispatchEvent(new Event("visibilitychange"));
}

/**
 * `estimateFrom`: the check holds an unproven estimate of 72 (tier 0) from this analysed frame on (1-based). `withCamera` false:
 * the view is read with no camera state, as a page that never passes one.
 */
async function setup(estimateFrom = 1, withCamera = true) {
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
	const pulseCheck = {
		getState: () => ({ verdict: "building", bpm: null }),
		readingWith: () => (src.emitted >= estimateFrom ? { bpm: 72, tier: 0, source: "argmax" } : null),
		resumePoint: () => null,
	} as never;
	const track: Track = { readyState: "live", muted: false };
	const video = { srcObject: { getVideoTracks: () => [track] } } as never;
	const session = new RppgSession(src, processor, runner, "wasm", "face_mesh", { pulseCheck, video });
	await runner.start();
	const display = new PulseDisplay();
	const rows: Row[] = [];
	/** One page tick at the wall clock now, as host.ts: push the reading, read the view with the camera state. */
	const tick = (): Row => {
		const m = session.getMetrics();
		const rd = m.reading ?? null;
		display.push(clock.ms, rd?.bpm ?? null, rd?.tier ?? null, rd?.bpm ?? null, rd?.source ?? null);
		const camera: string = session.cameraState();
		const v = withCamera ? display.view(clock.ms, m.faceInView ?? true, camera as CameraState) : display.view(clock.ms, m.faceInView ?? true);
		const row = { t: clock.ms, v, camera };
		rows.push(row);
		return row;
	};
	/** Wall time runs to `untilMs`: an analysed frame when `frameAt(t)` says so, a page tick every `tickMs`. */
	const run = (untilMs: number, frameAt: (t: number) => boolean, tickMs: number) => {
		let nextTick = clock.ms;
		while (clock.ms <= untilMs) {
			if (frameAt(clock.ms)) src.emit(frame(clock.ms));
			if (clock.ms >= nextTick) {
				tick();
				nextTick += tickMs;
			}
			clock.ms += 10;
		}
	};
	const every = (gapMs: number, fromMs = 0, toMs = Number.POSITIVE_INFINITY) => (t: number) => t >= fromMs && t <= toMs && (t - fromMs) % gapMs === 0;
	return { session, src, clock, display, track, rows, tick, run, every };
}

const hasNumber = (v: PulseDisplayView) => "bpm" in v;
const shownAt = (v: PulseDisplayView) => (v as { atMs?: number }).atMs ?? null;
/** The wall times at which a new number (a new atMs) went on screen. */
function newNumbers(rows: Row[]): number[] {
	const out: number[] = [];
	let last: number | null = null;
	for (const r of rows) {
		const at = shownAt(r.v);
		if (hasNumber(r.v) && at != null && at !== last) {
			out.push(r.t);
			last = at;
		}
	}
	return out;
}

afterEach(() => setHidden(false));

describe("the starved state is a state, and nothing outside it changes", () => {
	it("(a) at 30 fps with no frame gap over 1 s, the camera is never starved and every view equals the view with no camera state", async () => {
		const { run, rows, every } = await setup();
		run(100_000, every(30), 250);
		expect(rows.filter((r) => r.camera !== "alive")).toEqual([]);
		// The same calls through a display that is never told the camera state (the rule before the starved state existed).
		const { rows: again, run: run2, every: every2 } = await setup(1, false);
		run2(100_000, every2(30), 250);
		expect(again.map((r) => r.v)).toEqual(rows.map((r) => r.v));
		const news = newNumbers(rows);
		expect(news[0]).toBeLessThanOrEqual(30_500);
		expect(news[1] - news[0]).toBeGreaterThanOrEqual(58_000);
	});

	it("(a) a 3 s freeze at 40 s at 30 fps: not starved, the face and the number held, no early re-commit", async () => {
		const { run, rows, every } = await setup();
		run(100_000, (t) => every(30)(t) && (t < 40_000 || t >= 43_000), 250);
		expect(rows.filter((r) => r.camera === "starved")).toEqual([]);
		const freeze = rows.filter((r) => r.t >= 40_000 && r.t < 43_000);
		expect(freeze.length).toBeGreaterThan(10);
		for (const r of freeze) expect(hasNumber(r.v)).toBe(true);
		const news = newNumbers(rows);
		expect(news[0]).toBeLessThanOrEqual(30_500);
		// The next new number is the 60 s rule's, never earlier.
		expect(news[1] - news[0]).toBeGreaterThanOrEqual(58_000);
	});

	it("(b) a frame every 5 s with the estimate at the third: the number is on screen at the first view after it", async () => {
		const { run, rows, every } = await setup(3);
		run(20_000, every(5000), 250);
		const firstEstimate = 10_000;
		const after = rows.find((r) => r.t > firstEstimate);
		expect(after?.camera).toBe("starved");
		expect(hasNumber(after?.v as PulseDisplayView)).toBe(true);
		expect(rows.filter((r) => r.t <= firstEstimate - 10 && hasNumber(r.v))).toEqual([]);
	});

	it("(c) starved with a number shown, views every 1 s: re-committed one call before 15 s of face time, never earlier", async () => {
		const { run, rows, every } = await setup();
		run(80_000, every(5000), 1000);
		const news = newNumbers(rows).filter((t) => t >= 5000);
		expect(news.length).toBeGreaterThanOrEqual(4);
		// The margin with views 1 s apart is 1.5 s: the re-commit is at the last view before 15 s of face time could pass.
		for (let i = 1; i < news.length; i++) expect(news[i] - news[i - 1]).toBe(14_000);
	});

	it("(c) a 44 s stall of the page 16 s after a re-commit leaves no gap between new numbers over 60.5 s", async () => {
		const { run, rows, every, clock, src } = await setup();
		run(40_000, every(5000), 1000);
		const before = newNumbers(rows);
		const recommit = before[before.length - 1];
		// The page's thread stops: no view and no frame for 44 s, 16 s after the latest new number.
		run(recommit + 16_000, every(5000), 1000);
		clock.ms = recommit + 16_000 + 44_000;
		src.emit(frame(clock.ms));
		run(clock.ms + 70_000, every(5000, clock.ms), 1000);
		const news = newNumbers(rows);
		const ends = [...news, rows[rows.length - 1].t];
		let worst = 0;
		for (let i = 1; i < ends.length; i++) worst = Math.max(worst, ends[i] - ends[i - 1]);
		expect(worst).toBeLessThanOrEqual(60_500);
	});

	it("(d) frames back at 15 a second: the state ends, and the next re-commit waits for 60 s minus the margin", async () => {
		const { run, rows, every, clock } = await setup();
		run(30_000, every(5000), 1000);
		const before = newNumbers(rows);
		const last = before[before.length - 1];
		const back = clock.ms;
		run(back + 80_000, every(70, back), 1000);
		expect(rows.filter((r) => r.t >= back + 5000 && r.camera === "starved")).toEqual([]);
		const next = newNumbers(rows).find((t) => t > last);
		expect(next).toBeDefined();
		// The margin with views 1 s apart is 1.5 s: due one call before 60 s of face time.
		expect((next as number) - last).toBeGreaterThanOrEqual(58_000);
		expect((next as number) - last).toBeLessThanOrEqual(60_500);
	});

	it("(e) before the first analysed frame the view reads Measuring, never No face, and the clock does not run", async () => {
		const { tick, clock, display } = await setup();
		for (let i = 0; i < 16; i++) {
			const r = tick();
			expect(r.v.kind).toBe("measuring");
			expect((r.v as { reason?: string }).reason).not.toBe("noFace");
			expect(r.camera).not.toBe("starved");
			clock.ms += 250;
		}
		expect(display.faceTimeMs()).toBe(0);
	});

	it("(f) a muted track: paused, and the 5 s history starts again at the return", async () => {
		const { run, rows, every, track, clock } = await setup();
		run(30_000, every(5000), 250);
		expect(rows[rows.length - 1].camera).toBe("starved");
		track.muted = true;
		run(40_000, () => false, 250);
		expect(rows[rows.length - 1].v).toMatchObject({ kind: "measuring", reason: "noFrames", state: "paused" });
		track.muted = false;
		const back = clock.ms;
		run(back + 12_000, every(5000, back), 250);
		const after = rows.filter((r) => r.t >= back);
		expect(after.filter((r) => r.t < back + 5000 && r.camera === "starved")).toEqual([]);
		expect(after.filter((r) => r.t >= back + 5000).every((r) => r.camera === "starved")).toBe(true);
	});

	it("(f) a hidden page with no view while hidden: the 5 s history starts again at the return", async () => {
		const { run, rows, every, clock, src } = await setup();
		run(30_000, every(5000), 250);
		expect(rows[rows.length - 1].camera).toBe("starved");
		setHidden(true);
		clock.ms += 60_000;
		setHidden(false);
		const back = clock.ms;
		src.emit(frame(back));
		run(back + 12_000, every(5000, back + 5000), 250);
		const after = rows.filter((r) => r.t >= back);
		expect(after.filter((r) => r.t < back + 5000 && r.camera === "starved")).toEqual([]);
		expect(after.filter((r) => r.t >= back + 5000).every((r) => r.camera === "starved")).toBe(true);
	});
});
