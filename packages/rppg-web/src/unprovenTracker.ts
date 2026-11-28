/**
 * Rule trackerFirstNumber (PATCH, named debt, expires with 1.1.0):
 * until the first proven reading, an unproven reading (tiers 0 to 3, PulseCheck.readingWith) has its number replaced by the pulse tracker's
 * (PulseTracker, TRACKER_DEFAULTS) rate over the face's 16 s spectra so far: a fresh tracker, one step per evaluation, over
 * every evaluation's in-band spectrum as measured (resampled to 1 bpm rows 42 to 180) whose window starts at or after the
 * newest of the first frame and the last face loss, and at most UNPROVEN_TRACKER_BACK_MS back. The newest spectrum must end
 * within UNPROVEN_TRACKER_FRESH_MS, or the reading keeps its own number. Nothing is fitted; the tracker and the spectra are
 * the library's own. Deleted when the one-model tracker (rule tracker) owns the reading on every kind.
 */
import { PulseTracker, TRACKER_HI_BPM, TRACKER_LO_BPM } from "./pulseTracker";

/** The tracker reads at most this far back (ms): a window must start no earlier than this before the evaluation. */
export const UNPROVEN_TRACKER_BACK_MS = 60_000;
/** The newest spectrum must end within this long (ms) before the evaluation, or there is no number. */
export const UNPROVEN_TRACKER_FRESH_MS = 10_000;

const ROW_COUNT = TRACKER_HI_BPM - TRACKER_LO_BPM + 1;

/** An in-band spectrum ([bpm, power], ascending) resampled to 1 bpm rows 42 to 180 by linear interpolation; null under 2 points. */
export function bandToRows(band: ReadonlyArray<readonly [number, number]> | null | undefined): number[] | null {
	if (!band || band.length < 2) return null;
	const out = new Array<number>(ROW_COUNT);
	let i = 0;
	for (let j = 0; j < ROW_COUNT; j++) {
		const b = TRACKER_LO_BPM + j;
		while (i < band.length - 2 && band[i + 1][0] < b) i++;
		const [b0, p0] = band[i];
		const [b1, p1] = band[i + 1];
		out[j] = b <= b0 ? p0 : b >= b1 ? p1 : p0 + ((p1 - p0) * (b - b0)) / (b1 - b0);
	}
	return out;
}

/** The evaluations' spectra and the face's start, and the tracker's rate over them. */
export class UnprovenTracker {
	private rows: Array<[number, number[]]> = [];
	private faceMs: number | null = null;
	/** The tracker run over rows[first..] so far: continued while the first window read stays the same (the same steps as a fresh one). */
	private run: { first: [number, number[]]; last: [number, number[]]; tracker: PulseTracker; out: { bpm: number } | null } | null = null;

	/** Every frame: the first one ever starts the face. */
	frame(timestampMs: number): void {
		if (this.faceMs == null) this.faceMs = timestampMs;
	}

	/** A frame with no face: windows starting before it are not read. */
	faceLost(timestampMs: number): void {
		this.faceMs = timestampMs;
	}

	/** One evaluation's 16 s window ending at `t`: its measured band (null with none) is kept for the tracker. */
	add(t: number, band: ReadonlyArray<readonly [number, number]> | null | undefined, windowMs: number): void {
		const r = bandToRows(band);
		if (r) this.rows.push([t, r]);
		// A window ending before t - BACK + window can never be read again (it starts over BACK before every later evaluation).
		while (this.rows.length && this.rows[0][0] < t - UNPROVEN_TRACKER_BACK_MS + windowMs - 1000) this.rows.shift();
	}

	/**
	 * The tracker's rate at `t`, rounded to 1 bpm: a fresh PulseTracker (TRACKER_DEFAULTS), one step per kept window that
	 * starts at or after the newest of the face's start and t - UNPROVEN_TRACKER_BACK_MS; null with none, or with the newest
	 * ending over UNPROVEN_TRACKER_FRESH_MS before t.
	 */
	rate(t: number, windowMs: number): number | null {
		const from = Math.max(this.faceMs ?? t, t - UNPROVEN_TRACKER_BACK_MS);
		const seq = this.rows.filter(([te]) => te <= t && te - windowMs >= from - 1e-6);
		if (!seq.length || seq[seq.length - 1][0] < t - UNPROVEN_TRACKER_FRESH_MS) return null;
		let run = this.run;
		let k = run && run.first === seq[0] ? seq.indexOf(run.last) + 1 : 0;
		if (!run || k === 0) {
			run = { first: seq[0], last: seq[0], tracker: new PulseTracker(), out: null };
			k = 0;
		}
		for (; k < seq.length; k++) {
			const [te, S] = seq[k];
			run.out = run.tracker.step(te, S.map((p, j) => [TRACKER_LO_BPM + j, p] as [number, number]));
			run.last = seq[k];
		}
		this.run = run;
		return run.out && Number.isFinite(run.out.bpm) ? Math.round(run.out.bpm) : null;
	}

	/** add() then rate(). */
	evaluate(t: number, windowMs: number, band: ReadonlyArray<readonly [number, number]> | null | undefined): number | null {
		this.add(t, band, windowMs);
		return this.rate(t, windowMs);
	}
}
