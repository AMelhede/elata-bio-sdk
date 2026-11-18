import { FrameHealth, FRAME_CLOCK_CHECK_MS, PICTURE_FROZEN_MS } from "../frameHealth";
import type { Frame } from "../frameSource";
import { MediaPipeFaceFrameSource } from "../mediaPipeFaceFrameSource";

// SPEC-UNIVERSAL G4, decided 2026-11-18 by DELIVER.md rule 5 ("a photo with a face shows a number"): a bit-identical picture is a
// stalled camera ONLY when the browser's frame counter has stopped as well; a still from a camera whose counter advances is
// alive. And the clock check runs on the track-feed path (a track frame's timestamp) by the same rules.

const S = 1000;

describe("G4: a frozen picture is stalled only with the frame counter stopped", () => {
	it("a bit-identical picture whose counter advances is never frozen; with the counter stopped it is, after 3 s", () => {
		const flat = new Uint8ClampedArray(64 * 48 * 4).fill(120);
		const moving = new FrameHealth();
		for (let k = 0; k <= 150; k++) expect(moving.picture((k * S) / 15, flat, k)).toBe(false);
		expect(moving.stalled()).toBe(false);
		const still = new FrameHealth();
		let frozenAt: number | null = null;
		for (let k = 0; k <= 150; k++) {
			const now = (k * S) / 15;
			// The counter advances for the first 2 s, then stops: frozen 3 s after its last move, not 3 s after the picture froze.
			if (still.picture(now, flat, Math.min(k, 30)) && frozenAt == null) frozenAt = now;
		}
		expect(frozenAt).not.toBeNull();
		expect(frozenAt!).toBeGreaterThanOrEqual(2 * S + PICTURE_FROZEN_MS);
		expect(frozenAt!).toBeLessThanOrEqual(2 * S + PICTURE_FROZEN_MS + 100);
		// No counter at all (an engine that gives none) counts as stopped: frozen as before.
		const none = new FrameHealth();
		let noneAt: number | null = null;
		for (let k = 0; k <= 75; k++) { const now = (k * S) / 15; if (none.picture(now, flat) && noneAt == null) noneAt = now; }
		expect(noneAt).not.toBeNull();
	});

	function fakeCanvas(still: () => boolean) {
		let fill = 0;
		const ctx = {
			drawImage() {},
			getImageData(_x: number, _y: number, w: number, h: number) {
				const data = new Uint8ClampedArray(w * h * 4);
				if (!still()) fill = (fill + 1) % 7;
				for (let i = 0; i < data.length; i += 4) { data[i] = 150; data[i + 1] = 100 + fill; data[i + 2] = 90; data[i + 3] = 255; }
				return { data } as ImageData;
			},
		};
		return ctx;
	}

	it("in the source: a virtual camera showing one still with presentedFrames advancing keeps passing frames; presentedFrames stuck stops them", async () => {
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
			still = true;
			for (let k = 0; k < 150; k++) cb!((k * S) / 15, { mediaTime: k / 15, presentedFrames: k + 1 });
			expect(frames.length).toBe(150);
			expect(src.pictureStalled()).toBe(false);
			const before = frames.length;
			for (let k = 150; k < 300; k++) cb!((k * S) / 15, { mediaTime: k / 15, presentedFrames: 150 });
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
