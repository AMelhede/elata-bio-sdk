import type { FaceRoiName } from "./roiProfile";

export type ROI = { x: number; y: number; w: number; h: number };

export type FaceLandmarkPoint = { x: number; y: number; z?: number };

/** ARKit-style blendshape coefficient, as emitted by MediaPipe FaceLandmarker. */
export type FrameBlendshape = { categoryName: string; score: number };

export type Frame = {
	// RGBA pixel data as a flat Uint8ClampedArray or number[] with length = width*height*4
	data: Uint8ClampedArray | number[];
	width: number;
	height: number;
	roi?: ROI;
	rois?: ROI[];
	namedRois?: Partial<Record<FaceRoiName, ROI>>;
	timestampMs?: number;
	/** Normalized face mesh landmarks (0..1), when a FaceLandmarker is active. */
	landmarks?: FaceLandmarkPoint[];
	/** Face blendshape coefficients (valence/arousal input), when available. */
	blendshapes?: FrameBlendshape[];
	/**
	 * F5 (S1c-SPEC M5): what a face finder that looked at THIS picture said: true a face, false no face, null no finder answered
	 * this frame (landmarks reused, an answer older than its keep time, the assumed box, a finder that threw, a frame taken
	 * without a finder call). Left out by a source that does not say: the frame's box stands for the answer (a box, a face).
	 */
	faceAnswer?: boolean | null;
	/**
	 * S1d F11: with a no-face answer, the time (this frame clock) a finder ladder's verified "gone" began: the first unverified
	 * none a second finder has since agreed with (FinderLadder.faceGoneFromMs). The runner counts the face gone from then.
	 */
	faceGoneFromMs?: number | null;
};

export interface FrameSource {
	onFrame: ((frame: Frame) => void) | null;
	start(): Promise<void>;
	stop(): Promise<void>;
}

export type FrameSourceErrorCode = "capture_failed" | "face_mesh_failed";

export type FrameSourceError = {
	code: FrameSourceErrorCode;
	stage: "capture" | "face_mesh";
	message: string;
	timestampMs: number;
	cause?: unknown;
};

export interface FrameSourceWithErrors extends FrameSource {
	onError: ((error: FrameSourceError) => void) | null;
	getLastError(): FrameSourceError | null;
}

// A small helper to compute average green channel in a rectangular ROI
export function averageGreenInROI(
	frame: Frame,
	x: number,
	y: number,
	w: number,
	h: number,
): number {
	const data = frame.data;
	const width = frame.width;
	let sum = 0;
	let count = 0;
	for (let row = y; row < y + h; row++) {
		for (let col = x; col < x + w; col++) {
			const idx = (row * width + col) * 4;
			const g = (data as any)[idx + 1];
			sum += g;
			count++;
		}
	}
	// normalize 0..1
	return count === 0 ? 0 : sum / count / 255.0;
}

export function averageRgbInROI(
	frame: Frame,
	x: number,
	y: number,
	w: number,
	h: number,
): { r: number; g: number; b: number } {
	const data = frame.data;
	const width = frame.width;
	let sumR = 0;
	let sumG = 0;
	let sumB = 0;
	let count = 0;
	for (let row = y; row < y + h; row++) {
		for (let col = x; col < x + w; col++) {
			const idx = (row * width + col) * 4;
			sumR += (data as any)[idx + 0];
			sumG += (data as any)[idx + 1];
			sumB += (data as any)[idx + 2];
			count++;
		}
	}
	if (count === 0) return { r: 0, g: 0, b: 0 };
	return {
		r: sumR / count / 255.0,
		g: sumG / count / 255.0,
		b: sumB / count / 255.0,
	};
}

// Compute average green channel using a simple skin mask (YCbCr thresholds).
export function averageGreenInROIWithSkinMask(
	frame: Frame,
	x: number,
	y: number,
	w: number,
	h: number,
): number {
	return averageGreenInROIWithSkinMaskStats(frame, x, y, w, h).intensity;
}

export function averageGreenInROIWithSkinMaskStats(
	frame: Frame,
	x: number,
	y: number,
	w: number,
	h: number,
): { intensity: number; skinRatio: number } {
	const data = frame.data;
	const width = frame.width;
	let sum = 0;
	let count = 0;
	let skinCount = 0;
	for (let row = y; row < y + h; row++) {
		for (let col = x; col < x + w; col++) {
			const idx = (row * width + col) * 4;
			const r = (data as any)[idx + 0];
			const g = (data as any)[idx + 1];
			const b = (data as any)[idx + 2];
			// ITU-R BT.601 conversion to Cb/Cr (approx)
			const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
			const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
			const isSkin = cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
			if (isSkin) {
				sum += g;
				skinCount++;
			}
			count++;
		}
	}
	const skinRatio = count > 0 ? skinCount / count : 0;
	const minSkinRatio = count > 0 ? Math.max(0.1, 10 / count) : 0.1;
	if (skinCount < Math.max(10, Math.floor(count * 0.1))) {
		// Not enough skin-like pixels; fall back to unmasked average.
		return {
			intensity: averageGreenInROI(frame, x, y, w, h),
			skinRatio: Math.max(skinRatio, minSkinRatio),
		};
	}
	return { intensity: sum / skinCount / 255.0, skinRatio };
}

