import { DemoRunner } from "../demoRunner";
import { CameraAliveMeter, CAMERA_STALL_MS, startDisplayTick } from "../displayTick";
import type { Frame, FrameSource } from "../frameSource";
import { FrameHealth, PICTURE_FROZEN_MS, READ_FAILS_STALLED } from "../frameHealth";
import { MediaPipeFaceFrameSource } from "../mediaPipeFaceFrameSource";
import { PulseCheck } from "../pulseCheck";
import { type CameraState, type FaceState, PulseDisplay, READING_CLOCK_HOLE_MS, READING_STALL_COUNTS_MS, UNTESTED_LEVEL_CUTS } from "../pulseDisplay";
import { RppgProcessor } from "../rppgProcessor";
import { createUnavailableBackend } from "../wasmBackend";

// SPEC-UNIVERSAL known answers K1 to K7 and K9 (G1 one clock, G2 the tick, G4 frame health). K1 to K4 and K9's source test
// fail on the build before G1 and G4; K7 is a guard that the check reads with no engine. Every clock here is a fake one.

const S = 1000;
type V = { kind: string; bpm?: number; atMs?: number; state?: string; faceKnown?: false; forced?: boolean };
const shown = (v: V) => v.kind !== "measuring" && Number.isFinite(v.bpm);

/** Calls at the given times: push the best (72 from `bestFrom`, a low window line) then view, as the page's tick does. */
function drive(times: number[], opts: { face?: (t: number) => FaceState; camera?: (t: number) => CameraState; bestFrom?: number; tier?: number | null; vouch?: boolean } = {}) {
	const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
	const rows: { t: number; v: V }[] = [];
	for (const [i, t] of times.entries()) {
		const best = t >= (opts.bestFrom ?? 5 * S) ? 72 : null;
		// As startDisplayTick does (F2): the camera's word for the step, before the push and the view.
		if (opts.vouch != null) d.noteCamera(t, opts.camera ? opts.camera(t) : "alive", opts.vouch && i > 0);
		// No tier: the best estimate alone (no number of its own); a tier: a number of that tier (low numbers wait for the forced points).
		d.push(t, opts.tier != null ? best : null, best != null && opts.tier != null ? opts.tier : null, best);
		rows.push({ t, v: d.view(t, opts.face ? opts.face(t) : true, opts.camera ? opts.camera(t) : "alive") as V });
	}
	return rows;
}
const firstAt = (rows: { t: number; v: V }[]) => rows.find((r) => shown(r.v))?.t ?? null;
const range = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

