/**
 * A face finder that needs no WebGL, used only when the browser gives no WebGL context (webglProbe.ts).
 *
 * UltraFace RFB-320 (MIT) on onnxruntime-web 1.31.1 wasm (MIT), one thread, runs on the CPU: in headless Firefox with
 * no WebGL it boxed every face of the probe set and no frame without a face, at about 32 ms a frame on 2 cores.
 *
 * It gives a box, no landmarks. The session takes it through FaceLandmarkerLike, and every region (forehead, cheeks,
 * the wall beside the face) is placed on the 5th to 95th percentile box of the points it is handed (roiProfile.ts
 * percentileBounds, pulseCheck.ts wallPatchFromLandmarks). The four corners of the finder's box have exactly that box
 * as their percentile box, so the session's own region geometry runs on the box. Whatever needs a real mesh (blink
 * scores, head position, the face patches, the forehead pool) sees too few points and stays off by its own guards.
 *
 * A face is in view only while the finder returns a box: no box in the newest result, or no result for
 * BOX_MAX_AGE_MS, hands the session no face, so it withholds as it does with the landmarker.
 *
 * The runtime and the model load from the page's own origin (DEFAULT_NOWEBGL_ASSET_BASE, filled by the
 * elata-rppg-assets command), only on this path. Frames never leave the device.
 */
import type { FaceLandmarkerLike, FaceLandmarkerResult } from "./mediapipeLoader";

/** Where the no-WebGL face finder's files are read from by default: a folder on the page's own origin. */
export const DEFAULT_NOWEBGL_ASSET_BASE = "/elata-rppg/nowebgl";
/** The files in that folder: the runtime's module, its wasm worker module and binary, and the model. */
export const NOWEBGL_FILES = ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm", "ultraface-rfb-320.onnx"] as const;

/** UltraFace RFB-320 input size. */
export const BOX_IN_W = 320;
export const BOX_IN_H = 240;
/** Face score a box needs (the probe's threshold: no frame without a face boxed, every face found). */
export const BOX_SCORE_MIN = 0.7;
/** The finder runs at most this often (10 a second; about 32 ms a call on 2 cores, a third of one core). */
export const BOX_EVERY_MS = 100;
/** The oldest box still handed to the session, ms (as the session's limit for a worker's landmarks). */
export const BOX_MAX_AGE_MS = 300;

export type FaceBox = { x0: number; y0: number; x1: number; y1: number; score: number };

/** RGBA pixels at BOX_IN_W x BOX_IN_H to the model's input: planar RGB, (v - 127) / 128. */
export function ultraFaceInput(rgba: ArrayLike<number>, w = BOX_IN_W, h = BOX_IN_H): Float32Array {
	const n = w * h;
	const out = new Float32Array(3 * n);
	for (let i = 0; i < n; i++) {
		out[i] = (rgba[i * 4] - 127) / 128;
		out[n + i] = (rgba[i * 4 + 1] - 127) / 128;
		out[2 * n + i] = (rgba[i * 4 + 2] - 127) / 128;
	}
	return out;
}

/**
 * The best face box from the model's outputs (scores [1, N, 2] background/face, boxes [1, N, 4] x0 y0 x1 y1 in 0..1),
 * or null when no anchor reaches BOX_SCORE_MIN. One face is tracked, so the top box is the answer.
 */
export function bestBox(scores: ArrayLike<number>, boxes: ArrayLike<number>, min = BOX_SCORE_MIN): FaceBox | null {
	let best = -1;
	let bestScore = min;
	const n = Math.floor(scores.length / 2);
	for (let i = 0; i < n; i++) {
		const s = scores[i * 2 + 1];
		if (s >= bestScore) {
			bestScore = s;
			best = i;
		}
	}
	if (best < 0) return null;
	const c = (v: number) => Math.min(1, Math.max(0, v));
	const x0 = c(boxes[best * 4]);
	const y0 = c(boxes[best * 4 + 1]);
	const x1 = c(boxes[best * 4 + 2]);
	const y1 = c(boxes[best * 4 + 3]);
	if (!(x1 > x0) || !(y1 > y0)) return null;
	return { x0, y0, x1, y1, score: bestScore };
}

/** The box as a face finder result: its four corners, whose percentile box is the box itself. */
export function boxResult(box: FaceBox | null): FaceLandmarkerResult {
	if (!box) return { faceLandmarks: [] };
	return {
		faceLandmarks: [
			[
				{ x: box.x0, y: box.y0 },
				{ x: box.x1, y: box.y0 },
				{ x: box.x0, y: box.y1 },
				{ x: box.x1, y: box.y1 },
			],
		],
	};
}

