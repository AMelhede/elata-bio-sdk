/**
 * Small-face zoom for the face finder.
 *
 * Mechanism: the face finder's own reach. MediaPipe's FaceLandmarker finds a face with BlazeFace short-range,
 * which scales the whole frame to 128x128 before it looks, so a face is found only when it is about 15 px or more at
 * that input: about 75 px in a 640 wide frame, about 150 px in a 1280 wide one (measured in automated browser tests: a
 * 40 px face in a 640 frame is never found, 75 to 85 px is found). The landmark model that follows works on a crop around the face at its own
 * size, so a small face, once placed, is tracked. This wrapper gives the detector a closer look when it finds nothing:
 * after ZOOM_AFTER_MS of whole-frame misses (the clock starts at the first miss and stops at any whole-frame face, so a
 * face found whole at any call cadence never sees a window), every other call shows the finder one window of half the frame's
 * width and height (2x: the face is twice its size at the detector's input), the centre first, then the four
 * quadrants. When a window finds a face, the finder keeps reading that window (its own tracking works in the window),
 * the window follows the face, and the landmarks are mapped back to the whole frame. A face that grows past
 * ZOOM_OUT_FACE of the window, touches its edge, or is lost sends the finder back to the whole frame.
 *
 * Which finders: only one that answers for the picture it is handed, in the same call (the SDK's own MediaPipe landmarker).
 * A finder that answers late, with the result of an earlier call's picture (the no-WebGL BoxFinder, which runs its model
 * asynchronously), cannot be zoomed: whole frames and windows alternate, so a whole-frame answer would be read as a window's and
 * placed at half size in the wrong place. Such a finder says so (`answersLate: true`) and the zoom stays off for it; a finder
 * an app passes in is zoomed only when the app asks (`smallFaceZoomFor`).
 *
 * Physics, not a device switch: the trigger is the face's size at the detector's input (no face found), the same on
 * every camera, resolution and browser; no constant names a camera, device or person. Calls per frame are unchanged
 * (one finder call per frame, whole frame and window alternating while no face is found), so it costs no CPU.
 */
import type { FaceLandmarkerLike, FaceLandmarkerPoint, FaceLandmarkerResult } from "./mediapipeLoader";

/** No face in the whole frame for this long: start trying the zoom windows. */
export const ZOOM_AFTER_MS = 2000;
/** Window size as a share of the frame's width and height (0.5: a 2x zoom). */
export const ZOOM_WINDOW = 0.5;
/** A face wider than this share of its window is read in the whole frame (the finder finds it there unaided). */
export const ZOOM_OUT_FACE = 0.4;
/** A face whose landmarks come this close to the window's edge (share of the window) is not taken from the window. */
export const ZOOM_EDGE = 0.02;
/** The window is moved onto the face when the face's centre is further than this share of the window from its centre. */
export const ZOOM_RECENTRE = 0.2;

export type ZoomWindow = { x: number; y: number; w: number; h: number };

type Img = HTMLCanvasElement | HTMLVideoElement;

/** The windows tried in turn while no face is found: centre, then the four quadrants (they cover the frame). */
export function zoomWindows(w: number, h: number, share = ZOOM_WINDOW): ZoomWindow[] {
	const ww = Math.max(1, Math.round(w * share)), wh = Math.max(1, Math.round(h * share));
	const cx = Math.round((w - ww) / 2), cy = Math.round((h - wh) / 2);
	return [
		{ x: cx, y: cy, w: ww, h: wh },
		{ x: 0, y: 0, w: ww, h: wh },
		{ x: w - ww, y: 0, w: ww, h: wh },
		{ x: 0, y: h - wh, w: ww, h: wh },
		{ x: w - ww, y: h - wh, w: ww, h: wh },
	];
}

/** Draws a window of an image into a canvas of the window's own size (no upscale: the finder resizes it). */
export type CropFn = (image: Img, win: ZoomWindow) => HTMLCanvasElement;

function defaultCrop(): CropFn {
	let canvas: HTMLCanvasElement | null = null;
	let ctx: CanvasRenderingContext2D | null = null;
	return (image, win) => {
		if (!canvas) {
			canvas = document.createElement("canvas");
			ctx = canvas.getContext("2d", { willReadFrequently: false });
		}
		if (canvas.width !== win.w || canvas.height !== win.h) {
			canvas.width = win.w;
			canvas.height = win.h;
		}
		ctx?.drawImage(image as CanvasImageSource, win.x, win.y, win.w, win.h, 0, 0, win.w, win.h);
		return canvas;
	};
}

function bounds(lm: readonly FaceLandmarkerPoint[]): { x0: number; x1: number; y0: number; y1: number } {
	let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
	for (const p of lm) {
		if (p.x < x0) x0 = p.x;
		if (p.x > x1) x1 = p.x;
		if (p.y < y0) y0 = p.y;
		if (p.y > y1) y1 = p.y;
	}
	return { x0, x1, y0, y1 };
}

/**
 * Whether a session zooms its face finder. The SDK's own landmarker: on unless the app sets `smallFaceZoom: false`. The no-WebGL
 * box finder: never (it answers late). A finder the app passes in: only with `smallFaceZoom: true` (the SDK cannot tell whether
 * it answers for the picture it is handed).
 */
