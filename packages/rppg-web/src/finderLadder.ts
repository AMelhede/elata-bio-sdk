/**
 * The face finder ladder (SPEC-UNIVERSAL G3): a face finder whose last rung needs nothing, so a number never waits on a model
 * that is slow to load, cannot load (a blocked or slow network, no WebGL), throws or hangs.
 *
 * Rungs in order (the app hands them; the library's default is rung A, MediaPipe), then rung Z, the assumed box: the last box
 * any rung found this session, else a box in the centre of the picture ASSUMED_BOX_W of its width by ASSUMED_BOX_H of its
 * height, given as its four corners (whose percentile box is the box itself, so every region is placed on it as on a found
 * box). Every frame gets an answer: the highest ready rung's, else rung Z's.
 *
 * Watchdog. A rung is passed over while it is not ready LADDER_READY_MS after the first frame (a lazy rung below it then
 * starts loading; the rung still takes over the frame after it gets ready), and dropped for good when its load fails, it
 * throws LADDER_THROWS frames in a row (the frame that throws is answered by the next rung, so no frame goes without a box), or
 * an asynchronous rung gives no answer for LADDER_SILENT_MS. An asynchronous rung (one with latestAnswer) answers with its
 * newest finished result while that is at most max(LADDER_KEEP_MIN_MS, LADDER_KEEP_FACTOR times its median answer time) old,
 * capped at LADDER_KEEP_MAX_MS; past that and before it is dropped, rung Z answers.
 *
 * On rung Z the face is not known (faceKnown() false): a number comes, and "No face" is never said, since only a finder that
 * ran may say a face is gone (READING_ASSUME_FACE; false makes rung Z answer no face).
 */
import { type FaceLandmarkerLike, type FaceLandmarkerPoint, type FaceLandmarkerResult, type LoadFaceLandmarkerOptions, loadFaceLandmarker } from "./mediapipeLoader";
import { takePreloadedFaceModel } from "./rppgPreload";

export const LADDER_READY_MS = 8_000;
export const LADDER_THROWS = 5;
export const LADDER_SILENT_MS = 3_000;
export const LADDER_KEEP_MIN_MS = 300;
export const LADDER_KEEP_FACTOR = 3;
export const LADDER_KEEP_MAX_MS = 2_000;
export const ASSUMED_BOX_W = 0.4;
export const ASSUMED_BOX_H = 0.5;
/** SPEC-UNIVERSAL section 6 item 1a: with no finder answer, a number from the assumed box at level low, faceKnown false. */
export const READING_ASSUME_FACE = true;
/** Answer times kept per rung for its median. */
const TOOK_KEEP = 15;

/** An asynchronous rung's newest finished answer: when it was asked, how long it took, the landmarks found (null: no face). */
export type FinderAnswer = { atMs: number; tookMs: number; landmarks: FaceLandmarkerPoint[] | null };
/** A rung's finder: the library's face finder surface, plus latestAnswer for one that answers later than it is asked. */
export type LadderFinder = FaceLandmarkerLike & { latestAnswer?: () => FinderAnswer | null };
export type LadderRung = {
	name: string;
	load: () => Promise<LadderFinder | null> | LadderFinder | null;
	/** Loaded only once every rung above it is dropped or not ready LADDER_READY_MS after the first frame. */
	lazy?: boolean;
};
export type LadderChange = { atMs: number; from: string; to: string; why: string };
export type LadderSelfCheck = {
	rung: string;
	faceKnown: boolean;
	changes: LadderChange[];
	/** Per rung: ms from the first frame to ready (negative: ready before it), or null; and why it was dropped. */
	rungs: { name: string; status: RungStatus; readyMs: number | null; dropped: string | null; medianAnswerMs: number | null }[];
};
type RungStatus = "idle" | "loading" | "ready" | "dropped";
type Rung = {
	def: LadderRung;
	status: RungStatus;
	finder: LadderFinder | null;
	readyAtMs: number | null;
	throws: number;
	answerAtMs: number | null;
	waitFromMs: number | null;
	tooks: number[];
	dropped: string | null;
};