describe("G1: one clock, the camera's and the person's time, not the analysis's", () => {
	it("K1: steps of 3 s (a slow analysis), face true, camera alive, a best of 72 from 5 s: a number by 30.0 s, never before 25 s", () => {
		const first = firstAt(drive(range(0, 60 * S, 3 * S)));
		expect(first).not.toBeNull();
		expect(first!).toBeLessThanOrEqual(30 * S);
		expect(first!).toBeGreaterThanOrEqual(25 * S);
		expect(READING_CLOCK_HOLE_MS).toBe(10_000);
	});
	it("K2 (amended by F2, K13): camera stalled from 10 s to 40 s: no number inside, state paused; the clock counts 10 s of the stall, first number by 30.0 clock-s", () => {
		const camera = (t: number): CameraState => (t >= 10 * S && t < 40 * S ? "stalled" : "alive");
		const rows = drive(range(0, 90 * S, 250), { camera });
		const inside = rows.filter((r) => r.t >= 10 * S && r.t < 40 * S);
		expect(inside.every((r) => !shown(r.v) && r.v.state === "paused")).toBe(true);
		const first = firstAt(rows)!;
		// Clock seconds: 10 before the stall, READING_STALL_COUNTS_MS (10) of it, then from 40.
		expect(20 * S + first - 40 * S).toBeLessThanOrEqual(30 * S);
		expect(20 * S + first - 40 * S).toBeGreaterThanOrEqual(25 * S);
	});
	it("K3: face unknown all the way with a best: a number by 30.0 s, the view says faceKnown false; face false: never a number", () => {
		const rows = drive(range(0, 60 * S, 250), { face: () => "unknown" });
		const first = rows.find((r) => shown(r.v))!;
		expect(first.t).toBeLessThanOrEqual(30 * S);
		expect(first.v.faceKnown).toBe(false);
		const none = drive(range(0, 120 * S, 250), { face: () => false });
		expect(none.some((r) => shown(r.v))).toBe(false);
	});
	it("K4: jittered steps 0.35 to 0.65 s plus one 4 s stall every 20 s: first by 30.0 s, every new number 60.0 s or less apart", () => {
		let seed = 20261118;
		const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
		const times: number[] = [];
		for (let t = 0, nextStall = 20 * S; t <= 300 * S; ) {
			times.push(t);
			if (t >= nextStall) { t += 4 * S; nextStall += 20 * S; } else t += 350 + Math.round(300 * rnd());
		}
		const rows = drive(times, { tier: 2 });
		const first = firstAt(rows)!;
		expect(first).toBeLessThanOrEqual(30 * S);
		let lastAt: number | null = null, lastNew = first, longest = 0;
		for (const r of rows.filter((x) => x.t >= first)) {
			if (r.v.atMs != null && r.v.atMs !== lastAt) { longest = Math.max(longest, r.t - lastNew); lastNew = r.t; lastAt = r.v.atMs; }
		}
		longest = Math.max(longest, rows[rows.length - 1].t - lastNew);
		expect(longest).toBeLessThanOrEqual(60 * S);
	});
});

/** The wall times of each new number (a change of atMs on screen) and the longest wall gap between two, from the first on. */
function gaps(rows: { t: number; v: V }[]) {
	const first = firstAt(rows);
	let lastAt: number | null = null, lastNew = first ?? 0, longest = 0;
	const news: number[] = [];
	for (const r of rows.filter((x) => first != null && x.t >= first)) {
		if (shown(r.v) && r.v.atMs != null && r.v.atMs !== lastAt) { longest = Math.max(longest, r.t - lastNew); lastNew = r.t; lastAt = r.v.atMs; news.push(r.t); }
	}
	if (rows.length) longest = Math.max(longest, rows[rows.length - 1].t - lastNew);
	return { first, longest, news };
}

