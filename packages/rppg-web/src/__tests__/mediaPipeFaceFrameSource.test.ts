import { HD_ANALYSIS_SIZE, MAX_ANALYSIS_WIDTH, MediaPipeFaceFrameSource, analysisScale, analysisSize } from '../mediaPipeFaceFrameSource';
import { Frame } from '../frameSource';
import { computeFusionSubRois } from '../faceRoiOverlay';
import type { FaceLandmarkerLike, FaceLandmarkerResult } from '../mediapipeLoader';

class FakeCtx {
  private data: Uint8ClampedArray;
  width: number;
  height: number;
  constructor(width: number, height: number, fillValue = 128) {
    this.width = width;
    this.height = height;
    const n = width * height * 4;
    this.data = new Uint8ClampedArray(n);
    for (let i = 0; i < n; i += 4) {
      this.data[i] = 0;
      this.data[i + 1] = fillValue;
      this.data[i + 2] = 0;
      this.data[i + 3] = 255;
    }
  }
  drawImage() {}
  getImageData(_x: number, _y: number, w: number, h: number) {
    return { data: this.data.slice(0, w * h * 4) } as ImageData;
  }
}

class FakeCanvas {
  width: number;
  height: number;
  private ctx: FakeCtx;
  constructor(w: number, h: number, fillValue = 128) {
    this.width = w;
    this.height = h;
    this.ctx = new FakeCtx(w, h, fillValue);
  }
  getContext(_name: string) {
    return this.ctx as unknown as CanvasRenderingContext2D;
  }
}

class FakeVideo {
  videoWidth: number;
  videoHeight: number;
  constructor(w: number, h: number) { this.videoWidth = w; this.videoHeight = h; }
}

function setupCanvasMock(w: number, h: number) {
  const origCreate = document.createElement.bind(document);
  document.createElement = ((tag: string) =>
    tag === 'canvas'
      ? (new FakeCanvas(w, h) as unknown as HTMLCanvasElement)
      : origCreate(tag)) as any;
  return () => { document.createElement = origCreate; };
}

type Lm = { x: number; y: number };

/** Build a FaceLandmarker mock that returns the given landmarks/blendshapes on each detect. */
function fakeLandmarker(
  results: Array<{ landmarks?: Lm[]; blendshapes?: { categoryName: string; score: number }[] }>,
): FaceLandmarkerLike & { detectForVideo: jest.Mock } {
  let i = 0;
  const detectForVideo = jest.fn((): FaceLandmarkerResult => {
    const r = results[Math.min(i, results.length - 1)];
    i += 1;
    return {
      faceLandmarks: r.landmarks ? [r.landmarks] : [],
      faceBlendshapes: r.blendshapes ? [{ categories: r.blendshapes }] : undefined,
    };
  });
  return { detectForVideo } as any;
}

test('MediaPipeFaceFrameSource computes ROI from landmarks and emits frame with roi', async () => {
  const restore = setupCanvasMock(200, 100);
  const video = new FakeVideo(200, 100) as unknown as HTMLVideoElement;
  const landmarks = [
    { x: 0.45, y: 0.4 },
    { x: 0.55, y: 0.4 },
    { x: 0.5, y: 0.5 },
  ];
  const src = new MediaPipeFaceFrameSource(video, fakeLandmarker([{ landmarks }]), 30);
  const frames: Frame[] = [];
  src.onFrame = (f) => frames.push(f);
  await src.start(); // setTimeout-path: first tick runs synchronously
  await src.stop();

  expect(frames.length).toBeGreaterThan(0);
  const roi = frames[0].roi!;
  expect(roi).toBeDefined();
  expect(roi.x).toBeGreaterThan(30);
  expect(roi.y).toBeGreaterThan(20);
  expect(roi.w).toBeGreaterThan(10);
  expect(roi.h).toBeGreaterThan(10);
  restore();
});

