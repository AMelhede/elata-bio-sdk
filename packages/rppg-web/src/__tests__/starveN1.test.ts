import { DemoRunner } from "../demoRunner";
import type { Frame, FrameSource } from "../frameSource";
import { type CameraState, PulseDisplay, type PulseDisplayView } from "../pulseDisplay";
import { RppgProcessor } from "../rppgProcessor";
import { RppgSession } from "../rppgSession";

// T1 of SPEC-NEXT6 (idea starve-deadline-clock, variant "source chain" N1): KA-N1 to KA-N6, written red against 2255971 (S0c).
// While the camera is starved the number owed by the deadline is, in order: the session's newest reading of tier 1 or more read at
// 6 analysed frames a second or more (up to 300 s old); the stored rate; any earlier session reading; one frames-made pick per
// starved episode (interior maxima only, never under 44 or over 178), held; with nothing, 72 with source "prior".
// The page is host.ts's: each tick pushes the session's reading and reads the view with faceInView and cameraState.

declare const require: (id: string) => unknown;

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

function frame(tMs: number): Frame {
	const data = new Uint8ClampedArray(20 * 20 * 4).fill(150);
	return { data, width: 20, height: 20, timestampMs: tMs, roi: { x: 5, y: 5, w: 10, h: 10 } };
}

type Est = { bpm: number; tier: number; source: string } | null;
type Row = { t: number; v: PulseDisplayView; camera: string };

/** `estimate(n, t)`: the check's reading after the n-th analysed frame (1-based) at wall time t. `last`: the stored rate (setLast). */
async function setup(estimate: (n: number, t: number) => Est, last?: { bpm: number; atMs: number }, withCamera = true) {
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
		readingWith: () => (src.emitted >= 1 ? estimate(src.emitted, clock.ms) : null),
		resumePoint: () => null,
	} as never;
	const track = { readyState: "live", muted: false };
	const video = { srcObject: { getVideoTracks: () => [track] } } as never;
	const session = new RppgSession(src, processor, runner, "wasm", "face_mesh", { pulseCheck, video });
	await runner.start();
	const display = new PulseDisplay();
	if (last) display.setLast(last);
	const rows: Row[] = [];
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
	return { session, src, clock, display, rows, tick, run, every };
}

const bpmOf = (v: PulseDisplayView): number | null => ("bpm" in v ? (v as { bpm: number }).bpm : null);
const atOf = (v: PulseDisplayView): number | null => (v as { atMs?: number }).atMs ?? null;
const sourceOf = (v: PulseDisplayView): string | null => (v as { source?: string | null }).source ?? null;
const hasNumber = (v: PulseDisplayView) => "bpm" in v;
function newNumbers(rows: Row[]): number[] {
	const out: number[] = [];
	let lastAt: number | null = null;
	for (const r of rows) {
		const at = atOf(r.v);
		if (hasNumber(r.v) && at != null && at !== lastAt) {
			out.push(r.t);
			lastAt = at;
		}
	}
	return out;
}