describe("F2: the clock stops only on the browser's word that the person's seconds did not happen", () => {
	it("K10: vouched steps of 12 s, a best of 72 from 5 s: a number at the first view at or after 30 s (red: every step a hole)", () => {
		const rows = drive(range(0, 120 * S, 12 * S), { vouch: true });
		expect(firstAt(rows)).toBe(36 * S);
	});
	it("K11: one step of 3600 s, not vouched: a return as today (the number becomes the last reading with its age)", () => {
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		for (const t of range(0, 40 * S, 250)) { d.push(t, null, null, 72); d.view(t, true, "alive"); }
		expect(shown(d.view(40 * S, true, "alive") as V)).toBe(true);
		const t = 40 * S + 3600 * S;
		d.push(t, null, null, null);
		const v = d.view(t, true, "alive") as V & { showAge?: boolean };
		expect(v.kind).toBe("last");
		expect(v.state).toBe("measuring");
		expect(v.showAge).toBe(true);
	});
	it("K12: alive 7 s then stalled 3 s, repeated, face unknown in the stall: first number by 30.0 s, every gap 60.0 s or less on the wall (red: 31.4 and 74.3 s)", () => {
		const stalled = (t: number) => t % (10 * S) >= 7 * S;
		const rows = drive(range(0, 300 * S, 250), { camera: (t) => (stalled(t) ? "stalled" : "alive"), face: (t) => (stalled(t) ? "unknown" : true) });
		const g = gaps(rows);
		expect(g.first).not.toBeNull();
		expect(g.first!).toBeLessThanOrEqual(30 * S);
		expect(g.longest).toBeLessThanOrEqual(60 * S);
		// No number is set inside a stall.
		expect(g.news.every((t) => !stalled(t))).toBe(true);
	});
	it("K13: a 30 s stall: 10 s of it counted, no number set inside it, state paused", () => {
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		let inside = true;
		for (const t of range(0, 60 * S, 250)) {
			const cam: CameraState = t > 5 * S && t <= 35 * S ? "stalled" : "alive";
			d.noteCamera(t, cam, false);
			d.push(t, null, null, 72);
			const v = d.view(t, true, cam) as V;
			if (cam === "stalled") inside &&= !shown(v) && v.state === "paused";
		}
		expect(inside).toBe(true);
		expect(READING_STALL_COUNTS_MS).toBe(10_000);
		// 5 s before, 10 s of the stall, 25 s after (less the first step back, which follows the old return rule after a long stall).
		expect(d.faceTimeMs()).toBeGreaterThanOrEqual(40 * S - 250);
		expect(d.faceTimeMs()).toBeLessThanOrEqual(40 * S);
	});
	it("the meter vouches a 12 s step with frames moving and the page visible; not with a visibilitychange between, a frame counter that stood, or the track muted", () => {
		let n = 0;
		const track = { readyState: "live", muted: false };
		const m = new CameraAliveMeter({ getVideoPlaybackQuality: () => ({ totalVideoFrames: n }) }, () => track, () => false);
		n = 10; m.state(0);
		n = 190; m.state(12 * S);
		expect(m.vouch(0, 12 * S)).toBe(true);
		n = 192; m.state(24 * S);
		expect(m.vouch(12 * S, 24 * S)).toBe(false);
		n = 400; document.dispatchEvent(new Event("visibilitychange")); m.state(36 * S);
		expect(m.vouch(24 * S, 36 * S)).toBe(false);
		n = 600; m.state(48 * S);
		expect(m.vouch(36 * S, 48 * S)).toBe(true);
		n = 800; track.muted = true; m.state(60 * S);
		expect(m.vouch(48 * S, 60 * S)).toBe(false);
		m.stop();
	});
	it("startDisplayTick passes the meter's vouch: 12 s between ticks with frames moving still gives the first number by the first tick at or after 30 s", () => {
		const timers: { at: number; fn: () => void }[] = [];
		let clock = 0, n = 1;
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		const m = new CameraAliveMeter({ getVideoPlaybackQuality: () => ({ totalVideoFrames: n }) }, () => null, () => false);
		const views: { t: number; v: V }[] = [];
		const tick = startDisplayTick({
			display: d, camera: (t) => m.state(t), vouch: (a, b) => m.vouch(a, b), face: () => true,
			beforeView: (t) => d.push(t, null, null, t >= 5 * S ? 72 : null),
			onView: (v, t) => views.push({ t, v: v as V }), now: () => clock, intervalMs: 12 * S,
			setTimer: (fn, ms) => { const e = { at: clock + Math.max(ms, 12 * S), fn }; timers.push(e); return e; },
			clearTimer: (h) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); },
		});
		while (clock < 60 * S && timers.length) { timers.sort((a, b) => a.at - b.at); const e = timers.shift()!; n += (e.at - clock) / 66; clock = e.at; e.fn(); }
		tick.stop(); m.stop();
		expect(views.find((r) => shown(r.v))?.t).toBe(36 * S);
	});
});

/** A 72 bpm tone in three face boxes at frame time `real` (s). */
const boxes = (realMs: number, amp = 0.25) => {
	const p = amp * Math.sin(2 * Math.PI * (72 / 60) * (realMs / 1000));
	const c = { r: 150 + 0.4 * p, g: 110 + p, b: 90 + 0.2 * p };
	return [c, c, c];
};