describe('MediaPipeFaceFrameSource edge cases', () => {
  test('no landmarks detected still emits a frame without roi', async () => {
    const restore = setupCanvasMock(200, 100);
    const video = new FakeVideo(200, 100) as unknown as HTMLVideoElement;
    const src = new MediaPipeFaceFrameSource(video, fakeLandmarker([{}]), 30);
    const frames: Frame[] = [];
    src.onFrame = (f) => frames.push(f);
    await src.start();
    await src.stop();

    expect(frames.length).toBeGreaterThan(0);
    expect(frames[0].roi).toBeUndefined();
    restore();
  });

  test('emits blendshapes when the landmarker provides them', async () => {
    const restore = setupCanvasMock(200, 100);
    const video = new FakeVideo(200, 100) as unknown as HTMLVideoElement;
    const landmarks = [
      { x: 0.45, y: 0.4 },
      { x: 0.55, y: 0.4 },
      { x: 0.5, y: 0.5 },
    ];
    const blendshapes = [
      { categoryName: 'mouthSmileLeft', score: 0.8 },
      { categoryName: 'mouthSmileRight', score: 0.8 },
    ];
    const src = new MediaPipeFaceFrameSource(video, fakeLandmarker([{ landmarks, blendshapes }]), 30);
    const frames: Frame[] = [];
    src.onFrame = (f) => frames.push(f);
    await src.start();
    await src.stop();

    expect(frames[0].blendshapes).toBeDefined();
    expect(frames[0].blendshapes!.length).toBe(2);
    expect(frames[0].blendshapes![0].categoryName).toBe('mouthSmileLeft');
    expect(frames[0].landmarks).toBeDefined();
    restore();
  });

  test('emits sub-ROIs (forehead + cheeks) when landmarks present', async () => {
    const restore = setupCanvasMock(400, 400);
    const video = new FakeVideo(400, 400) as unknown as HTMLVideoElement;
    const landmarks = [
      { x: 0.3, y: 0.3 },
      { x: 0.7, y: 0.3 },
      { x: 0.3, y: 0.7 },
      { x: 0.7, y: 0.7 },
      { x: 0.5, y: 0.5 },
    ];
    const src = new MediaPipeFaceFrameSource(video, fakeLandmarker([{ landmarks }]), 30);
    const frames: Frame[] = [];
    src.onFrame = (f) => frames.push(f);
    await src.start();
    await src.stop();

    expect(frames.length).toBeGreaterThan(0);
    const frame = frames[0];
    expect(frame.rois).toBeDefined();
    expect(frame.rois!.length).toBe(3);
    for (const roi of frame.rois!) {
      expect(roi.x).toBeGreaterThanOrEqual(0);
      expect(roi.y).toBeGreaterThanOrEqual(0);
      expect(roi.w).toBeGreaterThanOrEqual(1);
      expect(roi.h).toBeGreaterThanOrEqual(1);
      expect(Number.isInteger(roi.x)).toBe(true);
      expect(Number.isInteger(roi.y)).toBe(true);
    }
    restore();
  });

  test('sampled sub-ROIs match the shared overlay geometry (drawn == sampled)', async () => {
    const restore = setupCanvasMock(400, 400);
    const video = new FakeVideo(400, 400) as unknown as HTMLVideoElement;
    const landmarks = [
      { x: 0.3, y: 0.25 },
      { x: 0.7, y: 0.25 },
      { x: 0.3, y: 0.75 },
      { x: 0.7, y: 0.75 },
      { x: 0.5, y: 0.5 },
    ];
    const src = new MediaPipeFaceFrameSource(video, fakeLandmarker([{ landmarks }]), 30);
    const frames: Frame[] = [];
    src.onFrame = (f) => frames.push(f);
    await src.start();
    await src.stop();

    // The frame source must populate frame.rois from the same geometry the
    // overlay draws, so there is a single source of truth for ROI placement.
    const expected = computeFusionSubRois(landmarks, 400, 400);
    expect(frames[0].rois).toEqual(expected);
    restore();
  });

  test('ROI smoothing across multiple frames converges rather than jumping', async () => {
    const restore = setupCanvasMock(200, 200);
    const video = new FakeVideo(200, 200) as unknown as HTMLVideoElement;
    let vfcCb: any = null;
    (video as any).requestVideoFrameCallback = jest.fn((cb: any) => { vfcCb = cb; return 1; });
    (video as any).cancelVideoFrameCallback = jest.fn();

    const baseLandmarks = [
      { x: 0.4, y: 0.4 },
      { x: 0.6, y: 0.4 },
      { x: 0.5, y: 0.6 },
    ];
    const shiftedLandmarks = baseLandmarks.map((l) => ({ x: l.x + 0.01, y: l.y + 0.01 }));
    const src = new MediaPipeFaceFrameSource(
      video,
      fakeLandmarker([{ landmarks: baseLandmarks }, { landmarks: shiftedLandmarks }]),
      30,
    );
    const frames: Frame[] = [];
    src.onFrame = (f) => frames.push(f);
    await src.start();

    vfcCb(1, { mediaTime: 0 });
    vfcCb(2, { mediaTime: 0 });

    await src.stop();
    expect(frames.length).toBeGreaterThanOrEqual(2);
    const dx = Math.abs(frames[1].roi!.x - frames[0].roi!.x);
    expect(dx).toBeLessThan(20);
    restore();
  });

  test('uses now when mediaTime is 0 (live stream)', async () => {
    const restore = setupCanvasMock(200, 100);
    const video = new FakeVideo(200, 100) as unknown as HTMLVideoElement;
    let vfcCb: any = null;
    (video as any).requestVideoFrameCallback = jest.fn((cb: any) => { vfcCb = cb; return 1; });
    (video as any).cancelVideoFrameCallback = jest.fn();

    const src = new MediaPipeFaceFrameSource(video, fakeLandmarker([{}]), 30);
    const frames: Frame[] = [];
    src.onFrame = (f) => frames.push(f);
    await src.start();

    vfcCb(12345, { mediaTime: 0 });

    await src.stop();
    expect(frames.length).toBe(1);
    expect(frames[0].timestampMs).toBe(12345);
    restore();
  });

  test('uses mediaTime when non-zero (video file playback)', async () => {
    const restore = setupCanvasMock(200, 100);
    const video = new FakeVideo(200, 100) as unknown as HTMLVideoElement;
    let vfcCb: any = null;
    (video as any).requestVideoFrameCallback = jest.fn((cb: any) => { vfcCb = cb; return 1; });
    (video as any).cancelVideoFrameCallback = jest.fn();

    const src = new MediaPipeFaceFrameSource(video, fakeLandmarker([{}]), 30);
    const frames: Frame[] = [];
    src.onFrame = (f) => frames.push(f);
    await src.start();

    vfcCb(99999, { mediaTime: 2.0 });

    await src.stop();
    expect(frames.length).toBe(1);
    expect(frames[0].timestampMs).toBe(2000);
    restore();
  });

  test('uses requestVideoFrameCallback when available', async () => {
    const restore = setupCanvasMock(200, 100);
    const video = new FakeVideo(200, 100) as unknown as HTMLVideoElement;
    let vfcCallback: any = null;
    (video as any).requestVideoFrameCallback = jest.fn((cb: any) => { vfcCallback = cb; return 42; });
    (video as any).cancelVideoFrameCallback = jest.fn();

    const src = new MediaPipeFaceFrameSource(video, fakeLandmarker([{}]), 30);
    const frames: Frame[] = [];
    src.onFrame = (f) => frames.push(f);
    await src.start();

    expect((video as any).requestVideoFrameCallback).toHaveBeenCalled();
    if (vfcCallback) vfcCallback(performance.now(), { mediaTime: 0.5 });

    await src.stop();
    expect((video as any).cancelVideoFrameCallback).toHaveBeenCalled();
    restore();
  });

  test('falls back to setTimeout when requestVideoFrameCallback unavailable', async () => {
    jest.useFakeTimers();
    const restore = setupCanvasMock(200, 100);
    const video = new FakeVideo(200, 100) as unknown as HTMLVideoElement;
    const landmarker = fakeLandmarker([{}]);
    const src = new MediaPipeFaceFrameSource(video, landmarker, 30);
    const frames: Frame[] = [];
    src.onFrame = (f) => frames.push(f);
    await src.start();

    jest.advanceTimersByTime(100);
    expect(landmarker.detectForVideo).toHaveBeenCalled();

    await src.stop();
    restore();
    jest.useRealTimers();
  });

  test('the timer fallback stamps frames on the same clock as requestVideoFrameCallback (performance.now)', async () => {
    // Without requestVideoFrameCallback (Safari before 15.4, Firefox before 132) the fallback stamped frames with
    // Date.now() (about 1.7e12 ms) while every other clock is performance.now(): in a browser the page froze.
    jest.useFakeTimers({ now: 1_760_000_000_000 });
    const restore = setupCanvasMock(200, 100);
    const video = new FakeVideo(200, 100) as unknown as HTMLVideoElement;
    const landmarker = fakeLandmarker([{}]);
    const src = new MediaPipeFaceFrameSource(video, landmarker, 30);
    const frames: Frame[] = [];
    src.onFrame = (f) => frames.push(f);
    await src.start();
    jest.advanceTimersByTime(100);
    await src.stop();
    restore();
    const perf = performance.now();
    jest.useRealTimers();
    expect(frames.length).toBeGreaterThan(0);
    for (const f of frames) expect(Math.abs((f.timestampMs ?? NaN) - perf)).toBeLessThan(1000);
    for (const call of (landmarker.detectForVideo as jest.Mock).mock.calls) expect(Math.abs(call[1] - perf)).toBeLessThan(1000);
  });
  test('the timer fallback reads a 7.5 fps camera once per presented frame, not once per tick', async () => {
    // frameAdvance.ts: under the 30 Hz timer each 7.5 fps frame was read 4 times, runs heldFrames takes for an encoder.
    jest.useFakeTimers();
    const restore = setupCanvasMock(200, 100);
    const video = new FakeVideo(200, 100) as any; let presented = 0; video.getVideoPlaybackQuality = () => ({ totalVideoFrames: presented });
    const landmarker = fakeLandmarker([{}]);
    const src = new MediaPipeFaceFrameSource(video as HTMLVideoElement, landmarker, 30);
    await src.start();
    for (let i = 0; i < 40; i++) { if (i % 4 === 0) presented++; jest.advanceTimersByTime(1000 / 30); }
    const reads = (landmarker.detectForVideo as jest.Mock).mock.calls.length;
    await src.stop(); restore(); jest.useRealTimers();
    expect(reads).toBeGreaterThanOrEqual(9); expect(reads).toBeLessThanOrEqual(11);
  });

  /**
   * A hand clock for the timer path: performance.now() and setTimeout run on it, and each read (detectForVideo) costs
   * `workMs` on the clock, as a real read does. Returns the clock time of every read, the pause after each tick, and the
   * frames the camera presented.
   */
  async function timerReads(opts: { fps: number; workMs: number; runMs: number; counted?: boolean; cameraFps?: number }) {
    let now = 1000;
    const queue: Array<{ at: number; fn: () => void }> = [];
    const delays: number[] = [];
    const perf = jest.spyOn(performance, 'now').mockImplementation(() => now);
    const realSetTimeout = globalThis.setTimeout;
    (globalThis as any).setTimeout = (fn: () => void, ms?: number) => {
      delays.push(ms ?? 0);
      queue.push({ at: now + (ms ?? 0), fn });
      return queue.length as any;
    };
    const restore = setupCanvasMock(200, 100);
    const video = new FakeVideo(200, 100) as any;
    const t0 = now;
    // The camera presents a frame every 1000 / cameraFps ms, its phase 7 ms off the first tick.
    const presented = () => Math.max(0, Math.floor((now - t0 - 7) / (1000 / (opts.cameraFps ?? opts.fps))) + 1);
    if (opts.counted) video.getVideoPlaybackQuality = () => ({ totalVideoFrames: presented() });
    const reads: number[] = [];
    const frameOfRead: number[] = [];
    const landmarker = {
      detectForVideo: jest.fn(() => {
        reads.push(now);
        frameOfRead.push(presented());
        now += opts.workMs;
        return { faceLandmarks: [] };
      }),
    } as any;
    const src = new MediaPipeFaceFrameSource(video as HTMLVideoElement, landmarker, opts.fps);
    try {
      await src.start();
      while (queue.length) {
        queue.sort((a, b) => a.at - b.at);
        const next = queue.shift()!;
        if (next.at > t0 + opts.runMs) break;
        now = Math.max(now, next.at);
        next.fn();
      }
      await src.stop();
    } finally {
      (globalThis as any).setTimeout = realSetTimeout;
      perf.mockRestore();
      restore();
    }
    const gaps = reads.slice(1).map((r, i) => r - reads[i]);
    const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
    return { reads, gaps, median, delays, frameOfRead, presented: presented() };
  }

  test('the timer fallback reads once per camera period after the work, not a full period after it', async () => {
    // A 7.5 fps camera and 29 ms of work per read: the read period is the camera's 133 ms. Sleeping a full period after
    // the work made it 162 ms (7 fps: 172 ms, 5.8 fps), under the pulse check's 6 fps floor, so the check never had a rate.
    const at75 = await timerReads({ fps: 7.5, workMs: 29, runMs: 10_000 });
    expect(at75.median).toBeCloseTo(1000 / 7.5, 0);
    expect(at75.reads.length).toBeGreaterThanOrEqual(74);
    const at7 = await timerReads({ fps: 7, workMs: 29, runMs: 10_000 });
    expect(at7.median).toBeCloseTo(1000 / 7, 0);
    expect(1000 / at7.median).toBeGreaterThanOrEqual(6.9);
    // Counted frames (getVideoPlaybackQuality): each presented frame is read once, none skipped, none read twice.
    const counted = await timerReads({ fps: 7.5, workMs: 29, runMs: 10_000, counted: true });
    expect(new Set(counted.frameOfRead).size).toBe(counted.frameOfRead.length);
    expect(counted.reads.length).toBeGreaterThanOrEqual(counted.presented - 1);
  });

  test('the timer fallback never reads faster than the camera period (no frame read twice)', async () => {
    // The 2026-11-08 failure (frameAdvance.ts): a frame read several times was taken for an encoder's held picture.
    // With no work the pause is the whole period; with no frame counter every read is still a period apart.
    for (const workMs of [0, 1, 29, 100]) {
      const r = await timerReads({ fps: 7.5, workMs, runMs: 5_000 });
      for (const g of r.gaps) expect(g).toBeGreaterThanOrEqual(1000 / 7.5 - 1e-6);
      expect(r.reads.length).toBeLessThanOrEqual(Math.floor(5_000 / (1000 / 7.5)) + 1);
    }
    // Work longer than the period: the next read comes 4 ms after the work ends, never at once and never a period late.
    const slow = await timerReads({ fps: 30, workMs: 50, runMs: 2_000 });
    for (const g of slow.gaps) expect(g).toBeCloseTo(54, 6);
    for (const d of slow.delays) expect(d).toBeGreaterThanOrEqual(4);
    // A 30 fps camera read under a 30 Hz timer with a counter: no frame is read twice.
    const thirty = await timerReads({ fps: 30, workMs: 20, runMs: 3_000, counted: true });
    expect(new Set(thirty.frameOfRead).size).toBe(thirty.frameOfRead.length);
  });
});

