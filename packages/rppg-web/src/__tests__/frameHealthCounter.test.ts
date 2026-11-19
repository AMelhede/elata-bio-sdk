import { FrameHealth, FRAME_CLOCK_CHECK_MS, PICTURE_FLAT_LEVELS, PICTURE_FROZEN_MS } from "../frameHealth";
import type { Frame } from "../frameSource";
import { MediaPipeFaceFrameSource } from "../mediaPipeFaceFrameSource";

// S1c-SPEC F7 (2026-11-19, owner item 1), replacing the counter rule of 2026-11-18: a live sensor has shot and read noise, so a
// picture with detail never repeats bit for bit; 3 s and 3 frames of exact matches are a stopped camera whatever the frame
// counter does (u-frozen@20 read on with the counter moving). A flat picture (a covered lens, a black frame) is never frozen:
// the finder says "No face". The clock check still runs on the track-feed path.

const S = 1000;

/** A 64x48 picture with detail (a gradient), plus `noise` levels of change per frame when asked. */
function detail(k = 0, noise = 0): Uint8ClampedArray {
	const d = new Uint8ClampedArray(64 * 48 * 4);
	for (let i = 0; i < 64 * 48; i++) {
		const g = 40 + ((i * 7) % 160) + (noise && (i + k) % 3 === 0 ? noise : 0);
		d[i * 4] = g; d[i * 4 + 1] = g; d[i * 4 + 2] = g; d[i * 4 + 3] = 255;
	}
	return d;
}