describe("G4: an estimate whenever the pixels change", () => {
	it("K5: frame times all equal (a stuck mediaTime), pixels changing, 15 fps: own clock within 5 s, a reading by 16 s (none without the switch)", () => {
		const h = new FrameHealth();
		const fixed = new PulseCheck();
		const raw = new PulseCheck();
		let switched: number | null = null;
		for (let k = 0; k * 1000 / 15 <= 16 * S; k++) {
			const now = (k * 1000) / 15;
			const t = h.time(1000, now);
			if (switched == null && h.check().clock === "own") switched = now;
			fixed.push(t, boxes(now));
			raw.push(1000, boxes(now));
		}
		expect(switched).not.toBeNull();
		expect(switched!).toBeLessThanOrEqual(5 * S);
		expect(fixed.readingWith(null)).not.toBeNull();
		expect(raw.readingWith(null)).toBeNull();
	});
	it("K6: mediaTime at 2x: own clock within 5 s; the 72 bpm tone reads 72 within 2 (about 36 without the switch)", () => {
		const h = new FrameHealth();
		const fixed = new PulseCheck();
		const raw = new PulseCheck();
		let switched: number | null = null;
		for (let k = 0; k * 1000 / 15 <= 40 * S; k++) {
			const now = (k * 1000) / 15;
			const t = h.time(2 * now, now);
			if (switched == null && h.check().clock === "own") switched = now;
			fixed.push(t, boxes(now));
			raw.push(2 * now, boxes(now));
		}
		expect(switched!).toBeLessThanOrEqual(5 * S);
		expect(h.check().clockRatio).toBeCloseTo(2, 1);
		expect(Math.abs((fixed.readingWith(null)?.bpm ?? 0) - 72)).toBeLessThanOrEqual(2);
		expect(Math.abs((raw.readingWith(null)?.bpm ?? 0) - 72)).toBeGreaterThan(10);
	});
	it("a steady mediaTime at 1x is never switched (a live camera keeps its own clock)", () => {
		const h = new FrameHealth();
		for (let k = 0; k <= 60 * 15; k++) { const now = (k * 1000) / 15; expect(h.time(now + 3.3 * Math.sin(k), now)).toBeCloseTo(now + 3.3 * Math.sin(k), 6); }
		expect(h.check().clock).toBe("frame");
	});
	it("K7: the unavailable backend (no WASM) with a modelled 72 bpm face: the check still reads, not null by 16 s", async () => {
		class Src implements FrameSource { onFrame: ((f: Frame) => void) | null = null; async start() {} async stop() {} }
		const processor = new RppgProcessor(createUnavailableBackend(), 15, 10);
		const check = new PulseCheck();
		const src = new Src();
		const runner = new DemoRunner(src, processor, { sampleRate: 15, requireFace: true, pulseChecker: check });
		await runner.start();
		let seed = 3;
		const w = 20, hgt = 20;
		for (let k = 0; k * 1000 / 15 <= 16 * S; k++) {
			const t = (k * 1000) / 15;
			const p = Math.sin(2 * Math.PI * (72 / 60) * (t / 1000));
			const data = new Uint8ClampedArray(w * hgt * 4);
			for (let i = 0; i < data.length; i += 4) {
				seed = (seed * 1664525 + 1013904223) >>> 0;
				const dz = seed / 2 ** 32 - 0.5;
				data[i] = 200 * (1 - 0.01 * p) + dz; data[i + 1] = 140 * (1 - 0.03 * p) + dz; data[i + 2] = 110 * (1 - 0.015 * p) + dz; data[i + 3] = 255;
			}
			src.onFrame?.({ data, width: w, height: hgt, timestampMs: t, roi: { x: 5, y: 5, w: 10, h: 10 }, rois: [{ x: 6, y: 3, w: 8, h: 5 }, { x: 3, y: 10, w: 6, h: 6 }, { x: 11, y: 10, w: 6, h: 6 }] });
		}
		expect(check.readingWith(processor.getMetrics().bpm ?? null)).not.toBeNull();
		await runner.stop();
	});
	it("K9: a bit-identical picture with detail for 3 s is stalled (not before); a picture with noise of 1 level is never stalled and gives a peak", () => {
		// S1c-SPEC F7: a flat picture (a covered lens) is never frozen, so the frozen picture here has detail (a gradient).
		const flat = new Uint8ClampedArray(64 * 48 * 4).map((_, i) => 40 + (((i >> 2) * 7) % 160));
		const h = new FrameHealth();
		let frozenAt: number | null = null;
		for (let k = 0; k <= 75; k++) { const now = (k * 1000) / 15; if (h.picture(now, flat) && frozenAt == null) frozenAt = now; }
		expect(frozenAt).not.toBeNull();
		expect(frozenAt!).toBeGreaterThanOrEqual(PICTURE_FROZEN_MS);
		expect(frozenAt!).toBeLessThanOrEqual(PICTURE_FROZEN_MS + 100);
		expect(h.check()).toMatchObject({ pictureFrozen: true, stalled: true });
		const n = new FrameHealth();
		const check = new PulseCheck();
		let seed = 7;
		for (let k = 0; k * 1000 / 15 <= 16 * S; k++) {
			const now = (k * 1000) / 15;
			const px = new Uint8ClampedArray(64 * 48 * 4);
			for (let i = 0; i < px.length; i++) { seed = (seed * 1103515245 + 12345) >>> 0; px[i] = 120 + ((seed >>> 16) & 1); }
			expect(n.picture(now, px)).toBe(false);
			const g = 110 + ((seed >>> 8) & 1);
			check.push(now, [{ r: 150, g, b: 90 }, { r: 150, g, b: 90 }, { r: 150, g, b: 90 }]);
		}
		expect(n.stalled()).toBe(false);
		expect(check.readingWith(null)).not.toBeNull();
	});
	it(`K9: reads that throw ${READ_FAILS_STALLED} times in a row are stalled; a good read clears it`, () => {
		const h = new FrameHealth();
		for (let i = 0; i < READ_FAILS_STALLED - 1; i++) h.readFailed();
		expect(h.stalled()).toBe(false);
		h.readFailed();
		expect(h.stalled()).toBe(true);
		h.picture(0, new Uint8ClampedArray([1, 2, 3, 255]));
		expect(h.stalled()).toBe(false);
	});
	it("K9 in the source: a camera repeating one frame stops passing frames after 3 s (the session's no-frames line), a stuck mediaTime is re-timed", async () => {
		let fill = 0;
		let changing = true;
		const ctx = {
			drawImage() {},
			getImageData(_x: number, _y: number, w: number, h: number) {
				const data = new Uint8ClampedArray(w * h * 4);
				if (changing) fill = (fill + 1) % 7;
				// F7: a picture with detail (a flat one is never frozen).
				for (let i = 0; i < data.length; i += 4) { data[i] = 150; data[i + 1] = 60 + (((i >> 2) * 5) % 120) + fill; data[i + 2] = 90; data[i + 3] = 255; }
				return { data } as ImageData;
			},
		};
		const orig = document.createElement.bind(document);
		document.createElement = ((tag: string) => (tag === "canvas" ? ({ width: 64, height: 48, getContext: () => ctx } as unknown as HTMLCanvasElement) : orig(tag))) as typeof document.createElement;
		try {
			let cb: ((now: number, meta: unknown) => void) | null = null;
			const video = { videoWidth: 64, videoHeight: 48, requestVideoFrameCallback: (f: typeof cb) => { cb = f; return 1; }, cancelVideoFrameCallback() {} } as unknown as HTMLVideoElement;
			const src = new MediaPipeFaceFrameSource(video, { detectForVideo: () => ({ faceLandmarks: [] }) } as never, 15);
			const frames: Frame[] = [];
			src.onFrame = (f) => frames.push(f);
			await src.start();
			for (let k = 0; k < 75; k++) cb!((k * 1000) / 15, { mediaTime: 1.0 });
			const times = frames.map((f) => f.timestampMs as number);
			expect(times[times.length - 1] - times[0]).toBeGreaterThan(4 * S);
			expect(src.getFrameHealth().clock).toBe("own");
			changing = false;
			const before = frames.length;
			for (let k = 75; k < 150; k++) cb!((k * 1000) / 15, { mediaTime: 1.0 });
			// The first 3 s of the repeated frame still pass (under the bar), none after.
			expect(frames.length - before).toBeLessThanOrEqual(46);
			expect(src.pictureStalled()).toBe(true);
			await src.stop();
		} finally {
			document.createElement = orig;
		}
	});
});