describe('MediaPipeFaceFrameSource analysis width', () => {
  const lm = [
    { x: 0.45, y: 0.4 },
    { x: 0.55, y: 0.4 },
    { x: 0.5, y: 0.5 },
  ];
  const canvasFor = (w: number, h: number) => {
    const restore = setupCanvasMock(w, h);
    const video = new FakeVideo(w, h) as unknown as HTMLVideoElement;
    const landmarker = fakeLandmarker([{ landmarks: lm }]);
    const src = new MediaPipeFaceFrameSource(video, landmarker, 30);
    (src as any).detectAndEmit(1000, { mediaTime: 0.001 });
    const canvas = (src as any).canvas;
    const finderRead = landmarker.detectForVideo.mock.calls[0][0];
    restore();
    return { size: [canvas.width, canvas.height], finderReadsCanvas: finderRead === canvas };
  };

  test('a camera below HD is read at 640 wide at most, and the face finder reads that image', () => {
    expect(canvasFor(960, 720)).toEqual({ size: [640, 480], finderReadsCanvas: true });
    expect(canvasFor(640, 480)).toEqual({ size: [640, 480], finderReadsCanvas: true });
    expect(canvasFor(1279, 720).size).toEqual([640, 360]);
  });

  test('an HD camera is read at full size, upright too, and a larger one with its long side at 1280', () => {
    expect(canvasFor(1280, 720)).toEqual({ size: [1280, 720], finderReadsCanvas: true });
    expect(canvasFor(720, 1280)).toEqual({ size: [720, 1280], finderReadsCanvas: true });
    expect(canvasFor(1280, 960).size).toEqual([1280, 960]);
    expect(canvasFor(1920, 1080).size).toEqual([1280, 720]);
    expect(canvasFor(1080, 1920).size).toEqual([720, 1280]);
  });

  test('the scale follows the camera size, not the device', () => {
    expect(analysisScale(1280, 720)).toBe(1);
    expect(analysisScale(1920, 1080)).toBeCloseTo(HD_ANALYSIS_SIZE / 1920);
    expect(analysisScale(960, 720)).toBeCloseTo(MAX_ANALYSIS_WIDTH / 960);
    expect(analysisSize(480, 640)).toEqual({ width: 480, height: 640 });
    expect(analysisSize(320, 240)).toEqual({ width: 320, height: 240 });
  });
});

