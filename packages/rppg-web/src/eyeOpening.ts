import type { FaceLandmarkPoint } from "./frameSource";

/**
 * Record-only (evidence repo SPEC-LIVE-1 T4): how open each eye is by the face mesh itself, the lid distance over the eye's
 * width, both measured in the head's own frame, so a head tilted back or turned does not change it. The landmarker's blink
 * score is biased by pitch (a face seen from below starts half shut, about 0.43 at -30 degrees); the mesh
 * is a 3D fit, so its lids can be read along the head's own up axis. No rule reads it; an app may record it beside the
 * blink score (LastBlendshapes.eyeOpen) so recordings can show whether it tells a blink at any angle.
 *
 * Head frame: x from the right eye's outer corner (33) to the left eye's outer corner (263); up from the chin (152) to the
 * top of the forehead (10), made square to x. Lids: left eye 386 over 374, corners 263 and 362; right eye 159 over 145,
 * corners 33 and 133 (MediaPipe face mesh indices; "left" is the person's own left). Landmarks are normalised (x by width,
 * y by height, z on x's scale), so they are put back in pixels first.
 */
export const EYE_MESH = {
	left: { upper: 386, lower: 374, outer: 263, inner: 362 },
	right: { upper: 159, lower: 145, outer: 33, inner: 133 },
	axisX: [33, 263] as const,
	axisUp: [152, 10] as const,
};

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V): V | null => {
	const n = Math.sqrt(dot(a, a));
	return n > 0 && Number.isFinite(n) ? [a[0] / n, a[1] / n, a[2] / n] : null;
};

/** [left, right] eye opening (lid distance over eye width, about 0.3 open and under 0.1 shut), or null without a full mesh. */
export function eyeOpening(
	landmarks: readonly FaceLandmarkPoint[] | null | undefined,
	width: number,
	height: number,
): [number, number] | null {
	if (!landmarks || landmarks.length < 388 || !(width > 0) || !(height > 0)) return null;
	const p = (i: number): V => {
		const q = landmarks[i];
		return [q.x * width, q.y * height, (q.z ?? 0) * width];
	};
	const x = unit(sub(p(EYE_MESH.axisX[1]), p(EYE_MESH.axisX[0])));
	const up0 = sub(p(EYE_MESH.axisUp[1]), p(EYE_MESH.axisUp[0]));
	if (!x) return null;
	const k = dot(up0, x);
	const up = unit([up0[0] - k * x[0], up0[1] - k * x[1], up0[2] - k * x[2]]);
	if (!up) return null;
	const one = (e: { upper: number; lower: number; outer: number; inner: number }) => {
		const w = Math.abs(dot(sub(p(e.outer), p(e.inner)), x));
		return w > 0 ? Math.abs(dot(sub(p(e.upper), p(e.lower)), up)) / w : Number.NaN;
	};
	const l = one(EYE_MESH.left), r = one(EYE_MESH.right);
	return Number.isFinite(l) && Number.isFinite(r) ? [l, r] : null;
}
