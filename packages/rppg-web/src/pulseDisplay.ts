/**
 * What the screen shows from the pulse check's shown numbers, so every app shows the same thing.
 *
 * The structure is Apple's: one number, accuracy chosen over availability, and the latest reading kept on screen with
 * its age when no fresh one comes (Apple, Heart rate, calorimetry and activity on Apple Watch, November 2024; other
 * wearables show the latest value the same way). Where it differs from Apple, it differs on our own measurement: Apple
 * shows the best reading of each 5 s block, and on this check's numbers that shows a value up to 10 s old, which was
 * right (within 5 bpm of a finger reference) 86.1% of the time on recorded webcam captures against 92.3% for the median
 * of the last 5 s updated every second. That median kept the accuracy of the newest number and jumped 3 bpm or more 1.6
 * times a minute, against 2.6 for Apple's block and 7.7 for the raw newest number.
 *
 * Changes no reading: it only decides which of the check's numbers is on screen and how it is labelled.
 */

/** Numbers within this long of the newest one form the median on screen (measured above). */
import type { ReadingSource } from "./pulseReading";

export const PULSE_DISPLAY_MEDIAN_MS = 5000;

/**
 * A number stays live this long after the newest one, as Apple keeps a value current for its 5 s block. Measured on
 * recorded webcam captures against a finger reference: live for 2 s, a number on 39.3% of seconds, 92.3% within 5 bpm;
 * 5 s, 44.6% and 90.1%; 10 s, 51.1% and 86.8%. 5 s is the longest that keeps 90 of 100 numbers within 5 bpm.
 */
export const PULSE_DISPLAY_LIVE_MS = 5000;
/** With `follow`, how recent the number on screen must be to be followed from: 15 s, three refreshes of 5 s. */
export const PULSE_DISPLAY_FOLLOW_FRESH_MS = 15000;
/**
 * With `hystBpm`: a change smaller than hystBpm shows once the new number has differed from the one on screen in the
 * same direction for this long, so a steady heart does not flicker by 1 bpm and a slow true drift still reaches the screen.
 */
export const PULSE_DISPLAY_HYST_HOLD_MS = 3000;

/**
 * With `smoothS`: the number on screen changes only when the smoothed value is this far from it (bpm), then goes to it.
 * 1 bpm gave 9.4 changes a minute on recorded lab webcam sessions, 3 bpm made every change a 3 bpm jump; 2 holds a
 * steady heart (70 +- 1) still and follows a 14 bpm step within 5 bpm in 3 s.
 */
export const PULSE_DISPLAY_BAND_BPM = 2;

/**
 * Up to this long after the last number the value is shown greyed as recent; after it, as the last reading with its age.
 * At rest a true heart rate (finger reference) stays within 5 bpm of itself for 10 s in 85% of cases and for 30 s in 67%,
 * so past 10 s it is a past reading, not the current rate.
 */
export const PULSE_DISPLAY_RECENT_MS = 10_000;

/**
 * How often the number on screen may change, as Apple Heart Rate updates while it measures. Replayed on real-device
 * recordings (the 30 s recent stage): changes of the number per minute on a laptop 8.2 to 4.1 and a phone 8.9 to 4.2,
 * seconds with a number and error against typed watch readings unchanged; on recorded lab webcam sessions 6.79 to 6.88 bpm
 * against a finger. Off (0) unless set: `new PulseDisplay({ showEveryMs: PULSE_DISPLAY_SHOW_EVERY_MS })`.
 */
export const PULSE_DISPLAY_SHOW_EVERY_MS = 5000;

/**
 * The display settings the received phone, laptop and Mac recordings chose: a number on screen
 * changes at most every 5 s (as Apple Heart Rate updates while it measures), stays greyed as recent for 30 s after the
 * newest (more seconds with a number at an unchanged error against watch readings), and moves 60% of the way to each
 * new median (fewer jumps over 5 bpm on every device, every watch reading still within the bar). An app passes it as
 * is: `new PulseDisplay(PULSE_DISPLAY_RECOMMENDED)`. The constructor's own defaults stay the plain behaviour.
 */
export const PULSE_DISPLAY_RECOMMENDED = Object.freeze({
	recentMs: 30_000,
	showEveryMs: PULSE_DISPLAY_SHOW_EVERY_MS,
	follow: 0.6,
});

/** How far a reading on screen can be trusted (pulseReading.ts): calibrated per device kind on received references. */
export type ReadingLevel = "low" | "medium" | "high";

/** The lowest tier (pulseReading.ts, 0 to 5) of each level; null: the kind has no such level. */
export type LevelCuts = { high: number | null; medium: number | null };

/** The cuts before any calibration: high is a proven number with no flag and a still head; medium a full window that agrees. */
export const UNCALIBRATED_LEVEL_CUTS: Readonly<LevelCuts> = Object.freeze({ high: 5, medium: 3 });

/**
 * Level v2: the cuts of a kind with fewer than 5 proven references of its own, and of any unknown kind: the
 * pooled cuts without high (a proven number is medium, a window line low). No kind is high without 5 of its own.
 */
export const UNTESTED_LEVEL_CUTS: Readonly<LevelCuts> = Object.freeze({ high: null, medium: 4 });

/** A number held on screen longer than this is a past reading: level low whatever it was (held 11 to 30 s, 38% within 5 bpm). */
export const READING_HELD_LOW_MS = 10_000;

/** The level of a tier under a kind's cuts: high at cuts.high or more, medium at cuts.medium or more, else low. */
export function levelOf(tier: number, cuts: Readonly<LevelCuts> = UNCALIBRATED_LEVEL_CUTS): ReadingLevel {
	if (cuts.high != null && tier >= cuts.high) return "high";
	if (cuts.medium != null && tier >= cuts.medium) return "medium";
	return "low";
}

/**
 * The display's state machine (copy of live heart-rate apps on watches and rings), on when
 * the caller passes the best current estimate with each push: MEASURING until the first number, LIVE while numbers are
 * fresh, HELD with the last number shown as current until a new one (forced at READING_FORCE_GAP_MS), NO FACE with
 * "No face in view" and the last number. `showAge` true asks the app to label the age (`ageText`): on every number that
 * is not live, from the first second (the last stored reading while measuring, the last number with no face); never
 * while a face is in view (LIVE, HELD: the forced number keeps every number under READING_FORCE_GAP_MS). The stored
 * reading is the session's rememberRate (localStorage on the device only, off with rememberRate false), via setLast.
 * PAUSED (READING_PAUSE_ON_GAP): the camera off by evidence (`view`'s camera "off": its track ended or muted, the page hidden):
 * both clocks are paused and the last number stays with its age; the app says "Paused".
 */