describe("N1: the number owed by the deadline while the camera is starved", () => {
	it("KA-N1 a proven 72 read at 30 a second, then 0.2 a second feeding 42, 98, 125: 72 on screen throughout, re-commits at most 60.5 s apart", async () => {
		// Frames 1 to 1200 (40 s at 30/s): tier 4, 72. Later frames: the estimate cycles 42, 98, 125 at tier 0.
		const cyc = [42, 98, 125];
		const est = (n: number): Est => (n <= 1200 ? { bpm: 72, tier: 4, source: "argmax" } : { bpm: cyc[(n - 1201) % 3], tier: 0, source: "argmax" });
		const { run, rows, every } = await setup(est);
		run(40_000, every(30), 250);
		run(240_000, every(5000, 40_000), 250);
		expect(rows.some((r) => r.camera === "starved")).toBe(true);
		const starved = rows.filter((r) => r.t >= 50_000);
		expect(starved.length).toBeGreaterThan(500);
		const wrong = starved.filter((r) => bpmOf(r.v) !== 72);
		expect(wrong.slice(0, 3).map((r) => [r.t, bpmOf(r.v)])).toEqual([]);
		const news = newNumbers(rows).filter((t) => t > 40_000);
		const ends = [40_000, ...news, rows[rows.length - 1].t];
		for (let i = 1; i < ends.length; i++) expect(ends[i] - ends[i - 1]).toBeLessThanOrEqual(60_500);
	});

	it("KA-N2 starved from 3 s with a stored 66: 66 on screen by 30.5 s, never the argmax", async () => {
		const est = (n: number): Est => ({ bpm: [42, 98, 125][n % 3], tier: 0, source: "argmax" });
		const { run, rows, every } = await setup(est, { bpm: 66, atMs: -3_600_000 });
		run(3000, every(33), 250);
		run(120_000, every(5000, 3000), 250);
		const by = rows.find((r) => r.t >= 30_500);
		expect(bpmOf((by as Row).v)).toBe(66);
		const after = rows.filter((r) => r.t >= 30_500 && r.camera === "starved");
		expect(after.length).toBeGreaterThan(100);
		expect(after.filter((r) => bpmOf(r.v) !== 66).slice(0, 3).map((r) => [r.t, bpmOf(r.v)])).toEqual([]);
	});

	it("KA-N3 no memory, estimates 42, 95, 140 starved: 72 with source prior on screen and held (no episode pick)", async () => {
		const seq = [42, 95, 140];
		const est = (n: number): Est => ({ bpm: seq[(n - 1) % 3], tier: 0, source: "argmax" });
		const { run, rows, every } = await setup(est);
		run(120_000, every(5000), 250);
		const by = rows.find((r) => r.t >= 30_500) as Row;
		expect(bpmOf(by.v)).toBe(72);
		expect(sourceOf(by.v)).toBe("prior");
		const shown = rows.filter((r) => r.t >= 30_500 && hasNumber(r.v));
		expect(shown.filter((r) => bpmOf(r.v) !== 72).slice(0, 3).map((r) => [r.t, bpmOf(r.v)])).toEqual([]);
		expect(rows.filter((r) => [42, 95, 140].includes(bpmOf(r.v) as number))).toEqual([]);
	});

	it("KA-N4 no memory and only 42s: 72 with source prior by 30.5 s (and with 3 frames then none, the camera off from 10 s after the last: the number on screen held, no new one)", async () => {
		const est = (): Est => ({ bpm: 42, tier: 0, source: "argmax" });
		const a = await setup(est);
		a.run(120_000, a.every(5000), 250);
		const by = a.rows.find((r) => r.t >= 30_500) as Row;
		expect(bpmOf(by.v)).toBe(72);
		expect(sourceOf(by.v)).toBe("prior");
		// 3 frames (0, 5 s, 10 s), then none with the track live: a stopped camera. No frame for 10 s is the stopped bar, so from
		// 20.5 s the camera is off (noFrames) and no new number comes; the number already on screen (the starved prior 72, shown
		// just before the stop) stays as current, no age label under 60 s. Before the fix new numbers kept coming from the last
		// frame's finding (72 re-committed at 30.5 s).
		const b = await setup(est);
		b.run(12_000, b.every(5000), 250);
		b.run(60_000, () => false, 250);
		const after = b.rows.filter((r) => r.t >= 20_500);
		expect(after.length).toBeGreaterThan(100);
		const heldOf = (r: Row) => (r.v as { held?: { bpm: number; atMs: number; showAge: boolean } }).held;
		const h0 = heldOf(after[0]);
		expect(h0).toMatchObject({ bpm: 72, showAge: false });
		expect(h0?.atMs).toBeLessThanOrEqual(20_010);
		const bad = after.filter(
			(r) =>
				r.camera !== "off" ||
				hasNumber(r.v) ||
				(r.v as { reason?: string }).reason !== "noFrames" ||
				heldOf(r)?.atMs !== h0?.atMs ||
				heldOf(r)?.showAge !== false,
		);
		expect(bad.slice(0, 3).map((r) => [r.t, r.camera, JSON.stringify(r.v)])).toEqual([]);
	});

	it("KA-N4b no memory, starved from 3 s, only 42s: the prior 72 is on screen by 25 s (a margin before the 30 s clock)", async () => {
		const est = (): Est => ({ bpm: 42, tier: 0, source: "argmax" });
		const { run, rows, every } = await setup(est);
		run(3000, every(33), 250);
		run(60_000, every(5000, 3000), 250);
		const by = rows.find((r) => r.t >= 25_000) as Row;
		expect(bpmOf(by.v)).toBe(72);
		expect(sourceOf(by.v)).toBe("prior");
	});

	it("KA-N5 a tier 1 reading of 43 read at 2 a second is never an anchor", async () => {
		const est = (n: number): Est => (n <= 80 ? { bpm: 43, tier: 1, source: "argmax" } : { bpm: 98, tier: 0, source: "argmax" });
		const { run, rows, every } = await setup(est);
		run(40_000, every(500), 250); // 2 a second for 40 s: 80 frames
		run(160_000, every(5000, 40_000), 250); // then starved
		const starved = rows.filter((r) => r.t >= 70_000 && r.camera === "starved");
		expect(starved.length).toBeGreaterThan(100);
		expect(starved.filter((r) => bpmOf(r.v) === 43).slice(0, 3).map((r) => [r.t, bpmOf(r.v)])).toEqual([]);
		expect(bpmOf(starved[starved.length - 1].v)).toBe(72);
	});

	it("KA-N6 30 fps throughout: every view equals the view with no camera state, and the numbers come at the 30 s and 60 s rule", async () => {
		const est = (): Est => ({ bpm: 72, tier: 0, source: "argmax" });
		const a = await setup(est);
		a.run(100_000, a.every(30), 250);
		const b = await setup(est, undefined, false);
		b.run(100_000, b.every(30), 250);
		expect(a.rows.filter((r) => r.camera !== "alive")).toEqual([]);
		expect(a.rows.map((r) => r.v)).toEqual(b.rows.map((r) => r.v));
		const news = newNumbers(a.rows);
		expect(news[0]).toBeLessThanOrEqual(30_500);
		expect(news[1] - news[0]).toBeGreaterThanOrEqual(58_000);
	});
	// T3 of N1 (received Windows Chromium sessions, first 60 s of the candidate display's inputs as decide.mjs RIDUMP wrote them:
	// [t ms from the first frame, bpm, tier, best, source, faceInView, camera]). A face back after a gap with no frames reads "starved"
	// at its first view (under 10 frames in the last 5 s). Known answers, S0c (2255971) on these rows: first number 53 at 8080.5 ms
	// (d37c14ea) and 70 at 34433.8 ms (b2443277), a number on every face row after it. ffd6baf: 178 at 35376.1 ms and 71 at 49776 ms.
	const fixture = require("./fixtures/starvedReturn.json") as Record<
		string,
		{ display: Record<string, unknown>; rows: [number, number | null, number | null, number | null, string | null, boolean, string][] }
	>;
	const replay = (id: string) => {
		const s = fixture[id];
		const d = new PulseDisplay(s.display as never);
		return s.rows.map(([t, bpm, tier, best, src, face, cam]) => {
			d.push(t, bpm, tier, best, src as never);
			return { t, face, cam, v: d.view(t, face, cam as CameraState) };
		});
	};
	for (const [ka, id, s0cFirst] of [
		["KA-N7", "d37c14ea", 8080.5],
		["KA-N8", "b2443277", 34433.8],
	] as const) {
		it(`${ka} received ${id}, a face back after a frame gap reads starved: the first number no later than S0c's (${s0cFirst} ms), a chain link, a number on every face view after it`, () => {
			const rows = replay(id);
			const first = rows.find((r) => hasNumber(r.v)) as (typeof rows)[number];
			expect(first).toBeDefined();
			expect(first.t).toBeLessThanOrEqual(s0cFirst);
			expect([sourceOf(first.v), bpmOf(first.v)]).toEqual(["prior", 72]);
			expect(rows.filter((r) => r.t >= s0cFirst && r.face && !hasNumber(r.v)).map((r) => r.t)).toEqual([]);
			expect(rows.filter((r) => hasNumber(r.v) && ((bpmOf(r.v) as number) < 44 || (bpmOf(r.v) as number) > 178)).map((r) => [r.t, bpmOf(r.v)])).toEqual([]);
		});
	}
});