/** What runs the model: RGBA at BOX_IN_W x BOX_IN_H in, the best box (or null) out. */
export type BoxModel = (rgba: Uint8ClampedArray) => Promise<FaceBox | null>;
/** Reads the picture handed over, scaled to BOX_IN_W x BOX_IN_H, as RGBA; null when it cannot. */
export type PixelReader = (image: unknown) => Uint8ClampedArray | null;

/**
 * The session's synchronous detectForVideo over an asynchronous model: each call starts a run when none is going and
 * BOX_EVERY_MS has passed, and answers with the newest finished result while it is at most BOX_MAX_AGE_MS old.
 */
export class BoxFinder implements FaceLandmarkerLike {
	/** Answers with the newest finished run, started by an earlier call's picture: the small-face zoom stays off (zoomFinder.ts). */
	readonly answersLate = true;
	private busy = false;
	private startedAt = Number.NEGATIVE_INFINITY;
	private last: { box: FaceBox | null; atMs: number } | null = null;
	private closed = false;

	constructor(
		private readonly model: BoxModel,
		private readonly read: PixelReader,
		private readonly now: () => number = () => performance.now(),
	) {}

	detectForVideo(image: unknown): FaceLandmarkerResult {
		const t = this.now();
		if (!this.closed && !this.busy && t - this.startedAt >= BOX_EVERY_MS) {
			const px = this.read(image);
			if (px) {
				this.busy = true;
				this.startedAt = t;
				this.model(px)
					.then((box) => {
						this.last = { box, atMs: t };
					})
					.catch(() => {
						this.last = { box: null, atMs: t };
					})
					.finally(() => {
						this.busy = false;
					});
			}
		}
		const fresh = this.last && t - this.last.atMs <= BOX_MAX_AGE_MS ? this.last.box : null;
		return boxResult(fresh);
	}

	close(): void {
		this.closed = true;
	}
}

/** A canvas-backed PixelReader (browser only). */
function canvasReader(): PixelReader {
	const c = document.createElement("canvas");
	c.width = BOX_IN_W;
	c.height = BOX_IN_H;
	const ctx = c.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | null;
	return (image) => {
		if (!ctx) return null;
		try {
			ctx.drawImage(image as CanvasImageSource, 0, 0, BOX_IN_W, BOX_IN_H);
			return ctx.getImageData(0, 0, BOX_IN_W, BOX_IN_H).data;
		} catch {
			return null;
		}
	};
}

/** The folder URL the files load from, absolute and ending in "/": `assetBase` (default DEFAULT_NOWEBGL_ASSET_BASE) against the page. */
export function noWebglAssetDir(
	assetBase: string = DEFAULT_NOWEBGL_ASSET_BASE,
	pageUrl: string | undefined = typeof location !== "undefined" ? location.href : undefined,
): string {
	const trimmed = assetBase.replace(/\/+$/, "");
	try {
		return `${pageUrl ? new URL(trimmed, pageUrl).href : trimmed}/`;
	} catch {
		return `${trimmed}/`;
	}
}

/**
 * Loads onnxruntime-web (wasm, one thread) and the model from `assetBase` and returns the finder. Browser only; the
 * session calls it only when the probe finds no WebGL. Throws when either cannot load.
 */
export async function loadBoxFinder(options: { assetBase?: string } = {}): Promise<BoxFinder> {
	const dir = noWebglAssetDir(options.assetBase);
	type Ort = {
		env: { logLevel?: string; wasm: { wasmPaths?: string; numThreads?: number; proxy?: boolean } };
		Tensor: new (type: "float32", data: Float32Array, dims: number[]) => unknown;
		InferenceSession: {
			create(
				url: string,
				o: unknown,
			): Promise<{ inputNames: string[]; run(feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number> }>> }>;
		};
	};
	const ort = (await import(/* @vite-ignore */ /* webpackIgnore: true */ `${dir}${NOWEBGL_FILES[0]}`)) as Ort;
	ort.env.logLevel = "error";
	ort.env.wasm.wasmPaths = dir;
	ort.env.wasm.numThreads = 1;
	ort.env.wasm.proxy = false;
	const s = await ort.InferenceSession.create(`${dir}${NOWEBGL_FILES[3]}`, { executionProviders: ["wasm"], logSeverityLevel: 3 });
	const input = s.inputNames[0];
	const model: BoxModel = async (rgba) => {
		const x = new ort.Tensor("float32", ultraFaceInput(rgba), [1, 3, BOX_IN_H, BOX_IN_W]);
		const o = await s.run({ [input]: x });
		return bestBox(o.scores.data, o.boxes.data);
	};
	return new BoxFinder(model, canvasReader());
}
