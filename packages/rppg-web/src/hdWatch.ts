/**
 * HD (1280x720, analysed at full size) on every device, with a way back: if the camera and library cannot keep up, the
 * app drops to 640x480 for the rest of the page load. On recorded laptop sessions HD doubled the seconds with a number;
 * on one phone an HD run analysed a handful of frames and then the library refused every sample, a failure a desktop
 * browser slowed fourfold did not reproduce. So the rule is judged on what the device does, not on what it is.
 */

/** Frames a second the check needs: it resamples to 20 a second (OWN_PULSE_FS); under 8 it starves. */
export const HD_MIN_FPS = 8;
/** How long HD gets to show its frame rate: a camera starting settles its exposure in about 2 s; 8 s clears that. */
export const HD_GRACE_MS = 8_000;
/** HD asks for at most this frame rate: the check uses 20 a second, so more only adds work (the phone gave 60). */
export const HD_MAX_FPS = 30;

export type HdFallback = "slow" | "backend_error";

export interface HdWatchInput {
	/** HD chosen by the page itself (no `?hd=` in the address), so it may also give it up. */
	readonly auto: boolean;
	/** HD is on for the running camera. */
	readonly on: boolean;
	/** Since this session started (ms). */
	readonly elapsedMs: number;
	/** Frames the library has analysed in this session. */
	readonly framesSeen: number;
	/** The library's latest error message, if any. */
	readonly errorMessage?: string | null;
	/**
	 * F3 (S1c-SPEC M3): the running track's own size (MediaStreamTrack.getSettings) and the frames a second the camera presents
	 * (the browser's frame counter). "slow" only when dropping HD can help: the track above 640x480 and the camera presenting at
	 * least HD_SLOW_PRESENTED_RATIO times the frames analysed. Null: not known, no drop. Left out (an older caller): as before.
	 */
	readonly trackWidth?: number | null;
	readonly trackHeight?: number | null;
	readonly presentedFps?: number | null;
}

/** F3: "slow" HD is given up only when the camera presents at least this many times the frames analysed (the analysis is the bottleneck). */
export const HD_SLOW_PRESENTED_RATIO = 1.25;
/** F3: a track at or under this many pixels (640x480) is not HD: a camera that delivers few frames there is not "slow HD". */
export const HD_SLOW_MIN_PIXELS = 640 * 480;

/** Why HD should be given up now, or null. */
export function hdFallback(s: HdWatchInput): HdFallback | null {
	if (!s.auto || !s.on) return null;
	if (s.errorMessage && /backend/i.test(s.errorMessage)) return "backend_error";
	if (
		s.elapsedMs >= HD_GRACE_MS &&
		(s.framesSeen * 1000) / s.elapsedMs < HD_MIN_FPS
	) {
		// F3: a restart costs the camera gap and a model load; it is made only when the smaller picture can raise the analysed rate.
		if (s.trackWidth !== undefined || s.trackHeight !== undefined) {
			if (s.trackWidth == null || s.trackHeight == null || s.trackWidth * s.trackHeight <= HD_SLOW_MIN_PIXELS) return null;
		}
		if (s.presentedFps !== undefined) {
			const analysed = (s.framesSeen * 1000) / s.elapsedMs;
			if (s.presentedFps == null || s.presentedFps < HD_SLOW_PRESENTED_RATIO * analysed) return null;
		}
		return "slow";
	}
	return null;
}