const median = (xs: number[]): number | null => {
	if (!xs.length) return null;
	const s = [...xs].sort((a, b) => a - b);
	const m = s.length >> 1;
	return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A box (normalised, x0 < x1, y0 < y1) as the four corners the library places regions on. */
export function boxCorners(x0: number, y0: number, x1: number, y1: number): FaceLandmarkerPoint[] {
	return [
		{ x: x0, y: y0 },
		{ x: x1, y: y0 },
		{ x: x0, y: y1 },
		{ x: x1, y: y1 },
	];
}

/**
 * The region box the library places on a set of points (roiProfile.ts percentileBounds: x at the 5th and 95th, y at the 3rd
 * and 97th percentile), as four corners, so rung Z puts the regions where the last found face had them.
 */
function percentileBox(lm: readonly FaceLandmarkerPoint[]): FaceLandmarkerPoint[] {
	const c = (v: number) => Math.min(1, Math.max(0, v));
	const q = (v: number[], p: number) => v[Math.min(v.length - 1, Math.max(0, Math.floor((v.length - 1) * p)))];
	const xs = lm.map((p) => c(p.x)).sort((a, b) => a - b);
	const ys = lm.map((p) => c(p.y)).sort((a, b) => a - b);
	return boxCorners(q(xs, 0.05), q(ys, 0.03), q(xs, 0.95), q(ys, 0.97));
}

export class FinderLadder implements FaceLandmarkerLike {
	private rungs: Rung[];
	private firstFrameMs: number | null = null;
	private lastBox: FaceLandmarkerPoint[] | null = null;
	private current = "Z";
	private known = false;
	private changes: LadderChange[] = [];
	private closed = false;
	private readonly now: () => number;
	private readonly assumeFace: boolean;
	/** F5: when the answer behind the newest frame was asked (an asynchronous rung's answer can stand for several frames); null on rung Z. */
	private answerAt: number | null = null;

	constructor(rungs: LadderRung[], opts: { now?: () => number; assumeFace?: boolean } = {}) {
		this.now = opts.now ?? (() => performance.now());
		this.assumeFace = opts.assumeFace ?? READING_ASSUME_FACE;
		this.rungs = rungs.map((def) => ({ def, status: "idle", finder: null, readyAtMs: null, throws: 0, answerAtMs: null, waitFromMs: null, tooks: [], dropped: null }));
		for (const r of this.rungs) if (!r.def.lazy) this.load(r);
	}

	private load(r: Rung): void {
		if (r.status !== "idle") return;
		r.status = "loading";
		const done = (f: LadderFinder | null) => {
			if (this.closed) {
				f?.close?.();
				return;
			}
			if (!f || typeof f.detectForVideo !== "function") return this.drop(r, "load gave no finder");
			r.finder = f;
			r.status = "ready";
			r.readyAtMs = this.now();
		};
		try {
			const p = r.def.load();
			if (p && typeof (p as Promise<LadderFinder | null>).then === "function")
				(p as Promise<LadderFinder | null>).then(done, (e) => this.drop(r, `load failed: ${String((e as Error)?.message ?? e).slice(0, 120)}`));
			else done(p as LadderFinder | null);
		} catch (e) {
			this.drop(r, `load failed: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
		}
	}

	private drop(r: Rung, why: string): void {
		if (r.status === "dropped") return;
		r.status = "dropped";
		r.dropped = why;
		try {
			r.finder?.close?.();
		} catch {
			// a finder that cannot close is dropped all the same
		}
		r.finder = null;
	}

	/** Lazy rungs start once every rung above them is dropped or overdue. */
	private wakeLazy(t: number): void {
		const overdue = this.firstFrameMs != null && t - this.firstFrameMs >= LADDER_READY_MS;
		let above = true;
		for (const r of this.rungs) {
			if (r.def.lazy && r.status === "idle" && above) this.load(r);
			if (r.status === "ready" || (r.status === "loading" && !overdue) || (r.status === "idle" && !r.def.lazy)) above = false;
		}
	}

	private keepMs(r: Rung): number {
		const m = median(r.tooks);
		return Math.min(LADDER_KEEP_MAX_MS, Math.max(LADDER_KEEP_MIN_MS, m == null ? 0 : LADDER_KEEP_FACTOR * m));
	}

	private found(lm: FaceLandmarkerPoint[] | null | undefined): FaceLandmarkerPoint[] | null {
		if (!lm || !lm.length) return null;
		this.lastBox = percentileBox(lm);
		return lm;
	}

	/** One rung asked for this frame: its result, or undefined when it has no answer to give (the next rung answers). */
	private ask(r: Rung, image: HTMLVideoElement | HTMLCanvasElement, ts: number, t: number): FaceLandmarkerResult | undefined {
		const f = r.finder as LadderFinder;
		r.waitFromMs ??= t;
		let res: FaceLandmarkerResult;
		const t0 = this.now();
		try {
			res = f.detectForVideo(image, ts);
		} catch {
			r.throws += 1;
			if (r.throws >= LADDER_THROWS) this.drop(r, `threw ${LADDER_THROWS} frames in a row`);
			return undefined;
		}
		r.throws = 0;
		if (typeof f.latestAnswer !== "function") {
			r.answerAtMs = t;
			this.answerAt = t;
			r.tooks.push(this.now() - t0);
			if (r.tooks.length > TOOK_KEEP) r.tooks.shift();
			this.found(res?.faceLandmarks?.[0]);
			return res ?? { faceLandmarks: [] };
		}
		const a = f.latestAnswer();
		if (a && a.atMs !== r.answerAtMs) {
			r.answerAtMs = a.atMs;
			r.tooks.push(a.tookMs);
			if (r.tooks.length > TOOK_KEEP) r.tooks.shift();
		}
		const since = r.answerAtMs ?? r.waitFromMs;
		if (t - since > LADDER_SILENT_MS) {
			this.drop(r, `no answer for ${LADDER_SILENT_MS} ms`);
			return undefined;
		}
		if (!a || t - a.atMs > this.keepMs(r)) return undefined;
		this.answerAt = a.atMs;
		const lm = this.found(a.landmarks);
		return { faceLandmarks: lm ? [lm] : [] };
	}

	detectForVideo(image: HTMLVideoElement | HTMLCanvasElement, timestampMs: number): FaceLandmarkerResult {
		const t = this.now();
		this.firstFrameMs ??= t;
		this.wakeLazy(t);
		let res: FaceLandmarkerResult | undefined;
		let by = "Z";
		this.answerAt = null;
		for (const r of this.rungs) {
			if (r.status !== "ready") continue;
			res = this.ask(r, image, timestampMs, t);
			if (res) {
				by = r.def.name;
				break;
			}
		}
		this.wakeLazy(t);
		if (by !== this.current) {
			if (this.changes.length < 50) this.changes.push({ atMs: Math.round(t - this.firstFrameMs), from: this.current, to: by, why: this.whyOf(by) });
			this.current = by;
		}
		this.known = by !== "Z";
		if (res) return res;
		if (!this.assumeFace) return { faceLandmarks: [] };
		return { faceLandmarks: [this.lastBox ?? boxCorners(0.5 - ASSUMED_BOX_W / 2, 0.5 - ASSUMED_BOX_H / 2, 0.5 + ASSUMED_BOX_W / 2, 0.5 + ASSUMED_BOX_H / 2)] };
	}

	private whyOf(to: string): string {
		if (to !== "Z") return "ready";
		const r = this.rungs.find((x) => x.def.name === this.current);
		return r?.dropped ?? (r ? "no fresh answer" : "no rung ready");
	}

	/** The rung that answered the newest frame ("Z": the assumed box). */
	rung(): string {
		return this.current;
	}

	/** F5: when the answer behind the newest frame was asked (on this ladder's clock), null on rung Z: a new value is a new answer. */
	answerAtMs(): number | null {
		return this.answerAt;
	}

	/** Whether a finder that ran answered the newest frame (false on rung Z, and before the first frame). */
	faceKnown(): boolean {
		return this.known;
	}

	selfCheck(): LadderSelfCheck {
		const f0 = this.firstFrameMs;
		return {
			rung: this.current,
			faceKnown: this.known,
			changes: [...this.changes],
			rungs: this.rungs.map((r) => ({
				name: r.def.name,
				status: r.status,
				readyMs: r.readyAtMs == null || f0 == null ? null : Math.round(r.readyAtMs - f0),
				dropped: r.dropped,
				medianAnswerMs: median(r.tooks),
			})),
		};
	}

	close(): void {
		this.closed = true;
		for (const r of this.rungs) {
			try {
				r.finder?.close?.();
			} catch {
				// closing is best effort
			}
		}
	}
}

/** Rung A, the library's own finder: a face model preloadRppg started, else MediaPipe FaceLandmarker from its CDN. */
export function mediaPipeRung(options?: LoadFaceLandmarkerOptions): LadderRung {
	return {
		name: "A",
		load: async () => (await (takePreloadedFaceModel() ?? Promise.resolve(null))) ?? (await loadFaceLandmarker(options)),
	};
}
