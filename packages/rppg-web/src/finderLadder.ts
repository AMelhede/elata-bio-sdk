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
 *
 * S1c-SPEC F6, a finder that is alive but blind: "no face" from one finder cannot be told from a broken finder without a picture
 * whose answer is known. Long-term mechanism: every "no face" is checked against a known answer before it is believed (built
 * for synchronous rungs). The browser's word first: a rung whose finder reports its WebGL context lost (contextLost(), from
 * webglcontextlost or isContextLost()) is dropped at its next answer. Then the rung's own picture: the ladder keeps a copy
 * (LADDER_COPY_W wide at most, refreshed at most every LADDER_COPY_EVERY_MS) of the last frame in which the current rung found
 * a face; at the second no-face answer in a row the rung is asked once on that copy. No face there: the rung is blind and
 * dropped ("failed its own picture"), and the next rung answers the frame. A face there: the person left, the "no face"
 * stands, asked again every LADDER_RECHECK_MS while it lasts. A rung that never found a face and answers none for
 * LADDER_SECOND_OPINION ms gets one second opinion from the next rung (loaded once): a face there drops it. Open: a blind
 * asynchronous rung (latestAnswer) is not checked on its copy, only by its silence watchdog.
 *
 * S1d-SPEC F11, an unverified "no face" is unknown, never gone. Long-term mechanism: every "no face" is checked against a known
 * answer before it is believed (built for a rung that has found a face, its kept copy, and now for one that never has, by a
 * second finder; not built for a single finder that never found a face). A rung that never found a face this page load has no
 * picture with a known answer, so while a next rung can still be asked its "none" is unverified: the frame gets the assumed
 * box and faceKnown() is false ("Measuring", the deadline clock runs). After LADDER_SECOND_OPINION of it the next rung is loaded
 * once and asked: a face drops the first rung; LADDER_GONE_ANSWERS no-face answers spanning LADDER_GONE_SPAN_MS (or its load
 * failing) verify "gone", and faceGoneFromMs() gives the time of the first unverified none, so the display can set its clock
 * back to that moment. With no next rung (a single-rung ladder) the none stands at once, as before. Uses only the order of
 * answers: holds for every finder on every device.
 */
import { type FaceLandmarkerLike, type FaceLandmarkerPoint, type FaceLandmarkerResult, type LoadFaceLandmarkerOptions, loadFaceLandmarker } from "./mediapipeLoader";
import { createWorkerFaceFinder } from "./faceFinderWorker";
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
/** F6: the kept copy of the last frame with a found face: at most this wide, refreshed at most this often. */
export const LADDER_COPY_W = 256;
export const LADDER_COPY_EVERY_MS = 2_000;
/** F6: while "no face" lasts, the rung is asked on its kept copy again this often. */
export const LADDER_RECHECK_MS = 10_000;
/** F6: a rung that never found a face and answers none this long gets one second opinion from the next rung. */
export const LADDER_SECOND_OPINION = 5_000;
/** F6: no-face answers in a row before the rung is asked on its kept copy. */
const COPY_CHECK_AT = 2;
/**
 * S3-2 K62: the same for an asynchronous rung: its first none. Each of its answers is one ask (D ms) late, and while the copy
 * check is open no frame is sent, so a second none first would make the verified "No face" 3 D after the face left; asked at the
 * first, it is 2 D: one ask to see the none, one on the known picture (the least a verified none can take).
 */
const COPY_CHECK_AT_ASYNC = 1;
/** F11: the second finder's no-face answers, and their span, that verify "gone" (as demoRunner FACE_GONE_ANSWERS, FACE_GONE_RESET_MS). */
export const LADDER_GONE_ANSWERS = 2;
export const LADDER_GONE_SPAN_MS = 1_000;