describe("F7: a bit-identical picture with detail is frozen, whatever the frame counter does", () => {
	it("a bit-identical picture with detail and a moving counter is frozen at 3 s (red on 1d229fa: never frozen)", () => {
		const still = detail();
		const h = new FrameHealth();
		let frozenAt: number | null = null;
		for (let k = 0; k <= 90; k++) {
			const now = (k * S) / 15;
			if (h.picture(now, still, k) && frozenAt == null) frozenAt = now;
		}
		expect(frozenAt).not.toBeNull();
		expect(frozenAt!).toBeGreaterThanOrEqual(PICTURE_FROZEN_MS);
		expect(frozenAt!).toBeLessThanOrEqual(PICTURE_FROZEN_MS + 100);
		expect(h.stalled()).toBe(true);
		// No counter at all: the same.
		const none = new FrameHealth();
		let noneAt: number | null = null;
		for (let k = 0; k <= 75; k++) { const now = (k * S) / 15; if (none.picture(now, still) && noneAt == null) noneAt = now; }
		expect(noneAt).not.toBeNull();
	});

	it("noise of 1 level (a real sensor on a still scene) is never frozen", () => {
		const h = new FrameHealth();
		for (let k = 0; k <= 150; k++) expect(h.picture((k * S) / 15, detail(k, 1), null)).toBe(false);
		expect(h.stalled()).toBe(false);
	});

	it("identical all-black frames (a covered lens) are never frozen; a picture within PICTURE_FLAT_LEVELS neither", () => {
		const black = new Uint8ClampedArray(64 * 48 * 4);
		const h = new FrameHealth();
		for (let k = 0; k <= 150; k++) expect(h.picture((k * S) / 15, black, k)).toBe(false);
		const nearFlat = new Uint8ClampedArray(64 * 48 * 4).map((_, i) => (i % 4 === 1 ? 120 + ((i >> 2) % (PICTURE_FLAT_LEVELS + 1)) : 120));
		const h2 = new FrameHealth();
		for (let k = 0; k <= 150; k++) expect(h2.picture((k * S) / 15, nearFlat, k)).toBe(false);
		expect(PICTURE_FLAT_LEVELS).toBe(2);
	});

	function fakeCanvas(still: () => boolean) {
		let fill = 0;
		const ctx = {
			drawImage() {},
			getImageData(_x: number, _y: number, w: number, h: number) {
				const data = new Uint8ClampedArray(w * h * 4);
				if (!still()) fill = (fill + 1) % 7;
				for (let i = 0; i < data.length; i += 4) { const g = 60 + (((i >> 2) * 5) % 120) + fill; data[i] = 150; data[i + 1] = g; data[i + 2] = 90; data[i + 3] = 255; }
				return { data } as ImageData;
			},
		};
		return ctx;
	}

	it("in the source: a still with detail stops passing frames within 3 s even with presentedFrames advancing", async () => {
		let still = false;
		const ctx = fakeCanvas(() => still);
		const orig = document.createElement.bind(document);
		document.createElement = ((tag: string) => (tag === "canvas" ? ({ width: 64, height: 48, getContext: () => ctx } as unknown as HTMLCanvasElement) : orig(tag))) as typeof document.createElement;
		try {
			let cb: ((now: number, meta: unknown) => void) | null = null;
			const video = { videoWidth: 64, videoHeight: 48, requestVideoFrameCallback: (f: typeof cb) => { cb = f; return 1; }, cancelVideoFrameCallback() {} } as unknown as HTMLVideoElement;
			const src = new MediaPipeFaceFrameSource(video, { detectForVideo: () => ({ faceLandmarks: [] }) } as never, 15);
			const frames: Frame[] = [];
			src.onFrame = (f) => frames.push(f);
			await src.start();
			for (let k = 0; k < 150; k++) cb!((k * S) / 15, { mediaTime: k / 15, presentedFrames: k + 1 });
			expect(frames.length).toBe(150);
			expect(src.pictureStalled()).toBe(false);
			still = true;
			const before = frames.length;
			for (let k = 150; k < 300; k++) cb!((k * S) / 15, { mediaTime: k / 15, presentedFrames: k + 1 });
			expect(frames.length - before).toBeLessThanOrEqual(46);
			expect(src.pictureStalled()).toBe(true);
			await src.stop();
		} finally {
			document.createElement = orig;
		}
	});

	it("the track-feed path gets the clock check: a stuck track timestamp is re-timed on the callback's own clock", async () => {
		const ctx = fakeCanvas(() => false);
		const orig = document.createElement.bind(document);
		document.createElement = ((tag: string) => (tag === "canvas" ? ({ width: 64, height: 48, getContext: () => ctx } as unknown as HTMLCanvasElement) : orig(tag))) as typeof document.createElement;
		try {
			const video = { videoWidth: 64, videoHeight: 48 } as unknown as HTMLVideoElement;
			const src = new MediaPipeFaceFrameSource(video, { detectForVideo: () => ({ faceLandmarks: [] }) } as never, 15);
			const frames: Frame[] = [];
			src.onFrame = (f) => frames.push(f);
			const emit = (src as unknown as { detectAndEmit: (now: number, m: unknown, f: unknown) => void }).detectAndEmit.bind(src);
			// The track's timestamp stands still (microseconds): every frame the same time.
			for (let k = 0; k < 120; k++) emit((k * S) / 15, null, { displayWidth: 64, displayHeight: 48, timestamp: 5_000_000 });
			const ts = frames.map((f) => f.timestampMs as number);
			expect(ts[ts.length - 1] - ts[0]).toBeGreaterThan(6 * S);
			for (let i = 1; i < ts.length; i++) expect(ts[i]).toBeGreaterThanOrEqual(ts[i - 1]);
			// A track clock at twice real time is caught by the ratio check within FRAME_CLOCK_CHECK_MS.
			const src2 = new MediaPipeFaceFrameSource(video, { detectForVideo: () => ({ faceLandmarks: [] }) } as never, 15);
			const f2: Frame[] = [];
			src2.onFrame = (f) => f2.push(f);
			const emit2 = (src2 as unknown as { detectAndEmit: (now: number, m: unknown, f: unknown) => void }).detectAndEmit.bind(src2);
			for (let k = 0; k < 180; k++) emit2((k * S) / 15, null, { displayWidth: 64, displayHeight: 48, timestamp: ((k * S * 2) / 15) * 1000 });
			const t2 = f2.map((f) => f.timestampMs as number);
			// After the switch the times run at real speed: the last 3 s of frames span about 3 s, not 6.
			const tail = t2.slice(-45);
			expect(tail[tail.length - 1] - tail[0]).toBeLessThan(3.5 * S);
			expect(FRAME_CLOCK_CHECK_MS).toBe(5000);
		} finally {
			document.createElement = orig;
		}
	});
});