export function smallFaceZoomFor(o: { option?: boolean; finder?: "landmarks" | "box"; appFinder: boolean }): boolean {
	if (o.finder === "box") return false;
	if (o.appFinder) return o.option === true;
	return o.option !== false;
}

/** A finder that answers with an earlier call's picture (BoxFinder): never zoomed. */
function answersLate(f: FaceLandmarkerLike): boolean {
	return (f as { answersLate?: unknown }).answersLate === true;
}

const EMPTY: FaceLandmarkerResult = { faceLandmarks: [] };

export class ZoomFinder implements FaceLandmarkerLike {
	/** The window being read (a face was found in it), or null: the whole frame. */
	public window: ZoomWindow | null = null;
	/** Calls answered from a window: 0 proves the zoom never engaged (the session's diagnostics carry it as `zoomedCalls`). */
	public zoomedCalls = 0;
	/** Time of the first whole-frame miss since the last whole-frame face, or null (the last whole-frame call found a face). */
	private missSince: number | null = null;
	/** The frame size the window was chosen in: a new size drops the window. */
	private size = "";
	private turn = 0;
	private nextWindow = 0;
	/** A window that lost its face (or moved onto it) is tried again first. */
	private retry: ZoomWindow | null = null;

	constructor(
		private inner: FaceLandmarkerLike,
		private crop: CropFn = defaultCrop(),
		public enabled = true,
	) {}

	detectForVideo(image: Img, timestampMs: number): FaceLandmarkerResult {
		if (!this.enabled || answersLate(this.inner)) return this.inner.detectForVideo(image, timestampMs);
		// The finder is always handed the frame source's canvas (a video's width is its attribute, 0: never a window).
		const w = (image as HTMLCanvasElement).width, h = (image as HTMLCanvasElement).height;
		if (`${w}x${h}` !== this.size) {
			this.size = `${w}x${h}`;
			this.window = this.retry = null;
		}
		if (this.window) return this.fromWindow(image, timestampMs, this.window, w, h);

		// The whole frame on every call until ZOOM_AFTER_MS of whole-frame misses, then every other call.
		const tryWindow = w > 0 && h > 0 && this.missSince != null && timestampMs - this.missSince >= ZOOM_AFTER_MS && this.turn++ % 2 === 1;
		if (!tryWindow) {
			const result = this.inner.detectForVideo(image, timestampMs);
			if (result?.faceLandmarks?.[0]?.length) this.missSince = null;
			else if (this.missSince == null) this.missSince = timestampMs;
			return result;
		}
		let win = this.retry;
		this.retry = null;
		if (!win || win.x + win.w > w || win.y + win.h > h) {
			const wins = zoomWindows(w, h);
			win = wins[this.nextWindow % wins.length];
			this.nextWindow = (this.nextWindow + 1) % wins.length;
		}
		return this.fromWindow(image, timestampMs, win, w, h);
	}

	/** Reads one window; a face kept there is mapped to the whole frame, anything else is no face. */
	private fromWindow(image: Img, ts: number, win: ZoomWindow, w: number, h: number): FaceLandmarkerResult {
		const result = this.inner.detectForVideo(this.crop(image, win) as unknown as HTMLCanvasElement, ts);
		const lm = result?.faceLandmarks?.[0];
		if (!lm || !lm.length) {
			if (this.window) this.retry = win;
			this.window = null;
			return EMPTY;
		}
		const b = bounds(lm);
		if (
			b.x1 - b.x0 > ZOOM_OUT_FACE ||
			b.x0 < ZOOM_EDGE || b.y0 < ZOOM_EDGE || b.x1 > 1 - ZOOM_EDGE || b.y1 > 1 - ZOOM_EDGE
		) {
			// Big enough for the whole frame, or cut by the window's edge: the whole frame reads it.
			this.window = null;
			this.retry = null;
			this.nextWindow = 0;
			this.missSince = null;
			return EMPTY;
		}
		this.zoomedCalls += 1;
		const mapped = lm.map((p) => ({
			x: (win.x + p.x * win.w) / w,
			y: (win.y + p.y * win.h) / h,
			...(typeof p.z === "number" ? { z: (p.z * win.w) / w } : {}),
		}));
		// Keep the window; move it onto the face when the face has drifted from its centre (clamped to the frame).
		const fx = win.x + ((b.x0 + b.x1) / 2) * win.w, fy = win.y + ((b.y0 + b.y1) / 2) * win.h;
		let next = win;
		if (Math.abs(fx - (win.x + win.w / 2)) > ZOOM_RECENTRE * win.w || Math.abs(fy - (win.y + win.h / 2)) > ZOOM_RECENTRE * win.h) {
			next = {
				x: Math.round(Math.min(Math.max(fx - win.w / 2, 0), w - win.w)),
				y: Math.round(Math.min(Math.max(fy - win.h / 2, 0), h - win.h)),
				w: win.w,
				h: win.h,
			};
		}
		this.window = next;
		return { ...result, faceLandmarks: [mapped] };
	}
}