describe("G2: the tick from camera open, and the camera state from the browser", () => {
	it("the meter: presentedFrames moving is alive; still for over 2 s is stalled; ended, muted or hidden is off; a page restart is alive", () => {
		let presentedCb: ((n: number, m: { presentedFrames?: number }) => void) | null = null;
		const video = { requestVideoFrameCallback: (f: typeof presentedCb) => { presentedCb = f; return 1; } };
		const track: { readyState: string; muted: boolean } = { readyState: "live", muted: false };
		let hidden = false;
		const m = new CameraAliveMeter(video, () => track, () => hidden);
		presentedCb!(0, { presentedFrames: 1 });
		expect(m.state(0)).toBe("alive");
		presentedCb!(100, { presentedFrames: 2 });
		expect(m.state(1500)).toBe("alive");
		// S2 F19: the stall clock runs between views on time (every 250 ms here); a late view's gap is not counted.
		for (let t = 1750; t < 1500 + CAMERA_STALL_MS; t += 250) expect(m.state(t)).toBe("alive");
		expect(m.state(1500 + CAMERA_STALL_MS + 1)).toBe("stalled");
		m.restarting(true);
		expect(m.state(9000)).toBe("alive");
		m.restarting(false);
		track.muted = true;
		expect(m.state(9100)).toBe("off");
		track.muted = false; hidden = true;
		expect(m.state(9200)).toBe("off");
	});
	it("the meter falls back to totalVideoFrames, then currentTime; a frozen picture (pictureStalled) is stalled", () => {
		let n = 0;
		const q = new CameraAliveMeter({ getVideoPlaybackQuality: () => ({ totalVideoFrames: n }) }, () => null, () => false);
		n = 5; expect(q.state(0)).toBe("alive");
		for (let t = 250; t < 2500; t += 250) q.state(t);
		expect(q.state(2500)).toBe("stalled");
		n = 6; expect(q.state(2600)).toBe("alive");
		const v = { currentTime: 0 };
		let frozen = false;
		const c = new CameraAliveMeter(v, () => null, () => false, () => frozen);
		v.currentTime = 1; expect(c.state(0)).toBe("alive");
		frozen = true; expect(c.state(100)).toBe("stalled");
	});
	it("the tick views at once (before any model), every 250 ms, and once more exactly when a forced number falls due", () => {
		const timers: { at: number; fn: () => void }[] = [];
		let clock = 0;
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		const views: { t: number; v: V }[] = [];
		const tick = startDisplayTick({
			display: d,
			camera: () => "alive",
			face: () => "unknown",
			beforeView: (t) => d.push(t, null, null, t >= 5 * S ? 72 : null),
			onView: (v, t) => views.push({ t, v: v as V }),
			now: () => clock,
			intervalMs: 1000,
			setTimer: (fn, ms) => { const e = { at: clock + ms, fn }; timers.push(e); return e; },
			clearTimer: (h) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); },
		});
		expect(views[0].t).toBe(0);
		while (clock < 40 * S && timers.length) {
			timers.sort((a, b) => a.at - b.at);
			const e = timers.shift()!;
			clock = e.at;
			e.fn();
		}
		tick.stop();
		const first = views.find((r) => shown(r.v))!;
		// 1000 ms ticks with a 1.5 s margin would force at 29 s; the early tick forces at exactly 30 s less the margin.
		expect(first.t).toBeLessThanOrEqual(30 * S);
		expect(first.t % 1000).not.toBe(0);
		expect(first.v.faceKnown).toBe(false);
	});
});