describe('MediaPipeFaceFrameSource face finder', () => {
  const lm = [
    { x: 0.45, y: 0.4 },
    { x: 0.55, y: 0.4 },
    { x: 0.5, y: 0.5 },
  ];
  const drive = (src: MediaPipeFaceFrameSource, frames: number, stepMs: number, startMs = 1000) => {
    for (let i = 0; i < frames; i++) (src as any).detectAndEmit(startMs + i * stepMs, { mediaTime: (startMs + i * stepMs) / 1000 });
  };

  test('is asked on every frame with landmarkEveryOther off', () => {
    const restore = setupCanvasMock(640, 480);
    const video = new FakeVideo(640, 480) as unknown as HTMLVideoElement;
    const landmarker = fakeLandmarker([{ landmarks: lm }]);
    const src = new MediaPipeFaceFrameSource(video, landmarker, 30);
    src.landmarkEveryOther = false;
    drive(src, 30, 1000 / 30);
    expect(landmarker.detectForVideo).toHaveBeenCalledTimes(30);
    restore();
  });
});

// Landmark reuse (speed): the face finder is most of a frame's cost, so it runs on every third frame and the
// frames between reuse its landmarks; the pixels are still read on every frame, so the check gets every camera frame.
describe('MediaPipeFaceFrameSource landmarkEveryOther', () => {
  const landmarks = [
    { x: 0.45, y: 0.4 },
    { x: 0.55, y: 0.4 },
    { x: 0.5, y: 0.5 },
  ];
  const blendshapes = [{ categoryName: 'eyeBlinkLeft', score: 0.1 }];
  const run = (opts: { landmarkEveryOther?: boolean; stillReuse?: boolean } | undefined, results: any[], times: number[]) => {
    const restore = setupCanvasMock(200, 100);
    const video = new FakeVideo(200, 100) as unknown as HTMLVideoElement;
    const lm = fakeLandmarker(results);
    const src = new MediaPipeFaceFrameSource(video, lm, 30);
    src.landmarkEveryOther = opts?.landmarkEveryOther ?? true;
    src.stillReuse = opts?.stillReuse ?? false;
    const frames: Frame[] = [];
    src.onFrame = (f) => frames.push(f);
    for (const t of times) (src as any).detectAndEmit(t, null);
    restore();
    return { frames, calls: lm.detectForVideo.mock.calls.length };
  };
  const ten = Array.from({ length: 10 }, (_, i) => i * 33.3);

  // A face that moves 5% of its width between finder runs: never "still", so the finder keeps to every third frame.
  const moving = Array.from({ length: 12 }, (_, i) => ({ landmarks: landmarks.map((p) => ({ x: p.x + 0.005 * i, y: p.y })), blendshapes }));

  test('finds a moving face on every third frame and emits every frame with its regions', () => {
    const { frames, calls } = run(undefined, moving, ten);
    expect(calls).toBe(4);
    expect(frames.length).toBe(10);
    for (const f of frames) {
      expect(f.landmarks).toBeDefined();
      expect(f.roi).toBeDefined();
    }
    // Blink scores only from frames the finder ran on, never copied.
    expect(frames.filter((f) => f.blendshapes).length).toBe(4);
  });

  test('with landmarkEveryOther off the face finder runs on every frame', () => {
    expect(run({ landmarkEveryOther: false }, [{ landmarks, blendshapes }], ten).calls).toBe(10);
  });

  test('never reuses a frame without a face, nor landmarks older than LANDMARK_REUSE_MAX_MS (150 ms)', () => {
    const noFace = run(undefined, [{}], ten);
    expect(noFace.calls).toBe(10);
    const slow = run(undefined, moving, [0, 160, 320, 480]);
    expect(slow.calls).toBe(4);
  });

  test('a still face is reused for longer only while still reuse is on', () => {
    // 75 frames at 30 a second (2.5 s), a still face. Still reuse off: every third frame, as for a moving face.
    const frames75 = Array.from({ length: 75 }, (_, i) => i * 33.3);
    expect(run(undefined, [{ landmarks }], frames75).calls).toBe(25);
    // On: found at 0 and 3 (still from then), then every sixth frame.
    expect(run({ stillReuse: true }, [{ landmarks, blendshapes }], ten).calls).toBe(3);
  });
});

describe('the frame canvas is made for reading back', () => {
  // Every frame is drawn and then read with getImageData. On a GPU-backed canvas (phones, laptops with a GPU) each read
  // is a GPU-to-CPU copy; willReadFrequently keeps the canvas in memory the CPU reads (on Chromium with a GPU-backed canvas,
  // more frames a second than without). mediaPipeFrameSource already asks for it.
  test('the 2D context is asked for with willReadFrequently: true', () => {
    const asked: unknown[] = [];
    const origCreate = document.createElement.bind(document);
    document.createElement = ((tag: string) => {
      if (tag !== 'canvas') return origCreate(tag);
      const c = new FakeCanvas(64, 48);
      const get = c.getContext.bind(c);
      (c as unknown as { getContext: (n: string, o?: unknown) => unknown }).getContext = (n: string, o?: unknown) => { asked.push(o); return get(n); };
      return c as unknown as HTMLCanvasElement;
    }) as typeof document.createElement;
    try {
      new MediaPipeFaceFrameSource(new FakeVideo(64, 48) as unknown as HTMLVideoElement, fakeLandmarker([{}]));
    } finally { document.createElement = origCreate; }
    expect(asked).toEqual([{ willReadFrequently: true }]);
  });
});
