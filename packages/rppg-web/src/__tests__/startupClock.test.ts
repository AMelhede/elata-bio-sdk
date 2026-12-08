// The face clock's origin when the device is still starting. Measured cause (two findings on stored automated browser runs of
// the 1.0.0 candidate, forced first numbers 30.5 to 33.4 s after the camera's first frame, each set at 28.7 to 29.0 s of face
// time): the face clock started 1.0 to 3.4 s after the first frame, because (1) before the first analysed frame
// RppgSession.cameraState() is "off" and an "off" call ended the faceFrom start-up credit unpaid, and (2) a display wired by
// hand with no faceFrom call credited nothing of the start-up at all. The start-up (engine and face finder loading, the first
// detection) is the device's wait, not the person's: with or without faceFrom, the first number is on screen by 30.0 s after
// the display's origin, never before 25 s of it, and a person who only arrives late still gets no number before 24 s of
// their own face time.
export {};
import { PulseDisplay, type PulseDisplayView } from "../pulseDisplay";

const BY_MS = 30_000;
const NOT_BEFORE_MS = 25_000;

function hasNumber(v: PulseDisplayView): boolean {
	return v.kind !== "measuring" && Number.isFinite((v as { bpm?: number }).bpm);
}

/**
 * A page call every `stepMs` from t = 0: the camera "off" (no analysed frame yet) until `liveAt`, then alive; the finder's first
 * "face" at `faceAt`. `from`: the first frame passed to faceFrom, or none (a display wired by hand).
 */
function firstNumber(liveAt: number, faceAt: number, from: number | null, stepMs = 400): number | null {
	const d = new PulseDisplay();
	if (from != null) d.faceFrom(from);
	for (let t = 0; t < 70_000; t += stepMs) {
		const live = t >= liveAt;
		const f = live && t >= faceAt;
		d.push(t, f ? 70 : null, f ? 1 : null, f ? 70 : null, f ? "check" : null);
		if (hasNumber(d.view(t, f, live ? "alive" : "off"))) return t;
	}
	return null;
}

describe("the start-up before the first analysed frame is face time", () => {
	it("faceFrom given, camera off for the first 2.0 s, face at 2.4 s: by 30 s", () => {
		const at = firstNumber(2_000, 2_400, 0);
		expect(at).not.toBeNull();
		expect(at!).toBeLessThanOrEqual(BY_MS);
		expect(at!).toBeGreaterThanOrEqual(NOT_BEFORE_MS);
	});

	it("no faceFrom (a display wired by hand), camera off for 2.0 s, face at 2.4 s: by 30 s from the first call", () => {
		const at = firstNumber(2_000, 2_400, null);
		expect(at).not.toBeNull();
		expect(at!).toBeLessThanOrEqual(BY_MS);
		expect(at!).toBeGreaterThanOrEqual(NOT_BEFORE_MS);
	});

	it("a slow start-up: camera off for 3.2 s, face at 3.6 s, calls every 600 ms: by 30 s", () => {
		const at = firstNumber(3_200, 3_600, null, 600);
		expect(at).not.toBeNull();
		expect(at!).toBeLessThanOrEqual(BY_MS);
		expect(at!).toBeGreaterThanOrEqual(NOT_BEFORE_MS);
	});

	it("a person who arrives 10 s after the camera is live gets no number before 24 s of their own face time", () => {
		const at = firstNumber(1_000, 11_000, null);
		expect(at).not.toBeNull();
		expect(at!).toBeGreaterThanOrEqual(11_000 + 24_000);
		expect(at!).toBeLessThanOrEqual(11_000 + BY_MS);
	});

	it("a camera off for 15 s at the start is not 15 s of face time", () => {
		const at = firstNumber(15_000, 15_000, null);
		expect(at).not.toBeNull();
		expect(at!).toBeGreaterThanOrEqual(15_000 + 24_000);
	});
});