/**
 * Mean RGB (0..1) of the pixels in a box that do NOT look like skin (the same YCbCr skin test
 * as averageRgbInROIWithSkinMaskStats), or null when fewer than 10% of them qualify. For a
 * patch that must be wall: a face edge or an ear drifting into it carries the person's pulse.
 */
export function averageRgbInROINonSkin(
	frame: Frame,
	x: number,
	y: number,
	w: number,
	h: number,
): { r: number; g: number; b: number } | null {
	const m = averageRgbInROINonSkinCounted(frame, x, y, w, h);
	return m ? { r: m.r, g: m.g, b: m.b } : null;
}

/** averageRgbInROINonSkin, with `n`, how many pixels it averaged (for the recording's wall diagnostics). */
export function averageRgbInROINonSkinCounted(
	frame: Frame,
	x: number,
	y: number,
	w: number,
	h: number,
): { r: number; g: number; b: number; n: number } | null {
	const data = frame.data;
	const width = frame.width;
	let sumR = 0;
	let sumG = 0;
	let sumB = 0;
	let n = 0;
	let count = 0;
	for (let row = y; row < y + h; row++) {
		for (let col = x; col < x + w; col++) {
			const idx = (row * width + col) * 4;
			const r = (data as any)[idx + 0];
			const g = (data as any)[idx + 1];
			const b = (data as any)[idx + 2];
			const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
			const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
			count++;
			if (cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173) continue;
			sumR += r;
			sumG += g;
			sumB += b;
			n++;
		}
	}
	if (n < Math.max(10, count * 0.1)) return null;
	return { r: sumR / n / 255, g: sumG / n / 255, b: sumB / n / 255, n };
}

/**
 * Rule skinFallback (pulseCheck): below this share of a box or patch passing the fixed YCbCr skin test, the box or patch
 * is read from ALL its pixels. The face mesh has already placed it on the face, so a test that rejects most of it is
 * rejecting this camera's or this light's skin colour, not hair (evsave TRIED FB2a, 2026-11-10: kept 0-5% on a Mac's
 * Safari and Chrome, 0% on one Windows laptop's forehead, 12-57% on Firefox, 71-100% everywhere else; in the lab, where the
 * test keeps about 100%, "skin pixels unless half are rejected" equals today's line to 0.0 dB on all 3 cameras).
 * Without the rule the share is 0.1, as before.
 */
export const SKIN_FALLBACK_SHARE = 0.5;

export function averageRgbInROIWithSkinMaskStats(
	frame: Frame,
	x: number,
	y: number,
	w: number,
	h: number,
	/** Below this share of skin-test pixels the box is read from all its pixels (SKIN_FALLBACK_SHARE with rule skinFallback). */
	fallbackShare = 0.1,
): { r: number; g: number; b: number; skinRatio: number; clipRatio: number } {
	const data = frame.data;
	const width = frame.width;
	let sumR = 0;
	let sumG = 0;
	let sumB = 0;
	let count = 0;
	let skinCount = 0;
	let clipCount = 0;
	for (let row = y; row < y + h; row++) {
		for (let col = x; col < x + w; col++) {
			const idx = (row * width + col) * 4;
			const r = (data as any)[idx + 0];
			const g = (data as any)[idx + 1];
			const b = (data as any)[idx + 2];
			if (r < 5 || g < 5 || b < 5 || r > 250 || g > 250 || b > 250) {
				clipCount++;
			}
			const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
			const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
			const isSkin = cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
			if (isSkin) {
				sumR += r;
				sumG += g;
				sumB += b;
				skinCount++;
			}
			count++;
		}
	}
	const skinRatio = count > 0 ? skinCount / count : 0;
	const clipRatio = count > 0 ? clipCount / count : 0;
	const minSkinRatio = count > 0 ? Math.max(0.1, 10 / count) : 0.1;
	if (skinCount < Math.max(10, Math.floor(count * Math.max(0.1, fallbackShare)))) {
		const rgb = averageRgbInROI(frame, x, y, w, h);
		return { ...rgb, skinRatio: Math.max(skinRatio, minSkinRatio), clipRatio };
	}
	if (skinCount === 0) return { r: 0, g: 0, b: 0, skinRatio, clipRatio };
	return {
		r: sumR / skinCount / 255.0,
		g: sumG / skinCount / 255.0,
		b: sumB / skinCount / 255.0,
		skinRatio,
		clipRatio,
	};
}
