import { DemoRunner } from "../demoRunner";
import type { Frame, FrameSource } from "../frameSource";
import { DISPLAY_BY_KIND, kindReadingDisplayOptions } from "../kindDefaults";
import { type CameraState, PulseDisplay, type PulseDisplayView } from "../pulseDisplay";
import { RppgProcessor } from "../rppgProcessor";
import { RppgSession } from "../rppgSession";

// Starved-device numbers on every kind in kindDefaults (1.0.0 CHANGELOG, Changed): under 2 analysed frames a second the screen shows
// the held number, else the stored rate, else a prior of 72 at tier 0. Each case runs once per kind with that kind's display options
// (kindReadingDisplayOptions). A test file only: no source is changed.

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
async function setup(kind: string, estimate: (n: number, t: number) => Est, last?: { bpm: number; atMs: number }, withCamera = true) {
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
	const display = new PulseDisplay(kindReadingDisplayOptions(kind));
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


const KINDS = ["windows-chromium", "windows-firefox", "android-chromium", "android-firefox", "iphone-webkit", "ipad-webkit", "mac-chromium", "mac-safari", "mac-firefox", "other"];
const GAP = 670; // 1.5 frames a second

describe("starved device (1.5 fps) on every kind in kindDefaults", () => {
	it("the kind list is the table's: no kind is missing", () => {
		for (const k of Object.keys(DISPLAY_BY_KIND)) expect(KINDS).toContain(k);
	});

	describe.each(KINDS)("%s", (kind) => {
		it("nothing held, nothing stored: the prior 72, source prior, tier 0, on screen by 30.5 s and still the number at 150 s", async () => {
			const { run, rows } = await setup(kind, () => null);
			run(150_000, (t) => t % GAP === 0, 250);
			expect(rows.some((r) => r.camera === "starved")).toBe(true);
			const by = rows.find((r) => r.t >= 30_500) as Row;
			expect(bpmOf(by.v)).toBe(72);
			expect(sourceOf(by.v)).toBe("prior");
			expect((by.v as { tier?: number | null }).tier ?? 0).toBe(0);
			expect(bpmOf(rows[rows.length - 1].v)).toBe(72);
		});

		it("a stored 66 beats the prior; the first number is the stored one", async () => {
			const { run, rows } = await setup(kind, () => null, { bpm: 66, atMs: -10_000 });
			run(60_000, (t) => t % GAP === 0, 250);
			const by = rows.find((r) => r.t >= 30_500 && r.camera === "starved") as Row;
			expect(bpmOf(by.v)).toBe(66);
			expect(sourceOf(by.v)).not.toBe("prior");
		});

		it("a number held from fast frames (tier 1, 80) beats a stored 66 and the prior once the camera starves", async () => {
			const { run, rows, every } = await setup(kind, (n, t) => ({ bpm: t < 12_000 ? 80 : 72, tier: t < 12_000 ? 1 : 0, source: "argmax" }), { bpm: 66, atMs: -10_000 });
			run(12_000, every(30), 250);
			run(80_000, (t) => t % GAP === 0, 250);
			const starved = rows.filter((r) => r.t >= 40_000 && r.camera === "starved");
			expect(starved.length).toBeGreaterThan(50);
			expect(starved.filter((r) => bpmOf(r.v) === 80).length).toBeGreaterThan(0);
			expect(starved.filter((r) => sourceOf(r.v) === "prior")).toEqual([]);
		});

		it("a stored number under 60 s old shows with no age label, one over 60 s with its age", async () => {
			const young = await setup(kind, () => null, { bpm: 66, atMs: -30_000 });
			const old = await setup(kind, () => null, { bpm: 66, atMs: -200_000 });
			for (const s of [young, old]) s.run(2_000, (t) => t % GAP === 0, 250);
			const y = young.rows[young.rows.length - 1].v as { bpm?: number; showAge?: boolean; ageText?: string };
			const o = old.rows[old.rows.length - 1].v as { bpm?: number; showAge?: boolean; ageText?: string };
			expect(y.bpm).toBe(66);
			expect(!!y.showAge).toBe(false);
			expect(y.ageText ?? "").toBe("");
			expect(o.bpm).toBe(66);
			expect(o.showAge).toBe(true);
			expect(o.ageText ?? "").toMatch(/ago/);
		});

		it("the wall clocks still fire: first number by 30.5 s, and no gap between new numbers over 60.5 s across 200 s", async () => {
			const { run, rows } = await setup(kind, () => ({ bpm: 72, tier: 0, source: "argmax" }));
			run(200_000, (t) => t % GAP === 0, 250);
			const news = newNumbers(rows);
			expect(news.length).toBeGreaterThan(1);
			expect(news[0]).toBeLessThanOrEqual(30_500);
			const ends = [...news, rows[rows.length - 1].t];
			let worst = 0;
			for (let i = 1; i < ends.length; i++) worst = Math.max(worst, ends[i] - ends[i - 1]);
			expect(worst).toBeLessThanOrEqual(60_500);
		});
	});
});