/** An asynchronous rung's newest finished answer: when it was asked, how long it took, the landmarks found (null: no face). */
/** S8 F29: `blendshapes`, the worker's blink and expression scores for that picture (faceFinderWorker.ts), handed on with its landmarks. */
export type FinderAnswer = { atMs: number; tookMs: number; landmarks: FaceLandmarkerPoint[] | null; blendshapes?: { categoryName: string; score: number }[] };
/** A rung's finder: the library's face finder surface, plus latestAnswer for one that answers later than it is asked. */
export type LadderFinder = FaceLandmarkerLike & {
	latestAnswer?: () => FinderAnswer | null;
	/** F6: true once the finder's WebGL context is lost (webglcontextlost, or isContextLost()). */
	contextLost?: () => boolean;
	/** S3-2 K62: an asynchronous finder calls this with each picture as it is sent, and its send time (the answer's atMs). */
	onSend?: ((image: HTMLVideoElement | HTMLCanvasElement, atMs: number) => void) | null;
};
/** F6: makes the kept copy of a frame (default: a canvas LADDER_COPY_W wide at most); null when the frame cannot be copied. */
export type FrameCopier = (image: HTMLVideoElement | HTMLCanvasElement, reuse: HTMLCanvasElement | null) => HTMLCanvasElement | null;
export type LadderRung = {
	name: string;
	load: () => Promise<LadderFinder | null> | LadderFinder | null;
	/** Loaded only once every rung above it is dropped or not ready LADDER_READY_MS after the first frame. */
	lazy?: boolean;
	/**
	 * S2 F15b: the same finder loaded and run off the page thread (a worker: an asynchronous finder with latestAnswer), used on a
	 * slow thread. A rung without one is not loaded on a slow thread (dropped "page-thread load on a slow thread").
	 */
	offThread?: () => Promise<LadderFinder | null> | LadderFinder | null;
};
export type LadderChange = { atMs: number; from: string; to: string; why: string };
export type LadderSelfCheck = {
	rung: string;
	faceKnown: boolean;
	changes: LadderChange[];
	/** Per rung: ms from the first frame to ready (negative: ready before it), or null; and why it was dropped. */
	rungs: { name: string; status: RungStatus; readyMs: number | null; dropped: string | null; medianAnswerMs: number | null }[];
	/** F11: ms from the first frame to the first unverified "no face" in progress (null: none), and to the start of a verified one. */
	unverifiedMs?: number | null;
	goneFromMs?: number | null;
	/** F13: loads one at a time (a slow thread). */
	slowThread?: boolean;
	/** S2 F18: loads held until the thread is measured (holdLoads), and whether they are still held. */
	held?: boolean;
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
	/** F6: no-face answers in a row, when the run began, when the rung was last asked on its copy, whether it ever found a face. */
	noFace: number;
	noFaceFromMs: number | null;
	checkedAtMs: number | null;
	everFound: boolean;
	/** S1d: when this rung was asked before the current ask (an asynchronous rung's answer to it is as fresh as the asks allow). */
	prevAskMs: number | null;
	askMs: number | null;
	/** S2 F15b rule 6: an asynchronous rung asked on its kept copy at this time; its answer is awaited (null: no check open). */
	checkAskMs: number | null;
	/** S3-2 K62: an asynchronous rung's copies of the pictures it was sent (when the kept copy is due), by send time; at most 2. */
	sent: { atMs: number; copy: HTMLCanvasElement }[];
	/** S3-2 K62: the atMs of the answer to the last copy check: the copy's answer, never a frame's. */
	copyAnswerAtMs: number | null;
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
	/** F6: the kept copy, its time and the rung that found the face in it; the second opinion's state. */
	private copy: HTMLCanvasElement | null = null;
	private copyAtMs: number | null = null;
	private copyBy: string | null = null;
	private readonly copier: FrameCopier;
	private secondOpinion: "none" | "pending" | "done" = "none";
	/** F11: the first unverified none of the run in progress; the start of the verified one; the second finder's no-face run. */
	private unverifiedFrom: number | null = null;
	private goneFrom: number | null = null;
	private soNone: { n: number; fromMs: number; lastMs: number; seenAt: number | null } | null = null;
	/**
	 * S1d F13: on a slow thread (one measured fact per page load, set by the session: F15) loads run one at a time: a lazy rung
	 * asked because the rung above is not ready, or for a second opinion, does not start while another load runs (a rung's,
	 * or one outside the ladder: `otherLoading`, the engine's) unless a number is on screen (`numberOnScreen`). Off: as before.
	 * Long-term mechanism: one load at a time where two would starve the number (built for the ladder's lazy rungs; the order
	 * engine, then the first rung, needs the first rung's deferred load, F15, not built).
	 */
	slowThread = false;
	otherLoading: (() => boolean) | null = null;
	numberOnScreen: (() => boolean) | null = null;
	/** S2 F20: each rung's load is reported as the one-off span `load:<rung>` (start to ready or drop), on the ladder's clock. */
	onSpan: ((name: string, startMs: number, endMs: number) => void) | null = null;
	/**
	 * S2 F18: with holdLoads no rung loads until startLoads(slow) (the session calls it once the governor has measured the page
	 * thread on its first frames, W_z5); until then rung Z answers. Long-term mechanism: every one-off load runs where the
	 * operating system can interrupt it (not built: the page-thread finder stays on a thread measured fast, named debt expiring
	 * 2026-12-10 with the slowSwitch fold-in). Off: loads start in the constructor, as before.
	 */
	private held: boolean;
	/** S2 F15b: set by startLoads(true): the rungs run off the page thread, so no other worker finder is started beside them. */
	offThreadMode = false;

	constructor(rungs: LadderRung[], opts: { now?: () => number; assumeFace?: boolean; copyFrame?: FrameCopier; holdLoads?: boolean } = {}) {
		this.now = opts.now ?? (() => performance.now());
		this.assumeFace = opts.assumeFace ?? READING_ASSUME_FACE;
		this.copier = opts.copyFrame ?? copyFrame;
		this.held = opts.holdLoads === true;
		this.rungs = rungs.map((def) => ({ def, status: "idle", finder: null, readyAtMs: null, throws: 0, answerAtMs: null, waitFromMs: null, tooks: [], dropped: null, noFace: 0, noFaceFromMs: null, checkedAtMs: null, everFound: false, prevAskMs: null, askMs: null, checkAskMs: null, sent: [], copyAnswerAtMs: null }));
		for (const r of this.rungs) if (!r.def.lazy) this.load(r);
	}

	/**
	 * S2 F18/F15b: the page thread is measured (once per page load: a later call does nothing). Slow: every rung loads with its
	 * off-thread loader, and a rung that has none is never loaded on this thread (dropped); with no rung left, rung Z answers for
	 * the session (faceKnown false, never "No face"). Fast: as before.
	 */
	startLoads(slow: boolean): void {
		if (!this.held) return;
		this.held = false;
		this.slowThread = slow;
		this.offThreadMode = slow;
		if (slow) for (const r of this.rungs) if (!r.def.offThread && r.status === "idle") this.drop(r, "page-thread load on a slow thread");
		for (const r of this.rungs) if (!r.def.lazy) this.load(r);
	}

	/** Whether loads wait for startLoads. */
	loadsHeld(): boolean {
		return this.held;
	}

	/** Whether any rung is ready (the session starts a deferred engine on a slow thread once a finder is ready). */
	anyReady(): boolean {
		return this.rungs.some((r) => r.status === "ready");
	}

	/** Whether a rung can still be ready (not every rung dropped). */
	anyAlive(): boolean {
		return this.rungs.some((r) => r.status !== "dropped");
	}

	private load(r: Rung): void {
		if (r.status !== "idle" || this.held) return;
		r.status = "loading";
		const t0 = this.now();
		const span = () => {
			try {
				this.onSpan?.(`load:${r.def.name}`, t0, this.now());
			} catch {
				// a span reporter's fault never stops a load
			}
		};
		const done = (f: LadderFinder | null) => {
			span();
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
			const p = this.slowThread && r.def.offThread ? r.def.offThread() : r.def.load();
			if (p && typeof (p as Promise<LadderFinder | null>).then === "function")
				(p as Promise<LadderFinder | null>).then(done, (e) => this.drop(r, `load failed: ${String((e as Error)?.message ?? e).slice(0, 120)}`));
			else done(p as LadderFinder | null);
		} catch (e) {
			this.drop(r, `load failed: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
		}
	}

	private drop(r: Rung, why: string): void {
		if (r.status === "dropped") return;
		if (r.status === "loading" && why.startsWith("load")) {
			try {
				this.onSpan?.(`load:${r.def.name}`, this.now(), this.now());
			} catch {
				// as above
			}
		}
		r.status = "dropped";
		r.dropped = why;
		try {
			r.finder?.close?.();
		} catch {
			// a finder that cannot close is dropped all the same
		}
		r.finder = null;
	}

	/** F13: whether a lazy rung may start its load now (always, unless the thread is slow and another load runs with no number on screen). */
	private mayLoad(): boolean {
		if (!this.slowThread) return true;
		const busy = this.rungs.some((x) => x.status === "loading") || (this.otherLoading?.() ?? false);
		return !busy || (this.numberOnScreen?.() ?? false);
	}

	/** Lazy rungs start once every rung above them is dropped or overdue. */
	private wakeLazy(t: number): void {
		const overdue = this.firstFrameMs != null && t - this.firstFrameMs >= LADDER_READY_MS;
		let above = true;
		for (const r of this.rungs) {
			if (r.def.lazy && r.status === "idle" && above && this.mayLoad()) this.load(r);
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
	/**
	 * S3-2 K62: a picture an asynchronous rung was just sent: copied (LADDER_COPY_W wide) when the kept copy is due, so a face
	 * its answer finds is kept on the picture it was found in. The copy check's own send is not copied.
	 */
	private sentCopy(r: Rung, image: HTMLVideoElement | HTMLCanvasElement, atMs: number): void {
		if (image === this.copy || r.status !== "ready") return;
		if (this.copyBy === r.def.name && this.copyAtMs != null && this.now() - this.copyAtMs < LADDER_COPY_EVERY_MS) return;
		const reuse = r.sent.length >= 2 ? r.sent.shift()!.copy : null;
		try {
			const c = this.copier(image, reuse);
			if (c) r.sent.push({ atMs, copy: c });
		} catch {
			// a picture that cannot be copied keeps no copy
		}
	}

	private ask(r: Rung, image: HTMLVideoElement | HTMLCanvasElement, ts: number, t: number): FaceLandmarkerResult | undefined {
		const f = r.finder as LadderFinder;
		r.waitFromMs ??= t;
		if (typeof f.latestAnswer === "function" && f.onSend === undefined) f.onSend = (img, at) => this.sentCopy(r, img, at);
		// F6: the browser's word first: a lost WebGL context answers nothing true.
		if (this.lost(f)) {
			this.drop(r, "context lost");
			return undefined;
		}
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
		// S8 F29: an answer taken for the first time hands on its blendshapes (the blink score) on this one frame; a kept answer
		// never repeats them (a repeated score would stretch a blink past BLINK_MAX_MS), as the page-thread rung scores only the
		// frames it is called on. Long-term mechanism: every rung hands on everything its finder returns (built).
		const fresh = a != null && a.atMs !== r.answerAtMs;
		if (a && a.atMs !== r.answerAtMs) {
			r.answerAtMs = a.atMs;
			r.tooks.push(a.tookMs);
			if (r.tooks.length > TOOK_KEEP) r.tooks.shift();
		}
		// S1d: freshness and silence are judged against the asks, not the wall alone. The frame source asks only every few frames
		// (landmark reuse, the governor's finder every Nth frame), so the best an asynchronous rung can give is the answer to the
		// previous ask. An answer to it (or a newer one) is fresh at any ask interval; silent means no answer to the previous ask and
		// none for LADDER_SILENT_MS. Long-term mechanism: a rung is judged on what it was asked (built).
		r.prevAskMs = r.askMs;
		r.askMs = t;
		const since = r.answerAtMs ?? r.waitFromMs;
		const answeredLast = r.prevAskMs != null && r.answerAtMs != null && r.answerAtMs >= r.prevAskMs;
		if (!answeredLast && t - since > LADDER_SILENT_MS) {
			this.drop(r, `no answer for ${LADDER_SILENT_MS} ms`);
			return undefined;
		}
		if (!a || (t - a.atMs > this.keepMs(r) && !(r.prevAskMs != null && a.atMs >= r.prevAskMs))) return undefined;
		// S3-2 K62: the copy check's answer is about the kept picture, not this frame: the none stands until a frame's answer.
		if (a.atMs === r.copyAnswerAtMs) return { faceLandmarks: [] };
		this.answerAt = a.atMs;
		const lm = this.found(a.landmarks);
		if (lm && fresh && a.blendshapes?.length) return { faceLandmarks: [lm], faceBlendshapes: [{ categories: a.blendshapes }] } as FaceLandmarkerResult;
		return { faceLandmarks: lm ? [lm] : [] };
	}

	private lost(f: LadderFinder): boolean {
		try {
			return f.contextLost?.() === true;
		} catch {
			return false;
		}
	}

	/** F6: a found face on rung r: the run of no-face answers ends, and the kept copy is refreshed when due. */
	private foundOn(r: Rung, image: HTMLVideoElement | HTMLCanvasElement, t: number): void {
		r.noFace = 0;
		r.noFaceFromMs = null;
		r.checkedAtMs = null;
		r.everFound = true;
		this.unverifiedFrom = null;
		this.soNone = null;
		// S3-2 K62: the face is in view: a "gone" from before is over.
		this.goneFrom = null;
		if (this.copyBy === r.def.name && this.copyAtMs != null && t - this.copyAtMs < LADDER_COPY_EVERY_MS) return;
		// S3-2 K62: an asynchronous rung's answer is for the picture sent at its atMs, not the frame on screen now (on a slow thread
		// the face can have left in between): its kept copy is the copy made as that picture was sent, or none.
		if (typeof (r.finder as LadderFinder | null)?.latestAnswer === "function") {
			const i = r.sent.findIndex((x) => x.atMs === r.answerAtMs);
			if (i < 0) return;
			const s = r.sent[i];
			r.sent.splice(i, 1);
			this.copy = s.copy;
			this.copyAtMs = t;
			this.copyBy = r.def.name;
			return;
		}
		try {
			const c = this.copier(image, this.copy);
			if (c) {
				this.copy = c;
				this.copyAtMs = t;
				this.copyBy = r.def.name;
			}
		} catch {
			// a frame that cannot be copied leaves the last copy
		}
	}

	/**
	 * F6: a no-face answer from rung r. "dropped": r is blind (its kept copy shows no face, or its context is lost) and the next
	 * rung answers the frame; "stands": the answer is believed; a result: the second opinion found a face (r is dropped).
	 */
	private noFaceOn(r: Rung, image: HTMLVideoElement | HTMLCanvasElement, ts: number, t: number): "dropped" | "stands" | "unverified" | FaceLandmarkerResult {
		r.noFace += 1;
		r.noFaceFromMs ??= t;
		const f = r.finder as LadderFinder;
		if (this.lost(f)) {
			this.drop(r, "context lost");
			return "dropped";
		}
		const sync = typeof f.latestAnswer !== "function";
		const copyDue = r.checkedAtMs == null ? r.noFace >= (sync ? COPY_CHECK_AT : COPY_CHECK_AT_ASYNC) : t - r.checkedAtMs >= LADDER_RECHECK_MS;
		if (sync && copyDue && this.copy && this.copyBy === r.def.name) {
			r.checkedAtMs = t;
			let seen = true;
			try {
				// Just after the frame's own time: a VIDEO-mode finder needs its times to grow.
				seen = (f.detectForVideo(this.copy, ts + 0.5)?.faceLandmarks?.[0]?.length ?? 0) > 0;
			} catch {
				seen = false;
			}
			if (!seen) {
				this.drop(r, "failed its own picture");
				return "dropped";
			}
			// S3-2 K62: as for an asynchronous rung: the nones are true, "gone" from the first of them.
			if (r.noFaceFromMs != null) this.goneFrom = r.noFaceFromMs;
			return "stands";
		}
		// S2 F15b rule 6: an asynchronous rung is asked on its kept copy too: the copy is sent as an ask; until its answer the state
		// is unknown (detectForVideo judges the answer). Closes the Open of F6 (a blind asynchronous rung).
		if (!sync && copyDue && this.copy && this.copyBy === r.def.name) {
			r.checkedAtMs = t;
			r.checkAskMs = this.now();
			try {
				f.detectForVideo(this.copy, ts + 0.5);
			} catch {
				r.checkAskMs = null;
				this.drop(r, "failed its own picture");
				return "dropped";
			}
			return "unverified";
		}
		// F11: a rung that never found a face: its none is unverified while a next rung can be asked; after LADDER_SECOND_OPINION
		// of it the next rung is loaded once and asked until it finds the face or verifies "gone".
		if (!r.everFound && this.secondOpinion !== "done") {
			const i = this.rungs.indexOf(r);
			const next = this.rungs.slice(i + 1).find((x) => x.status !== "dropped");
			if (!next) {
				// The second finder's load failed while the none was unverified: "gone" stands from then, the clock set back.
				if (this.unverifiedFrom != null) return this.verifiedGone();
				// No second finder to ask (a single-rung ladder, the no-WebGL path): the none stands at once, as before.
				this.secondOpinion = "done";
				return "stands";
			}
			this.unverifiedFrom ??= r.noFaceFromMs;
			if (t - r.noFaceFromMs < LADDER_SECOND_OPINION) return "unverified";
			this.secondOpinion = "pending";
			if (next.status === "idle" && this.mayLoad()) this.load(next);
			if ((next.status as RungStatus) === "dropped") return this.verifiedGone();
			if (next.status !== "ready") return "unverified";
			const res = this.ask(next, image, ts, t);
			if ((next.status as RungStatus) === "dropped") return this.verifiedGone();
			if (!res) return "unverified";
			if (res.faceLandmarks?.[0]?.length) {
				this.secondOpinion = "done";
				this.unverifiedFrom = null;
				this.drop(r, "second opinion found a face");
				return res;
			}
			// One answer counts once (an asynchronous rung's answer can stand for several frames).
			const at = next.answerAtMs;
			if (this.soNone == null) this.soNone = { n: 1, fromMs: t, lastMs: t, seenAt: at };
			else if (at !== this.soNone.seenAt) {
				this.soNone.n += 1;
				this.soNone.lastMs = t;
				this.soNone.seenAt = at;
			}
			if (this.soNone.n >= LADDER_GONE_ANSWERS && this.soNone.lastMs - this.soNone.fromMs >= LADDER_GONE_SPAN_MS) return this.verifiedGone();
			return "unverified";
		}
		return "stands";
	}

	/**
	 * S2 F15b rule 6: an open copy check on an asynchronous rung: "unverified" while its answer is awaited (no frame is sent to it
	 * meanwhile), "dropped" when the copy shows no face or no answer came for LADDER_SILENT_MS, "stands" when the copy shows the
	 * face (the person left: the none is believed), null with no check open.
	 */
	private copyCheck(r: Rung, t: number): "unverified" | "dropped" | "stands" | null {
		if (r.checkAskMs == null) return null;
		const f = r.finder as LadderFinder;
		let a: FinderAnswer | null = null;
		try {
			a = f.latestAnswer?.() ?? null;
		} catch {
			a = null;
		}
		// An answer to a picture sent before the check ask is a frame's, not the copy's (S3-2: sends wait for the end of the turn, so
		// the copy can be sent at the check's own time).
		if (!a || a.atMs < r.checkAskMs) {
			if (this.now() - r.checkAskMs > LADDER_SILENT_MS) {
				r.checkAskMs = null;
				this.drop(r, `no answer for ${LADDER_SILENT_MS} ms`);
				return "dropped";
			}
			return "unverified";
		}
		r.checkAskMs = null;
		r.answerAtMs = a.atMs;
		r.copyAnswerAtMs = a.atMs;
		if (!a.landmarks || !a.landmarks.length) {
			this.drop(r, "failed its own picture");
			return "dropped";
		}
		r.checkedAtMs = t;
		// S3-2 K62: the rung sees the face on its known picture, so its nones are true: "gone" from the first of them, and this
		// frame carries that as a new (no-face) answer.
		if (r.noFaceFromMs != null) this.goneFrom = r.noFaceFromMs;
		this.answerAt = a.atMs;
		return "stands";
	}

	/** F11: the second finder agreed (or could not load): "gone" is verified from the first unverified none; both rungs proven for none. */
	private verifiedGone(): "stands" {
		this.secondOpinion = "done";
		this.goneFrom = this.unverifiedFrom;
		this.unverifiedFrom = null;
		this.soNone = null;
		return "stands";
	}

	detectForVideo(image: HTMLVideoElement | HTMLCanvasElement, timestampMs: number): FaceLandmarkerResult {
		const t = this.now();
		this.firstFrameMs ??= t;
		this.wakeLazy(t);
		let res: FaceLandmarkerResult | undefined;
		let by = "Z";
		let unverified = false;
		this.answerAt = null;
		for (let i = 0; i < this.rungs.length; i++) {
			const r = this.rungs[i];
			if (r.status !== "ready") continue;
			const chk = this.copyCheck(r, t);
			if (chk === "dropped") continue;
			if (chk === "unverified") {
				unverified = true;
				by = r.def.name;
				break;
			}
			res = chk === "stands" ? { faceLandmarks: [] } : this.ask(r, image, timestampMs, t);
			if (!res) continue;
			if (res.faceLandmarks?.[0]?.length) this.foundOn(r, image, t);
			else {
				const v = this.noFaceOn(r, image, timestampMs, t);
				if (v === "unverified") {
					// F11: not knowledge: the assumed box answers and the face is not known.
					res = undefined;
					unverified = true;
					by = r.def.name;
					break;
				}
				if (v === "dropped") {
					res = undefined;
					this.answerAt = null;
					continue;
				}
				if (v !== "stands") {
					res = v;
					const j = this.rungs.findIndex((x, k) => k > i && x.status === "ready");
					by = j >= 0 ? this.rungs[j].def.name : r.def.name;
					if (j >= 0) this.foundOn(this.rungs[j], image, t);
					break;
				}
			}
			by = r.def.name;
			break;
		}
		this.wakeLazy(t);
		if (by !== this.current) {
			if (this.changes.length < 50) this.changes.push({ atMs: Math.round(t - this.firstFrameMs), from: this.current, to: by, why: this.whyOf(by) });
			this.current = by;
		}
		this.known = by !== "Z" && !unverified;
		if (res) return res;
		if (!this.assumeFace) return { faceLandmarks: [] };
		return { faceLandmarks: [this.lastBox ?? boxCorners(0.5 - ASSUMED_BOX_W / 2, 0.5 - ASSUMED_BOX_H / 2, 0.5 + ASSUMED_BOX_W / 2, 0.5 + ASSUMED_BOX_H / 2)] };
	}

	private whyOf(to: string): string {
		if (to !== "Z") return "ready";
		const r = this.rungs.find((x) => x.def.name === this.current);
		return r?.dropped ?? (r ? "no fresh answer" : "no rung ready");
	}

	/** F4: the box rung Z would answer now (the last found face's region box, else the assumed box), for a frame with no finder call. */
	keptBox(): FaceLandmarkerPoint[] {
		return this.lastBox ?? boxCorners(0.5 - ASSUMED_BOX_W / 2, 0.5 - ASSUMED_BOX_H / 2, 0.5 + ASSUMED_BOX_W / 2, 0.5 + ASSUMED_BOX_H / 2);
	}

	/** The rung that answered the newest frame ("Z": the assumed box). */
	rung(): string {
		return this.current;
	}

	/** F5: when the answer behind the newest frame was asked (on this ladder's clock), null on rung Z: a new value is a new answer. */
	answerAtMs(): number | null {
		return this.answerAt;
	}

	/**
	 * F11: the ladder-clock time of the first unverified "no face" of a "gone" a second finder has since verified (null: none). A
	 * display sets its deadline clock back to this moment (PulseDisplay.noteFaceGoneFrom): the span was a wall, not a face.
	 */
	faceGoneFromMs(): number | null {
		return this.goneFrom;
	}

	/** Whether a finder that ran answered the newest frame (false on rung Z, on an unverified none, and before the first frame). */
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
			unverifiedMs: this.unverifiedFrom == null || f0 == null ? null : Math.round(this.unverifiedFrom - f0),
			goneFromMs: this.goneFrom == null || f0 == null ? null : Math.round(this.goneFrom - f0),
			slowThread: this.slowThread,
			held: this.held,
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

/** F6: the default kept copy: the frame drawn into a canvas LADDER_COPY_W wide at most (null with no document or no 2D context). */
export function copyFrame(image: HTMLVideoElement | HTMLCanvasElement, reuse: HTMLCanvasElement | null): HTMLCanvasElement | null {
	const v = image as HTMLVideoElement;
	const w0 = v.videoWidth || (image as HTMLCanvasElement).width || 0;
	const h0 = v.videoHeight || (image as HTMLCanvasElement).height || 0;
	if (!w0 || !h0 || typeof document === "undefined") return null;
	const w = Math.min(LADDER_COPY_W, w0);
	const h = Math.max(1, Math.round((h0 * w) / w0));
	const c = reuse ?? document.createElement("canvas");
	if (c.width !== w) c.width = w;
	if (c.height !== h) c.height = h;
	const ctx = c.getContext("2d");
	if (!ctx) return null;
	ctx.drawImage(image, 0, 0, w, h);
	return c;
}

/**
 * F6: the canvas MediaPipe would make for itself (its own rule: an OffscreenCanvas where it exists, except Safari before 17,
 * else a canvas element), made here so the ladder hears webglcontextlost on it. Null where neither exists.
 */
export function finderCanvas(): { canvas: HTMLCanvasElement | OffscreenCanvas; lost: () => boolean } | null {
	const ua = typeof navigator !== "undefined" ? navigator.userAgent ?? "" : "";
	const safari = ua.includes("Safari") && !ua.includes("Chrome");
	const ver = ua.match(/Version\/([\d]+).*Safari/);
	const offscreen = typeof OffscreenCanvas !== "undefined" && (!safari || (ver != null && parseInt(ver[1], 10) >= 17));
	let canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
	if (offscreen) canvas = new OffscreenCanvas(1, 1);
	else if (typeof document !== "undefined") canvas = document.createElement("canvas");
	if (!canvas) return null;
	let lostSeen = false;
	try {
		(canvas as EventTarget).addEventListener?.("webglcontextlost", () => {
			lostSeen = true;
		});
	} catch {
		// no events: isContextLost below still answers
	}
	const c = canvas;
	// The finder's own context, read once after it is made (getContext of the same type returns it, never a second one).
	let gl: { isContextLost?: () => boolean } | null | undefined;
	return {
		canvas: c,
		lost: () => {
			if (lostSeen) return true;
			if (gl === undefined) {
				try {
					gl = ((c as HTMLCanvasElement).getContext("webgl2") as unknown as { isContextLost?: () => boolean } | null) ?? null;
				} catch {
					gl = null;
				}
			}
			return gl != null && typeof gl.isContextLost === "function" && gl.isContextLost();
		},
	};
}

/** Rung A, the library's own finder: a face model preloadRppg started, else MediaPipe FaceLandmarker from its CDN (F6: on a canvas whose lost context the ladder hears). */
export function mediaPipeRung(options?: LoadFaceLandmarkerOptions): LadderRung {
	return {
		name: "A",
		// S2 F15b: on a slow thread MediaPipe loads and runs only in its worker, as this rung answering asynchronously.
		offThread: async () => {
			const w = await createWorkerFaceFinder(options);
			return w ? asyncLadderFinder(w) : null;
		},
		load: async () => {
			const pre = await (takePreloadedFaceModel() ?? Promise.resolve(null));
			if (pre) return pre;
			const fc = options?.canvas ? null : finderCanvas();
			const f = (await loadFaceLandmarker(fc ? { ...options, canvas: fc.canvas } : options)) as LadderFinder | null;
			if (f && fc) f.contextLost = fc.lost;
			return f;
		},
	};
}

/** S2 F15b: what asyncLadderFinder needs of a worker finder (faceFinderWorker.ts AsyncFaceFinder). */
export type AsyncFinderLike = {
	readonly busy: boolean;
	request(image: ImageBitmap | HTMLCanvasElement, atMs: number): void;
	take(): { atMs: number; landmarks: FaceLandmarkerPoint[] | null; blendshapes?: { categoryName: string; score: number }[] }[];
	close(): void;
	readonly error: string | null;
};

/**
 * S2 F15b: a worker finder as a ladder rung that answers asynchronously (latestAnswer). Each ask hands the newest picture over
 * (one in flight, the newest waiting one wins); an answer carries the ladder-clock time its picture was sent and how long it
 * took. The page thread pays one bitmap a send. A worker error is thrown at the next ask (the ladder drops a rung that throws).
 */
export function asyncLadderFinder(f: AsyncFinderLike, opts: { now?: () => number; bitmap?: (image: HTMLVideoElement | HTMLCanvasElement) => Promise<ImageBitmap | HTMLCanvasElement> } = {}): LadderFinder {
	const now = opts.now ?? (() => performance.now());
	const bitmap = opts.bitmap ?? ((image) => createImageBitmap(image as CanvasImageSource as HTMLCanvasElement));
	let last: FinderAnswer | null = null;
	let queued: HTMLVideoElement | HTMLCanvasElement | null = null;
	let sending = false;
	let closed = false;
	// S3-2 K62: the send waits for the end of the caller's turn, so a picture asked later in the same turn (the ladder's copy
	// check, after it read a none) replaces the frame before anything is sent: a copy check costs one ask, not two.
	let scheduled = false;
	const schedule = () => {
		if (scheduled) return;
		scheduled = true;
		Promise.resolve().then(() => {
			scheduled = false;
			pump();
		});
	};
	const drain = () => {
		for (const r of f.take()) {
			const landmarks = r.landmarks && r.landmarks.length ? r.landmarks : null;
			last = { atMs: r.atMs, tookMs: Math.max(0, now() - r.atMs), landmarks, ...(landmarks && r.blendshapes?.length ? { blendshapes: r.blendshapes } : {}) };
		}
	};
	const pump = () => {
		if (closed || sending || f.busy || !queued) return;
		const img = queued;
		queued = null;
		sending = true;
		const at = now();
		try {
			self.onSend?.(img, at);
		} catch {
			// the ladder's copy is optional
		}
		bitmap(img).then(
			(b) => {
				sending = false;
				if (closed || f.busy) (b as ImageBitmap).close?.();
				else f.request(b, at);
			},
			() => {
				sending = false;
			},
		);
	};
	const self: LadderFinder = {
		detectForVideo(image: HTMLVideoElement | HTMLCanvasElement): FaceLandmarkerResult {
			if (f.error) throw new Error(f.error);
			drain();
			queued = image;
			schedule();
			return { faceLandmarks: last?.landmarks ? [last.landmarks] : [] } as FaceLandmarkerResult;
		},
		latestAnswer(): FinderAnswer | null {
			drain();
			schedule();
			return last;
		},
		close(): void {
			closed = true;
			f.close();
		},
	} as LadderFinder;
	return self;
}