export type DisplayState = "measuring" | "live" | "held" | "noFace" | "paused";

/** A number this fresh is LIVE: a new one every read, about every second (Apple's in-app rate), with a read's jitter. */
export const READING_LIVE_MS = 2_000;
/** With a face in view this long and no number yet, the best current estimate is shown whatever its level. */
export const READING_FORCE_FIRST_MS = 30_000;
/**
 * Fixed room before READING_FORCE_FIRST_MS: the forced first number is set by 29 s of face time, so the screen's own update
 * (the page's next paint, its once-a-second record) still lands before 30 s. With room of one call only (about 0.4 s at the
 * host's 250 ms tick) it was painted 30.2 to 31.4 s after the camera started in automated browser tests.
 * The same on every device: it is time on the face clock, not a device's rate.
 */
export const READING_FORCE_FIRST_ROOM_MS = 1_000;
/**
 * The face finder's start-up: "no face" answers from the camera's first frame to the first "face" count as face time up to
 * this much (the finder loading and searching is the device's wait, not the person's). Measured in automated browser tests: the first
 * "face" came 0.2 to 1.6 s after the first frame. Over it, the wait is taken as the person not yet in view,
 * so a person who arrives late never gets a forced number before about 24 s of their own face time.
 */
export const READING_START_NO_FACE_MS = 2_000;
/**
 * The device's start-up before its first analysed frame (RppgSession.cameraState() "off" with no call alive yet: the engine and
 * the face finder loading) is face time up to this much, with or without faceFrom (a display wired by hand starts the clock at
 * its first call), counted from the first call. Measured in automated browser tests: the face clock started up to 3.4 s after
 * the first frame on 4 to 8 frame a second devices. Over it, the camera is taken as off: a camera that sends nothing for longer is no face time.
 */
export const READING_START_OFF_MS = 5_000;
/** With a face in view, never longer than this between new numbers: the best current estimate is shown at the lowest level. */
export const READING_FORCE_GAP_MS = 60_000;
/**
 * The two forced rules count face time: the wall time in which the camera is on and the last analysed frame found a face
 * (the person's deadline is wall time with a face; a frame that does not arrive is no evidence that the face left). Each
 * push carrying the best estimate and each view with a face adds the whole step since the call before, however long, unless
 * the camera was off by evidence (`view`'s camera "off").
 */
export const READING_FACE_STEP_MAX_MS = 2_000;
/**
 * The forced rules' margin (with frame holes a margin of one step fired up to 0.7 face-s late): they fire when the next call
 * could pass the bound, and the next call's length is unknown, so the margin is READING_FORCE_MARGIN_FACTOR times the longest
 * step of the last READING_FORCE_MARGIN_CALLS steps (one step alone undershoots at any jitter: 0.3 s then 1.2 s), never more
 * than READING_FORCE_MARGIN_MAX_MS (a forced number never before 25 s of face time unless the camera is starved).
 */
export const READING_FORCE_MARGIN_CALLS = 10;
export const READING_FORCE_MARGIN_FACTOR = 1.5;
export const READING_FORCE_MARGIN_MAX_MS = 5_000;
/**
 * While the camera is starved (`view`'s camera "starved": under 2 analysed frames a second over the last 5 s), no proven number
 * can come in time and the page's next call has no promised time, so the two forced rules fire early: with no number on screen
 * any estimate READING_FORCE_GAP_MS old or less is due at once; a number on screen is re-committed by the 60 s rule's own pick
 * once it is this old on the face clock, one call early as the other forced rules (the margin), so a page thread that stalls
 * right after a call still leaves a number under READING_FORCE_GAP_MS old. Outside the starved state both rules are unchanged.
 */
const READING_STARVED_RECOMMIT_MS = 15_000;
/**
 * The starved state's number: while starved, a number the display commits is the first of: the newest reading of
 * tier 1 or more made while frames came at 6 a second or more (camera "alive", not "slow"; STARVED_ANCHOR_MAX_MS old at most); the stored
 * or earlier reading; else STARVED_PRIOR_BPM with source "prior" (an episode pick made by frames was right at chance, 13 to 16% against
 * 14.6% uniform, so it was deleted). Re-committed by the forced rules' clocks (at most
 * READING_FORCE_GAP_MS apart). Outside the starved state none of it is read. Rule count: 1 added (this chain), 1 deleted (the starved
 * re-pick from the 60 s rule's estimate).
 */
const STARVED_ANCHOR_MAX_MS = 300_000;
/** The camera state is read at views, up to a call old at a push (READING_FACE_STEP_MAX_MS): the rate's 5 s history plus that margin. */
const STARVED_ANCHOR_HISTORY_MS = 5_000 + READING_FACE_STEP_MAX_MS;
const STARVED_PRIOR_BPM = 72;
/**
 * The 72 prior (no number on screen, no non-prior link in the chain) shows once the camera is starved and the first-number clock
 * has run this much face time, not at the 30 s clock, which left no margin for call jitter (T2a: first number 31.5 s against a
 * 30.5 s deadline). The logged cameras turn starved only about 18 s in, so the time since the start is the clock, not the time
 * starved. 20 s: the longest call step in the T2a logs is a few seconds, so 10 s of room to the 30 s clock covers it.
 * The 20 s is a code margin measured on the T2a logs, not a rule on the earliest first number. The prior can show sooner: when a fresh
 * estimate exists and the camera is starved, the first number is not later than the estimate's own time (commit 699d7ef; the
 * Windows Chromium files d37c14ea and b2443277 read later without it). The first number still lands by 30 s on every kind.
 */
const STARVED_PRIOR_FIRST_MS = 20_000;
/**
 * Product rule: with the state machine on, a number at level low (an unproven reading) never goes on screen as it
 * comes; it is the best estimate the two forced rules show at READING_FORCE_FIRST_MS and READING_FORCE_GAP_MS of face time.
 * Medium and high numbers show live at once. So certain readings come fast and uncertain ones only at the forced points.
 * false: every tier shows as it comes (the C build of). One constant.
 */
export const READING_LOW_WAITS = true;
/**
 * The camera off by evidence (a gap over 10 s is common, most often a hidden page): over READING_FACE_STEP_MAX_MS after the last
 * frame with a face the forced clocks are paused (they count face time only) and the view is PAUSED with the last number and
 * its age, never a blank. false: such a view reads NO FACE, as before. One constant.
 */
export const READING_PAUSE_ON_GAP = true;
/**
 * Return after a long gap (most long gaps on a phone are a hidden page while another app is read): after this long without
 * a frame with a face, the 30 s first-number clock restarts on frames. A number on screen READING_FORCE_GAP_MS old or less
 * stays on screen, HELD and shown as current (face back is LIVE or HELD), until a new number or the
 * restarted clock's forced one; an older number becomes the last reading with its age. A shorter gap resumes both clocks
 * where they paused (a number over READING_FORCE_GAP_MS old still retires, as before).
 */
export const READING_RETURN_RESTART_MS = 10_000;
/**
 * The return moment: on every visibilitychange to visible (the host's own listener) and on markReturn(), the return step runs
 * whatever the frames did while the page was hidden and however short the gap: the 30 s first-number clock restarts, and the
 * number on screen stays HELD under READING_FORCE_GAP_MS or becomes the last reading with its age over it. Without it a burst that read the whole hidden span left no hole, so no return was
 * seen and the next number came at the old number's 60 s floor (41 and 46 face-s after the return in returnMoment.test.ts).
 * false: a return is seen from the frames only, as before. One constant.
 */
export const READING_RETURN_ON_VISIBLE = true;
/**
 * A number this display moved to the last reading at a return is labelled with its age only from this age on (counted from
 * when it went on screen): under it the number shows as current, as a held number does. A reading stored by an earlier
 * session (setLast) keeps its label from the first second.
 */
export const READING_AGE_LABEL_MS = 60_000;
/**
 * Rule S: with low numbers waiting, a low best still shows early, at level low and not forced,
 * once every best over the last READING_LOW_STEADY_MS of face time is within READING_LOW_STEADY_BPM of it and no hole lies
 * inside. 0: off (every low number waits for the forced points).
 */
export const READING_LOW_STEADY_MS = 0;
/**
 * The same reading rule: when a number is due and no fresh estimate exists (after a gap, or the engine has no rate), the newest best
 * estimate is shown whatever its age, at the lowest level, rather than nothing (it replaces the earlier wait for a fresh run).
 */
export const READING_FORCE_ANY_BEST = true;
export const READING_LOW_STEADY_BPM = 3;
/**
 * The one age label of the SDK, in whole units: seconds under a minute ("20 s ago"), then "1 min ago", "2 h ago",
 * "3 days ago", "1 week ago", "5 months ago", "1 year ago". 75 s is "1 min ago", never "75 s".
 */
export function formatAge(ageMs: number): string {
	const sec = Math.max(0, Math.floor(ageMs / 1000));
	const min = Math.floor(sec / 60);
	const h = Math.floor(min / 60);
	const d = Math.floor(h / 24);
	const unit = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many} ago`;
	if (min < 1) return `${sec} s ago`;
	if (h < 1) return `${min} min ago`;
	if (d < 1) return `${h} h ago`;
	if (d < 7) return unit(d, "day");
	if (d < 30) return unit(Math.floor(d / 7), "week");
	if (d < 365) return unit(Math.floor(d / 30), "month");
	return unit(Math.floor(d / 365), "year");
}

/**
 * Where the number on screen came from (fallback chain): the reading's own source (links 1 to 3), "last" (link 4: the last number
 * this display showed, or the stored last reading), null when unknown. No generic number exists (the
 * population rate was deleted, never a constant).
 */
export type DisplaySource = ReadingSource | "last" | null;

/**
 * The camera at a view, as the session reports it (RppgSession.cameraState): "alive", frames arrive; "starved", the camera on
 * and under 2 analysed frames a second over the last 5 s (the forced rules fire early, READING_STARVED_RECOMMIT_MS); "off", by
 * evidence (track ended or muted, page hidden): the view is PAUSED and the clocks stop.
 */
export type CameraState = "alive" | "slow" | "starved" | "off";

/** Before the first proven reading, the followed number stays on screen until the tracker rate differs from it by more than this many bpm. */
export const FOLLOW_HOLD_BPM = 5;
/** A reading of this tier or more is proven (pulseReading.ts readingClass); the display's following of the tracker rate ends at the first one. */
export const PULSE_DISPLAY_PROVEN_TIER = 4;

/**
 * With tiered pushes, `tier` and `level` say how far the number on screen can be trusted (null for a reading from setLast).
 * With the state machine, `atMs` is when the number on screen was set (a new number changes it) and `source` where it came from.
 */
type Levelled = { tier?: number | null; level?: ReadingLevel | null; state?: DisplayState; forced?: boolean; showAge?: boolean; ageText?: string; atMs?: number; source?: DisplaySource };

export type PulseDisplayView =
	| { kind: "measuring"; reason?: "noFace" | "noFrames"; state?: DisplayState; held?: { bpm: number; atMs: number; agoS: number; showAge: boolean; ageText?: string } }
	| ({ kind: "live"; bpm: number } & Levelled)
	| ({ kind: "recent"; bpm: number; agoS: number } & Levelled)
	| ({ kind: "last"; bpm: number; agoS: number } & Levelled);

export class PulseDisplay {
	private numbers: { atMs: number; bpm: number }[] = [];
	private shown: { atMs: number; bpm: number } | null = null;
	private readonly recentMs: number;
	private readonly showEveryMs: number;
	private lastRefreshMs = Number.NEGATIVE_INFINITY;
	private readonly follow: number;
	private readonly medianMs: number;
	private readonly hystBpm: number;
	/** With `hystBpm`: since when, and in which direction, the new number has differed by less than hystBpm, or null. */
	private hystPending: { dir: number; sinceMs: number } | null = null;
	private last: { bpm: number; atMs: number } | null = null;
	/** The last reading came from a return of this session (READING_AGE_LABEL_MS), not from setLast. */
	private lastFromReturn = false;
	private readonly smoothS: number;
	private readonly bandBpm: number;
	/** With `smoothS`: the smoothed number and the time of the push that set it, or null before the first number. */
	private smooth: { x: number; atMs: number } | null = null;
	/** With tiered pushes: the tier of the number on screen, or null; and whether any push carried a tier. */
	private shownTier: number | null = null;
	private tiered = false;
	private readonly levelCuts: Readonly<LevelCuts>;
	/** The state machine (a push carried the best estimate): when the display began, the newest best estimate, a forced number. */
	private machine = false;
	private startMs: number | null = null;
	private best: { atMs: number; bpm: number; tier: number | null; source: DisplaySource } | null = null;
	/** The source of the number on screen, and the last number this display showed (link 4, kept across a restart). */
	private shownSource: DisplaySource = null;
	private lastShownBpm: number | null = null;
	/** Rule S: the bests of the current steady run on face time (READING_LOW_STEADY_MS), and the face time it began. */
	private steadyRun: { faceMs: number; bpm: number }[] = [];
	private steadyFromMs: number | null = null;
	private readonly lowSteadyMs: number;
	private forced = false;
	/**
	 * Following the pulse check's tracker (rule trackerFirstNumber): the newest tracker rate pushed, the newest number
	 * pushed, and whether a proven reading has been pushed (it ends the following for this display's life; a reset does
	 * not clear it, as PulseCheck's own tracker is kept across resets).
	 */
	private followRate: number | null = null;
	private followPushed: number | null = null;
	private followDone = false;
	/** The number held on screen in the zone before the first proven reading (FOLLOW_HOLD_BPM); null at a face loss, with no number, or once the zone ends. */
	private followHeld: number | null = null;
	/** A push has carried the `tracker` argument (null included); until one does the display follows nothing. */
	private followFed = false;
	/** Face time (READING_FACE_STEP_MAX_MS): the total, the last call's time, whether it had a face and the camera at the last view, and the face time at the first-number clock's start and at the newest number. */
	private faceMs = 0;
	private tickMs: number | null = null;
	private tickFace = true;
	private tickCamera: CameraState = "alive";
	/** The last READING_FORCE_MARGIN_CALLS steps between two calls with the camera on (step > 0), for the forced rules' margin. */
	private steps: number[] = [];
	/** The last call with a face in view (a frame reached the check), for READING_PAUSE_ON_GAP. */
	private frameAtMs: number | null = null;
	private faceAtStartMs = 0;
	private faceAtNewMs = 0;
	/** faceFrom: the moment the camera's first frame was there, credited as face time at the first call with a face (null: none pending). */
	private faceFromMs: number | null = null;
	private firstCallMs: number | null = null;
	/** The first call with the camera not "off" (the device's start-up ends there; READING_START_OFF_MS). */
	private firstLiveMs: number | null = null;
	/**
	 * A number kept on screen through a return (READING_RETURN_RESTART_MS, the return moment): the restarted first-number
	 * clock also forces a new one, and the kept number retires with its age once over READING_FORCE_GAP_MS old. Cleared by
	 * the next new number.
	 */
	private heldThroughReturn = false;
	/** The newest tier 1 or more reading made at 6 frames a second or more; since when the camera has been on. */
	private anchor: { atMs: number; bpm: number; source: DisplaySource } | null = null;
	private aliveSinceMs: number | null = null;
	/**
	 * `recentMs`: how long a number stays on screen as recent after the newest, PULSE_DISPLAY_RECENT_MS by default. With
	 * rule clearWindows the recent stage held 20 s on recorded lab webcam sessions at an error no higher than 10 s without
	 * it, with more seconds on screen and fewer numbers on no-pulse copies.
	 */
	/**
	 * `follow`: at each refresh the shown number moves this share of the way from the number on screen to the new median
	 * (1, the default, goes straight there). A smoothed number, as wearables show: with 0.6 on real recordings and a
	 * public lab set with a finger sensor updates over 5 bpm fell from 23% to 10% on a Mac, 6% to 2% on laptops, 7% to 0% on
	 * phones and 10.8% to 6.0% in the lab, every watch reference staying within the bar and lab within-bar 80.8% to 80.4%.
	 * A number older than PULSE_DISPLAY_FOLLOW_FRESH_MS is not followed from: the median shows as it is.
	 */
	/**
	 * `medianMs`: the numbers within this long of the newest form the median, PULSE_DISPLAY_MEDIAN_MS by default; 0 shows
	 * the newest number alone (for a check whose own tracker already smooths). `hystBpm`: at a refresh the number on
	 * screen changes only when the new one differs from it by hystBpm or more, or has differed by less for
	 * PULSE_DISPLAY_HYST_HOLD_MS in the same direction; 0, the default, is off. Both change nothing unless set.
	 */
	constructor(
		options: {
			recentMs?: number;
			showEveryMs?: number;
			follow?: number;
			medianMs?: number;
			hystBpm?: number;
			smoothS?: number;
			bandBpm?: number;
			/** The level cuts of the device kind (kindDisplayOptions); UNCALIBRATED_LEVEL_CUTS when left out. Read only with tiered pushes. */
			levelCuts?: Readonly<LevelCuts>;
			/** Rule S's steady run in face time (READING_LOW_STEADY_MS by default; 0 off). */
			lowSteadyMs?: number;
		} = {},
	) {
		this.levelCuts = options.levelCuts ?? UNCALIBRATED_LEVEL_CUTS;
		const ls = options.lowSteadyMs ?? READING_LOW_STEADY_MS;
		if (!(ls >= 0 && Number.isFinite(ls)))
			throw new RangeError(`PulseDisplay lowSteadyMs must be 0 or more, not ${ls}`);
		this.lowSteadyMs = ls;
		this.recentMs = options.recentMs ?? PULSE_DISPLAY_RECENT_MS;
		this.showEveryMs = options.showEveryMs ?? 0;
		const f = options.follow ?? 1;
		if (!(f > 0 && f <= 1))
			throw new RangeError(`PulseDisplay follow must be in (0, 1], not ${f}`);
		this.follow = f;
		const m = options.medianMs ?? PULSE_DISPLAY_MEDIAN_MS;
		if (!(m >= 0 && Number.isFinite(m)))
			throw new RangeError(`PulseDisplay medianMs must be 0 or more, not ${m}`);
		this.medianMs = m;
		const h = options.hystBpm ?? 0;
		if (!(h >= 0 && Number.isFinite(h)))
			throw new RangeError(`PulseDisplay hystBpm must be 0 or more, not ${h}`);
		this.hystBpm = h;
		const sm = options.smoothS ?? 0;
		if (!(sm >= 0 && Number.isFinite(sm)))
			throw new RangeError(`PulseDisplay smoothS must be 0 or more, not ${sm}`);
		this.smoothS = sm;
		const bb = options.bandBpm ?? PULSE_DISPLAY_BAND_BPM;
		if (!(bb >= 0 && Number.isFinite(bb)))
			throw new RangeError(`PulseDisplay bandBpm must be 0 or more, not ${bb}`);
		this.bandBpm = bb;
	}

	/**
	 * One read of the check: the number it shows now (shownPulseBpm), or null when it shows none. With `tier` (the session's
	 * `reading.tier`), a higher tier than the number on screen replaces it at once (the median and smoothing start over); a
	 * lower one waits while the higher is at most PULSE_DISPLAY_LIVE_MS old, then takes over the same way; equal tiers go
	 * the usual way. Without `tier` nothing changes.
	 *
	 * `best` (passing it, null included, turns on the state machine): the best current estimate whatever its level, the
	 * session's `reading.bpm` or else the engine's rate (`metrics.bpm`). With a face in view it forces a number at
	 * READING_FORCE_FIRST_MS when none has shown, and READING_FORCE_GAP_MS after the last new one, at the lowest level.
	 * `source` (Metrics.reading.source): where the number came from; a "prior" never replaces a spectral best newer than
	 * READING_FORCE_GAP_MS.
	 */
	push(
		atMs: number,
		bpm: number | null,
		tier?: number | null,
		best?: number | null,
		source?: ReadingSource | null,
		/**
		 * The pulse check's tracker rate at this read (Metrics.trackerBpm), as the metrics give it: a number, null with none,
		 * left out (undefined) when the session does not follow the tracker. Until a proven reading (tier
		 * PULSE_DISPLAY_PROVEN_TIER or more) is pushed, a number on screen shows the newest tracker rate pushed, else the
		 * newest number pushed, at every view. It changes only the number in the view: never when a number shows, its
		 * state, tier, level or source, and never what the display keeps (the forced rules and the median run on the
		 * pushed numbers). A display never handed the argument is as without it.
		 */
		tracker?: number | null,
	): void {
		// An app that never hands in the tracker rate gets the display unchanged (never a fallback no run tested).
		if (tracker !== undefined) this.followFed = true;
		if (tracker != null && Number.isFinite(tracker) && tracker > 0) this.followRate = tracker;
		if (bpm != null && Number.isFinite(bpm) && bpm > 0) this.followPushed = bpm;
		if (tier != null && Number.isFinite(tier) && tier >= PULSE_DISPLAY_PROVEN_TIER) this.followDone = true;
		if (best !== undefined) {
			// A proven-or-better reading made while frames came fast is the starved state's anchor.
			if (bpm != null && Number.isFinite(bpm) && bpm > 0 && tier != null && tier >= 1 && this.tickCamera === "alive" && this.aliveSinceMs != null && atMs - this.aliveSinceMs >= STARVED_ANCHOR_HISTORY_MS)
				this.anchor = { atMs, bpm, source: source ?? null };
			this.machine = true;
			this.tiered = true;
			this.startMs ??= atMs;
			this.tick(atMs, null, null);
			const own = bpm != null && Number.isFinite(bpm);
			const b = own ? bpm : best;
			const src: DisplaySource = source ?? (own ? null : "engine");
			const keepSpectral = src === "prior" && this.best != null && this.best.source !== "prior" && atMs - this.best.atMs <= READING_FORCE_GAP_MS;
			if (b != null && Number.isFinite(b) && b > 0 && !keepSpectral) {
				// The tier of the best: the push's own tier for its number; a best handed in without a number is the engine's rate (tier 0).
				this.best = { atMs, bpm: b, tier: own ? (tier != null && Number.isFinite(tier) ? tier : null) : 0, source: src };
				this.steadyAdd(b);
			}
		}
		if (bpm == null || !Number.isFinite(bpm)) return;
		// READING_LOW_WAITS: a low number is the best estimate only (kept above), shown by the forced rules (or by rule S once steady).
		if (this.machine && READING_LOW_WAITS && tier != null && Number.isFinite(tier) && levelOf(tier, this.levelCuts) === "low" && !this.steadyNow()) return;
		if (tier != null && Number.isFinite(tier)) {
			this.tiered = true;
			if (this.shown && this.shownTier != null && (tier !== this.shownTier || this.forced)) {
				if (!this.forced && tier < this.shownTier && atMs - this.shown.atMs <= PULSE_DISPLAY_LIVE_MS) return;
				this.restart();
			}
			this.shownTier = tier;
			this.forced = false;
		}
		this.shownSource = source ?? null;
		this.faceAtNewMs = this.faceMs;
		this.heldThroughReturn = false;
		if (this.smoothS > 0) {
			this.pushSmooth(atMs, bpm);
			if (this.shown) this.lastShownBpm = this.shown.bpm;
			return;
		}
		const newest = { atMs, bpm };
		this.numbers.push(newest);
		this.numbers = this.numbers.filter(
			(n) => n === newest || n.atMs > atMs - this.medianMs,
		);
		const sorted = this.numbers.map((n) => n.bpm).sort((a, b) => a - b);
		const mid = sorted.length >> 1;
		const median =
			sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
		// `showEveryMs`: the number on screen changes at most this often; its age still follows the newest number.
		const keep =
			this.shown != null && atMs - this.lastRefreshMs < this.showEveryMs;
		if (!keep) this.lastRefreshMs = atMs;
		const from =
			this.follow < 1 &&
			this.shown != null &&
			atMs - this.shown.atMs <= PULSE_DISPLAY_FOLLOW_FRESH_MS
				? this.shown.bpm
				: null;
		const next = from == null ? median : from + this.follow * (median - from);
		let onScreen = keep && this.shown ? this.shown.bpm : Math.round(next);
		if (!keep && this.hystBpm > 0) onScreen = this.hysteresis(atMs, onScreen);
		this.shown = { atMs, bpm: onScreen };
		this.lastShownBpm = onScreen;
	}

	/**
	 * `smoothS`: one smoother and one band in place of the median, the refresh clock and follow (which it ignores). Each
	 * number pulls the smoothed value by 1 - exp(-dt / smoothS), dt the seconds since the push before, so a number weighs
	 * by the wall time it covers, whatever the frame rate (the page pushes on every read; repeats of one number compose to
	 * one pull over the same time). The number on screen moves to the smoothed value, rounded, once that is `bandBpm` or
	 * more away from it. A number more than PULSE_DISPLAY_FOLLOW_FRESH_MS after the one before starts afresh. Replayed
	 * per read on real recordings (smoothS 3, bandBpm 2): changes a minute 4.4 to 3.0 on Windows Chromium
	 * and 2.9 to 2.4 on Android Chromium at the same references within the bar; lab MAE 2.61 to 2.42 bpm.
	 */
	private pushSmooth(atMs: number, bpm: number): void {
		const s = this.smooth;
		if (!s || !this.shown || atMs - s.atMs > PULSE_DISPLAY_FOLLOW_FRESH_MS) {
			this.smooth = { x: bpm, atMs };
			this.shown = { atMs, bpm: Math.round(bpm) };
			return;
		}
		const dt = Math.max(0, atMs - s.atMs) / 1000;
		const x = s.x + (1 - Math.exp(-dt / this.smoothS)) * (bpm - s.x);
		this.smooth = { x, atMs };
		const on = this.shown.bpm;
		this.shown = { atMs, bpm: Math.abs(x - on) >= this.bandBpm ? Math.round(x) : on };
	}

	/**
	 * `hystBpm`: the number a refresh puts on screen, given the one it would put there without the option. A smaller
	 * change waits until it has held PULSE_DISPLAY_HYST_HOLD_MS in the same direction; a change of direction starts over.
	 */
	private hysteresis(atMs: number, bpm: number): number {
		const on = this.shown;
		const d = on ? bpm - on.bpm : 0;
		if (!on || d === 0 || Math.abs(d) >= this.hystBpm) {
			this.hystPending = null;
			return bpm;
		}
		if (!this.hystPending || this.hystPending.dir !== Math.sign(d))
			this.hystPending = { dir: Math.sign(d), sinceMs: atMs };
		if (atMs - this.hystPending.sinceMs < PULSE_DISPLAY_HYST_HOLD_MS) return on.bpm;
		this.hystPending = null;
		return bpm;
	}

	/**
	 * The person's last reading from before this session (RppgSession.getLastReading), on the same clock as push and
	 * view. Until this session shows a number of its own, the view is that reading with its age, as Apple's Heart Rate
	 * app shows the latest reading and when it was taken while it measures. Null clears it.
	 */
	setLast(last: { bpm: number; atMs: number } | null): void {
		this.last =
			last != null &&
			Number.isFinite(last.bpm) &&
			last.bpm > 0 &&
			Number.isFinite(last.atMs)
				? { bpm: Math.round(last.bpm), atMs: last.atMs }
				: null;
		this.lastFromReturn = false;
	}

	/**
	 * The moment the camera's first frame was there, on the same clock as push and view, before the first call. The face
	 * clock starts from it: if the first call that says whether a face is in view says yes, the time from `atMs` to the
	 * first call counts as face time. The start-up between them (face finder and engine loading, the first detection) is
	 * the device's wait, not the person's, so the forced first number comes by READING_FORCE_FIRST_MS from the first frame
	 * on every device, however slow its start-up. When the first calls say no face (the finder still starting), the time to
	 * the first call with a face counts too, the part after the first call at most READING_START_NO_FACE_MS; no face time
	 * is credited before a face is seen, nor with the camera off. A no-op once a call has been made.
	 */
	faceFrom(atMs: number): void {
		if (this.tickMs != null || !Number.isFinite(atMs)) return;
		this.faceFromMs = atMs;
	}

	/**
	 * The person is back on the page (the host calls it on every visibilitychange to visible; READING_RETURN_ON_VISIBLE):
	 * the 30 s first-number clock restarts and the number on screen stays HELD under READING_FORCE_GAP_MS (over it, the last
	 * reading with its age), on the same clock as push and view. With no number on screen, or the state machine off, nothing changes.
	 */
	markReturn(atMs: number): void {
		if (READING_RETURN_ON_VISIBLE) this.onReturn(atMs, 0, true);
	}

	/**
	 * What the screen shows at `nowMs`. `faceInView` false (the session's reading is null for no face): "measuring" with
	 * reason noFace, the one time a number is withheld; the held number comes back with its age when the face returns.
	 * `camera` (RppgSession.cameraState; "alive" when left out): "off" is reason noFrames and PAUSED, and the clocks stop;
	 * "starved" fires the forced rules early (READING_STARVED_RECOMMIT_MS) while it holds.
	 * `frozenMs` (RppgSession.framesFrozenMs): with the camera off only because no frame came for that long while its track stayed
	 * live, the number on screen dates from the last frame, not from the last re-push of the stalled reading, so its age label comes
	 * 60 s after it was made. Read only at the first view with the camera off; left out, nothing changes.
	 */
	view(nowMs: number, faceInView = true, camera: CameraState = "alive", frozenMs?: number | null): PulseDisplayView {
		if (camera === "off" && this.tickCamera !== "off" && frozenMs != null && frozenMs > 0 && this.shown && this.shown.atMs > nowMs - frozenMs)
			this.shown = { ...this.shown, atMs: nowMs - frozenMs };
		this.tick(nowMs, faceInView, camera);
		if (!faceInView || camera === "off") this.followHeld = null; // a face or frame loss resets the held number
		if (this.machine) return this.machineView(nowMs, faceInView, camera);
		if (!faceInView || camera === "off") return { kind: "measuring", reason: camera === "off" ? "noFrames" : "noFace" };
		return this.plainView(nowMs);
	}

	/**
	 * One call on the face clock: `face` true or false and the camera from a view, both null from a push (which never starts or
	 * ends face time). A view with a face after one without, or after the camera was off, is a return: a number on screen over
	 * READING_FORCE_GAP_MS old becomes the last reading with its age and the first-number clock restarts, as at a session start.
	 */
	private tick(atMs: number, face: boolean | null, camera: CameraState | null): void {
		// No faceFrom: the start-up is counted from the first call (a display wired by hand).
		if (this.firstCallMs == null && this.faceFromMs == null && this.tickMs == null) this.faceFromMs = atMs;
		this.firstCallMs ??= atMs;
		// The camera "off" before any call alive is the device's start-up (no analysed frame yet), not evidence it is off.
		const starting = camera === "off" && this.firstLiveMs == null && this.faceFromMs != null && atMs - this.firstCallMs <= READING_START_OFF_MS;
		if (camera != null && camera !== "off") this.firstLiveMs ??= atMs;
		if (this.faceFromMs != null && (face === true || camera === "off") && !starting) {
			// faceFrom: the start-up from the first frame to the first face verdict is face time: all of it up to the first
			// call, the device's start-up to its first live call (READING_START_OFF_MS), then the finder's "no face" start-up
			// answers up to READING_START_NO_FACE_MS. The camera off after that ends it unpaid.
			if (face === true && camera !== "off" && atMs > this.faceFromMs) {
				const beforeCall = Math.max(0, (this.firstLiveMs ?? atMs) - this.faceFromMs);
				this.faceMs += Math.min(atMs - this.faceFromMs, beforeCall + READING_START_NO_FACE_MS);
			}
			this.faceFromMs = null;
		}
		if (camera != null) {
			if (camera === "off") this.aliveSinceMs = null;
			else this.aliveSinceMs ??= atMs;
		}
		const step = this.tickMs == null ? null : atMs - this.tickMs;
		// The camera on at both ends of the step: the whole step is wall time with the last analysed frame's finding.
		const on = this.tickCamera !== "off" && camera !== "off";
		if (face !== false && this.tickFace && on && step != null && step >= 0) this.faceMs += step;
		if (on && step != null && step > 0) {
			this.steps.push(step);
			if (this.steps.length > READING_FORCE_MARGIN_CALLS) this.steps.shift();
		}
		// A face back after none, or after the camera was off, is a return. No face, or the camera off, is a hole for rule S.
		const back = face === true && this.tickMs != null && (!this.tickFace || this.tickCamera === "off");
		if (face === false || camera === "off") {
			this.steadyRun = [];
			this.steadyFromMs = null;
		}
		if (back) this.onReturn(atMs, this.frameAtMs == null ? 0 : atMs - this.frameAtMs);
		this.tickMs = atMs;
		if (face != null) this.tickFace = face;
		if (camera != null) this.tickCamera = camera;
		if (face === true && camera !== "off") this.frameAtMs = atMs;
	}

	private onReturn(atMs: number, awayMs: number, visible = false): void {
		if (!this.machine || !this.shown) return;
		const current = atMs - this.shown.atMs <= READING_FORCE_GAP_MS;
		if (!visible && current && awayMs < READING_RETURN_RESTART_MS) return;
		// The first-number clock restarts either way, so a fresh number comes by READING_FORCE_FIRST_MS of face time after the return.
		this.faceAtStartMs = this.faceMs;
		// A number READING_FORCE_GAP_MS old or less is current (HELD): it stays on screen, no age label.
		if (current) {
			this.heldThroughReturn = true;
			return;
		}
		this.retire();
	}

	/** The number on screen becomes the last reading, labelled with its age (READING_AGE_LABEL_MS); the screen measures again. */
	private retire(): void {
		if (!this.shown) return;
		this.last = { bpm: this.shown.bpm, atMs: this.shown.atMs };
		this.lastFromReturn = true;
		this.restart();
		this.shownTier = null;
		this.forced = false;
		this.heldThroughReturn = false;
	}

	/** Rule S: a best joins the steady run; one more than READING_LOW_STEADY_BPM from it ends the run before it. */
	private steadyAdd(bpm: number): void {
		if (this.lowSteadyMs <= 0) return;
		const now = this.faceMs;
		this.steadyRun = this.steadyRun.filter((x) => x.faceMs >= now - this.lowSteadyMs);
		let cut = -1;
		this.steadyRun.forEach((x, i) => {
			if (Math.abs(x.bpm - bpm) > READING_LOW_STEADY_BPM) cut = i;
		});
		if (cut >= 0) {
			this.steadyRun = this.steadyRun.slice(cut + 1);
			this.steadyFromMs = this.steadyRun[0]?.faceMs ?? now;
		}
		this.steadyFromMs ??= now;
		this.steadyRun.push({ faceMs: now, bpm });
	}

	/** Rule S: the run has lasted READING_LOW_STEADY_MS of face time with no hole inside. */
	private steadyNow(): boolean {
		return this.lowSteadyMs > 0 && this.steadyFromMs != null && this.faceMs - this.steadyFromMs >= this.lowSteadyMs;
	}

	/** The state machine's view: the two forced rules first, then the state of the number on screen. */
	private machineView(nowMs: number, faceInView: boolean, camera: CameraState): PulseDisplayView {
		this.startMs ??= nowMs;
		// The age label: on a number not live, only from READING_AGE_LABEL_MS (60 s) old, whether measured this session or stored by an earlier one.
		const labelled = (h: { atMs: number }) => nowMs - h.atMs >= READING_AGE_LABEL_MS;
		const heldOf = (h: { bpm: number; atMs: number }) => ({ bpm: h.bpm, atMs: h.atMs, agoS: Math.round((nowMs - h.atMs) / 1000), ...(labelled(h) ? { showAge: true, ageText: formatAge(nowMs - h.atMs) } : { showAge: false }) });
		if (!faceInView || camera === "off") {
			const h = this.shown ?? this.last;
			const why = camera === "off" ? "noFrames" : "noFace";
			// The camera off by evidence, over READING_FACE_STEP_MAX_MS after a frame with a face: paused, the last number kept with its age (a face lost with frames still coming is NO FACE).
			if (READING_PAUSE_ON_GAP && why === "noFrames" && this.frameAtMs != null && nowMs - this.frameAtMs > READING_FACE_STEP_MAX_MS)
				return h ? { kind: "measuring", reason: why, state: "paused", held: heldOf(h) } : { kind: "measuring", reason: why, state: "paused" };
			return h ? { kind: "measuring", reason: why, state: "noFace", held: heldOf(h) } : { kind: "measuring", reason: why, state: "noFace" };
		}
		// A number kept through a return retires with its age once over READING_FORCE_GAP_MS old (over 60 s a number shows its age).
		if (this.heldThroughReturn && this.shown && nowMs - this.shown.atMs > READING_FORCE_GAP_MS) this.retire();
		const b = this.best;
		const fresh = b != null && nowMs - b.atMs <= PULSE_DISPLAY_LIVE_MS && (this.shown == null || b.atMs > this.shown.atMs);
		// Both clocks run on face time (READING_FACE_STEP_MAX_MS): wall time with the camera on and a face. G3: after a return
		// with no number on screen the first-number clock runs, but never past READING_FORCE_GAP_MS since the last new number.
		// One call early (the margin: READING_FORCE_MARGIN_FACTOR times the longest recent step): a number set now is on
		// screen before the next call could pass the bound, so it is there BY 30 s and 60 s of face time at any call rate and jitter.
		const faceNext = this.faceMs + this.forceMarginMs();
		// The camera starved at this view (READING_STARVED_RECOMMIT_MS): with no number on screen any estimate READING_FORCE_GAP_MS
		// old or less is due now (an older one is never shown as current); a number on screen is re-committed from that age, one call early.
		const starved = camera === "starved";
		const chain = starved ? this.starvedPick(nowMs) : null;
		const due =
			this.shown == null
				? (chain != null && chain.source !== "prior") ||
					(chain != null && faceNext - this.faceAtStartMs >= STARVED_PRIOR_FIRST_MS) ||
					// The chain's number is due now when an estimate READING_FORCE_GAP_MS old or less is held, so the first number is never
					// later than the estimate's own time (a face back after a frame gap reads starved at its first view with little face time).
					(chain != null && b != null && nowMs - b.atMs <= READING_FORCE_GAP_MS) ||
					faceNext - this.faceAtStartMs >= READING_FORCE_FIRST_MS - READING_FORCE_FIRST_ROOM_MS ||
					faceNext - this.faceAtNewMs >= READING_FORCE_GAP_MS
				: (starved && faceNext - this.faceAtNewMs >= READING_STARVED_RECOMMIT_MS) ||
					faceNext - this.faceAtNewMs >= READING_FORCE_GAP_MS ||
					(this.heldThroughReturn && faceNext - this.faceAtStartMs >= READING_FORCE_FIRST_MS - READING_FORCE_FIRST_ROOM_MS);
		if (due) {
			// A due number is the most accurate one the signal gives, the first link that exists:
			// the best estimate (the session's chain: the reading, the spectrum's peak or argmax, the own prior only with no usable
			// sample; READING_FORCE_ANY_BEST: whatever its age), else the last number this display showed or the stored last
			// reading. Never a generic number: with none of them (no estimate ever reached the display) it stays "Measuring".
			const pick =
				chain != null
					? { bpm: chain.bpm, at: nowMs, source: chain.source }
					: b != null && (fresh || READING_FORCE_ANY_BEST)
					? { bpm: b.bpm, at: fresh ? b.atMs : nowMs, source: b.source }
					: this.lastShownBpm != null
						? { bpm: this.lastShownBpm, at: nowMs, source: "last" as const }
						: this.last != null
							? { bpm: this.last.bpm, at: nowMs, source: "last" as const }
							: null;
			if (pick) {
				this.restart();
				this.shown = { atMs: pick.at, bpm: Math.round(pick.bpm) };
				this.lastShownBpm = this.shown.bpm;
				this.shownSource = pick.source;
				if (this.smoothS > 0) this.smooth = { x: pick.bpm, atMs: pick.at };
				this.shownTier = 0;
				this.forced = true;
				this.faceAtNewMs = this.faceMs;
				this.heldThroughReturn = false;
			}
		}
		const v = this.plainView(nowMs);
		if (v.kind === "measuring") {
			this.followHeld = null;
			return { kind: "measuring", state: "measuring" };
		}
		// No number of this session yet: the last reading while measuring, with its age (a stored one from the first second, one
		// from a return from READING_AGE_LABEL_MS).
		if (!this.shown) this.followHeld = null;
		if (!this.shown) return { ...v, state: "measuring", ...(this.last && labelled(this.last) ? { showAge: true, ageText: formatAge(nowMs - this.last.atMs) } : { showAge: false }) };
		const age = nowMs - this.shown.atMs;
		const state: DisplayState = age <= READING_LIVE_MS ? "live" : "held";
		// Before anything proven, the number shown is the newest tracker rate (else the newest number pushed).
		const follow = this.followFed && !this.followDone ? (this.followRate ?? this.followPushed) : null;
		// The shown number stays until the followed rate differs from it by more than FOLLOW_HOLD_BPM, then takes it (1 s is enough).
		// The comparison is made after rounding: held 70, followed 75.4 rounds to 75 and holds (a difference of exactly 5 holds, 6 switches).
		if (follow != null && "bpm" in v) {
			const f = Math.round(follow);
			if (this.followHeld == null || Math.abs(f - this.followHeld) > FOLLOW_HOLD_BPM) this.followHeld = f;
		} else this.followHeld = null;
		const vb = follow != null && "bpm" in v && this.followHeld != null ? { ...v, bpm: this.followHeld } : v;
		// A held number under READING_FORCE_GAP_MS shows as current, no age label (HELD); the age is in the view (agoS).
		return { ...vb, ...(this.forced ? { level: "low" as const, forced: true } : {}), state, showAge: false, atMs: this.shown.atMs, source: this.shownSource };
	}

	/** The number the starved state commits (see STARVED_ANCHOR_MAX_MS); never null (the last link is the prior). */
	private starvedPick(nowMs: number): { bpm: number; source: DisplaySource } {
		const a = this.anchor;
		if (a != null && nowMs - a.atMs <= STARVED_ANCHOR_MAX_MS) return { bpm: a.bpm, source: a.source };
		if (this.last != null) return { bpm: this.last.bpm, source: "last" };
		return { bpm: STARVED_PRIOR_BPM, source: "prior" };
	}

	private plainView(nowMs: number): PulseDisplayView {
		if (!this.shown) {
			if (this.last && nowMs >= this.last.atMs)
				return {
					kind: "last",
					bpm: this.last.bpm,
					agoS: Math.round((nowMs - this.last.atMs) / 1000),
					...(this.tiered ? { tier: null, level: null } : {}),
				};
			return { kind: "measuring" };
		}
		const age = nowMs - this.shown.atMs;
		const lv =
			this.tiered && this.shownTier != null
				? { tier: this.shownTier, level: age > READING_HELD_LOW_MS ? ("low" as const) : levelOf(this.shownTier, this.levelCuts) }
				: this.tiered
					? { tier: null, level: null }
					: {};
		if (age <= PULSE_DISPLAY_LIVE_MS)
			return { kind: "live", bpm: this.shown.bpm, ...lv };
		const agoS = Math.round(age / 1000);
		return {
			kind: age <= this.recentMs ? "recent" : "last",
			bpm: this.shown.bpm,
			agoS,
			...lv,
		};
	}

	/** A reading of another tier takes the screen: the median, the refresh clock, the hold and the smoother start over. */
	private restart(): void {
		this.numbers = [];
		this.shown = null;
		this.lastRefreshMs = Number.NEGATIVE_INFINITY;
		this.hystPending = null;
		this.smooth = null;
	}

	/** The face time this display has counted (ms; READING_FACE_STEP_MAX_MS), the clock the two forced rules run on, for a page's record and a scorer. */
	faceTimeMs(): number {
		return this.faceMs;
	}

	/** The face time (faceTimeMs) at which the newest number went on screen, for a page's record and a scorer. */
	numberFaceMs(): number {
		return this.faceAtNewMs;
	}

	/** The forced rules' margin: READING_FORCE_MARGIN_FACTOR times the longest of the recent steps, at most READING_FORCE_MARGIN_MAX_MS. */
	private forceMarginMs(): number {
		let m = 0;
		for (const x of this.steps) if (x > m) m = x;
		return Math.min(m * READING_FORCE_MARGIN_FACTOR, READING_FORCE_MARGIN_MAX_MS);
	}

	reset(): void {
		this.faceMs = 0;
		this.faceFromMs = null;
		this.firstCallMs = null;
		this.firstLiveMs = null;
		this.steps = [];
		this.tickMs = null;
		this.tickFace = true;
		this.tickCamera = "alive";
		this.frameAtMs = null;
		this.shownSource = null;
		this.lastShownBpm = null;
		this.steadyRun = [];
		this.steadyFromMs = null;
		this.faceAtStartMs = 0;
		this.faceAtNewMs = 0;
		this.anchor = null;
		this.aliveSinceMs = null;
		this.shownTier = null;
		this.forced = false;
		this.best = null;
		this.startMs = null;
		this.numbers = [];
		this.shown = null;
		this.lastRefreshMs = Number.NEGATIVE_INFINITY;
		this.hystPending = null;
		this.smooth = null;
	}
}
