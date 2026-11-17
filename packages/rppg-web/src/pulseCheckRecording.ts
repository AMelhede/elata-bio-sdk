/**
 * The pulse check's inputs, recorded (`createRppgSession({ recordPulseCheckInputs: true })`), and
 * their replay (`replayPulseCheck`).
 *
 * Why: a rule of the check (such as the four dim-light candidates in PulseCheckRules) can only be
 * judged against a reference sensor on the seconds it ran. An app that saves only the number it
 * showed cannot say what a rule that was off would have shown. This keeps exactly what the check
 * was handed, in order, and the session's own reads of it, so any rule setting can be replayed
 * offline on the same seconds, through the same PulseCheck code.
 *
 * What it keeps, as events in the order they happened (PulseCheckInputEvent):
 * - every `push`: the frame's time, the colour of each face region handed over (forehead, left
 *   cheek, right cheek), the wall beside the face (on the tracker's continuous scale) and the same
 *   wall as the camera read it, why no wall was found, and the head's position (or that the face
 *   mesh found none, or that none was handed over);
 * - every `faceLost` (a frame with no forehead and cheeks);
 * - the session's slow-device switch (slowSwitch.ts), when it happened, so a replay switches at the same frame;
 * - every `getMetrics()` read of the session: the rate it showed, and the session's own reason for
 *   showing none whatever the check held ("no_face", "no_frames", "processor_failed").
 *
 * It changes nothing: it reads the arguments and then calls the check exactly as before. With the
 * option off the session builds a plain PulseCheck and none of this code runs.
 *
 * Memory is bounded: the newest `seconds` (PULSE_CHECK_RECORDING_SECONDS by default) are kept, and
 * at most PULSE_CHECK_RECORDING_EVENTS_PER_SECOND events per second of that, in a ring buffer.
 * Measured (Node 22, frames with wall, raw wall and head, one read per frame, 30 a second): 5 minutes
 * is 18,000 events, about 7 MB held and 3.6 MB as JSON; a longer session stays at that. `dropped`
 * counts events let go from the start.
 *
 * Exactness: a replay with the recording's own rules gives back every state and every shown number
 * of the live session, provided nothing was dropped (`dropped: 0`). A recording that let its start
 * go replays as a check that began at its first kept event; its first numbers can then differ from
 * what was shown, until the check's memory of the earlier frames would have run out.
 */
import { readingWithheldWhy } from "./pulseReading";
import type { PulseReading } from "./pulseReading";
import { FACE_PATCH_LAYOUT_ID } from "./facePatches";
import { RPPG_WEB_BUILD_VERSION } from "./buildInfo";
import {
	type HeadPosition,
	type PulseCheckFrameDiag,
	type RoomCorner,
	type RoomCorners,
	PULSE_CHECK_RULE_NAMES,
	resolvePulseCheckRules,
	PulseCheck,
	type PulseCheckResume,
	type PulseCheckRules,
	type PulseCheckState,
	type ResolvedPulseCheckRules,
	type WallMiss,
	shownPulseBpm,
} from "./pulseCheck";

type Rgb = { r: number; g: number; b: number };

/** The `format` field of every recording. */
export const PULSE_CHECK_RECORDING_FORMAT = "rppg-web/pulse-check-inputs";
/** The `version` field: raised whenever the meaning of a field changes. A replay refuses other versions. */
export const PULSE_CHECK_RECORDING_VERSION = 1;
/** How many seconds a recording keeps by default: the newest 5 minutes. */
export const PULSE_CHECK_RECORDING_SECONDS = 300;
/**
 * The most events kept per second of `seconds`: a 60 frames a second camera with one session read
 * per frame. A faster stream keeps fewer seconds rather than more memory.
 */
export const PULSE_CHECK_RECORDING_EVENTS_PER_SECOND = 120;

/** [r, g, b] as handed to the check. */
export type PulseCheckRgb = [number, number, number];

/** Why a session read showed no rate whatever the check held; null when the read is the check's. */
export type PulseCheckReadReason = "no_face" | "no_frames" | "processor_failed" | null;

/**
 * One event. Field `[1]` is always a time in ms on the frames' clock (for "o" and "r", the highest
 * frame time seen before it, which after a clock that stepped back is not the newest frame's; null
 * before any).
 *
 * - `["f", t, regions, wall, wallRaw, wallMiss, head]`: a `push`. `regions`: every region handed
 *   over, normally three. `wall`: the wall beside the face, or null when none was handed over.
 *   `wallRaw`: the wall as the camera read it, or null when not handed over. `wallMiss`: why no
 *   wall was found ("no-room", "skin"), or null. `head`: `[x, y, faceWidth]` (pixels), plus a fourth number,
 *   mouthOpen (share of face width), when the mesh gave the lips (from test.28), and from test.41 three more,
 *   yaw, pitch and roll in degrees (mouthOpen then written as null when absent), from the next build an eighth,
 *   the blink score (HeadPosition.blink, 0 open to 1 shut; absent fields before it null), `null` when
 *   the face mesh found no head that frame, or `false` when no head was handed over at all.
 *   From test.42 two more: the room (the frame's upper corners clear of the face, roomFromFrame;
 *   from test.44 [left, right], each [r, g, b, pixels] or null; test.42 and test.43 wrote one
 *   [r, g, b, pixels]), which rule roomLight reads, and the wall patch ([x, y, w, h, pixels]),
 *   recorded only; each null when none.
 * - `["l", t]`: a `faceLost`.
 * - `["s", t]`: from test.65, `switchToTracker` (session option slowSwitch): the check runs SLOW_SWITCH_RULES from here.
 *   The recording's `rules` are then the ones it started with.
 * - `["o", t, bpm]`: written only by builds before 0.15.0-test.25 (the removed agreement path); replay skips it.
 * - `["r", t, bpm, reason]`: a session `getMetrics()` read: the rate it showed (or null) and the
 *   session's own reason for showing none (PulseCheckReadReason). From 0.16, a 5th element: the engine's own rate at
 *   the read (or null), which the reading's tier 0 shows; a file without it replays with no tier 0.
 */
export type PulseCheckInputEvent =
	| [
			"f",
			number,
			PulseCheckRgb[],
			PulseCheckRgb | null,
			PulseCheckRgb | null,
			WallMiss | null,
			[number, number, number] | [number, number, number, number] | [number, number, number, number | null, number, number | null, number | null] | [number, number, number, number | null, number | null, number | null, number | null, number] | null | false,
			// From test.42: the room (roomFromFrame), read by rule roomLight (off by default) and fed to it on replay;
			// test.42 and test.43 wrote one [r, g, b, pixels] for both corners together, test.44 on writes
			// [left, right], each [r, g, b, pixels] or null. Then the wall patch as [x, y, w, h, pixels], recorded
			// only. Each null when none.
			([number, number, number, number] | [[number, number, number, number] | null, [number, number, number, number] | null] | null)?,
			([number, number, number, number, number] | null)?,
			// From test.52, only with the session switch foreheadPool: the forehead box the pool replaced (regions[0] is
			// the pool), recorded only, so the file replays with the box as well (regions[0] swapped for it, rule
			// foreheadPool off). Left out entirely without the pool.
			(PulseCheckRgb | null)?,
			// From test.53, only with the session switch light: [face luma, face red clip, level asked for, level the app
			// rendered], the face values null when unmeasured; [9] is then written null when the pool is off. Recorded only.
			[number | null, number | null, number, number]?,
			// Only in a recording made with facePatches: the 115 skin patches (facePatches.ts, layout facePatchLayout):
			// the percentile box [x, y, w, h] in pixels to 1 decimal, then per patch [sumR, sumG, sumB, skin, pixels], then
			// (layout v2, 2026-11-10) per patch [allR, allG, allB] over all its pixels;
			// null when the frame had no mesh. [9] and [10] are then written null when their switches are off.
			(number[] | null)?,
	  ]
	| ["l", number]
	| ["s", number | null]
	| ["o", number | null, number | null]
	| ["r", number | null, number | null, PulseCheckReadReason]
	| ["r", number | null, number | null, PulseCheckReadReason, number | null];

/** A recording: what one session's pulse check was fed, with what it needs to be replayed. */
export type PulseCheckRecording = {
	format: typeof PULSE_CHECK_RECORDING_FORMAT;
	version: typeof PULSE_CHECK_RECORDING_VERSION;
	/** The build that made it (RPPG_WEB_BUILD_VERSION). */
	build: string;
	/** The rules the live check ran (every rule named); with an "s" event, the ones it ran until then. */
	rules: ResolvedPulseCheckRules;
	/** Written only by builds before 0.15.0-test.25 (the removed agreement path); ignored. */
	agreement?: boolean;
	/** The most seconds this recording keeps. */
	seconds: number;
	/** Only in a recording made with facePatches: the patch layout of event field [11] (FACE_PATCH_LAYOUT_ID). */
	facePatchLayout?: string;
	/** Only after a camera restart with pulseCheckResume: the rate handed over, on this recording's frame clock. */
	resume?: { bpm: number; t: number; maxAgeMs?: number };
	/** Only when the session handed in the person's own rate (PulseCheck personalRate): that rate. */
	prior?: number;
	/** With prior, when the session handed in the person's own spread too. */
	priorSd?: number;
	/** Events let go from the start to stay within the bound; 0 means everything since the check was made. */
	dropped: number;
	events: PulseCheckInputEvent[];
};

const rgb3 = (c: Rgb): PulseCheckRgb => [c.r, c.g, c.b];
/** Six decimals: the face light is recorded only, a level of 1e-6 is far under any bar it is judged against. */
const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;
const r7 = (v: number) => Math.round(v * 1e7) / 1e7;
const quad = (c: RoomCorner | null): [number, number, number, number] | null => (c ? [r7(c.rgb.r), r7(c.rgb.g), r7(c.rgb.b), c.n] : null);
const corner = (q: readonly (number | null)[] | null | undefined): RoomCorner | null =>
	Array.isArray(q) && typeof q[0] === "number" ? { rgb: { r: q[0] as number, g: q[1] as number, b: q[2] as number }, n: q[3] as number } : null;
/** A recorded room as the check takes it: test.44's [left, right], or test.42/43's one quad for both corners. */
const roomOf = (r: unknown): RoomCorners | null => {
	if (!Array.isArray(r)) return null;
	if (typeof r[0] === "number") return { left: corner(r as number[]), right: null };
	const left = corner(r[0] as number[] | null), right = corner(r[1] as number[] | null);
	return left || right ? { left, right } : null;
};

/**
 * A PulseCheck that also keeps what it is fed (see the file comment). createRppgSession builds one
 * when `recordPulseCheckInputs` is set; an app that builds its own DemoRunner and RppgSession can
 * pass one as their check.
 */
export class RecordingPulseCheck extends PulseCheck {
	private readonly recSeconds: number;
	private readonly recCap: number;
	/** A fixed-size circular buffer: `recCount` events from index `recHead`, oldest first. */
	private recRing: PulseCheckInputEvent[] = [];
	/** The clock each kept event is filed under: the newest frame time seen when it arrived (or the first one, for events before it). */
	private recFiled: number[] = [];
	private recHead = 0;
	private recCount = 0;
	private recDropped = 0;
	/** The newest finite frame time seen, the clock that events without their own time are filed under. */
	private recLastT: number | null = null;

	/** Built with facePatches; the patches are kept then, and whenever the check itself reads them (rule allPatches). */
	private readonly recPatchesAsked: boolean;
	private get recPatches(): boolean {
		return this.recPatchesAsked || this.rules.allPatches;
	}
	/** The rules the check started with: a switch later changes this.rules, and a replay starts from these. */
	private readonly recStartRules: ResolvedPulseCheckRules;
	private recSwitched = false;

	constructor(opts: { rules?: PulseCheckRules; seconds?: number; facePatches?: boolean; resumeFrom?: PulseCheckResume | null; now?: () => number; personalRate?: number | null; personalSpread?: number | null } = {}) {
		super({ rules: opts.rules, resumeFrom: opts.resumeFrom, now: opts.now, personalRate: opts.personalRate, personalSpread: opts.personalSpread });
		// Kept when asked for, and whenever the check itself reads them (rule allPatches), so a replay sees what it saw.
		this.recPatchesAsked = opts.facePatches === true;
		this.recStartRules = { ...this.rules };
		const seconds = opts.seconds ?? PULSE_CHECK_RECORDING_SECONDS;
		if (!(seconds > 0) || !Number.isFinite(seconds))
			throw new RangeError(`recordPulseCheckInputs seconds must be a positive number, not ${seconds}`);
		this.recSeconds = seconds;
		this.recCap = Math.max(1, Math.ceil(seconds * PULSE_CHECK_RECORDING_EVENTS_PER_SECOND));
	}

	override push(
		timestampMs: number,
		regions: readonly Rgb[],
		wall?: Rgb,
		wallMiss?: WallMiss,
		head?: HeadPosition | null,
		wallRaw?: Rgb,
		diag?: PulseCheckFrameDiag,
	): void {
		const event: PulseCheckInputEvent = [
				"f",
				timestampMs,
				regions.map(rgb3),
				wall ? rgb3(wall) : null,
				wallRaw ? rgb3(wallRaw) : null,
				wallMiss ?? null,
				head === undefined
					? false
					: head === null
						? null
						: head.blink != null
							? [head.x, head.y, head.faceWidth, head.mouthOpen ?? null, head.yawDeg ?? null, head.pitchDeg ?? null, head.rollDeg ?? null, head.blink]
							: head.yawDeg != null
							? [head.x, head.y, head.faceWidth, head.mouthOpen ?? null, head.yawDeg, head.pitchDeg ?? null, head.rollDeg ?? null]
							: head.mouthOpen != null
								? [head.x, head.y, head.faceWidth, head.mouthOpen]
								: [head.x, head.y, head.faceWidth],
				// From test.42, recorded only: the room (roomFromFrame) and the wall patch's rectangle and pixel count.
				// The room per corner, to 7 decimals (roomFromFrame rounds, so the record is exactly what the check
				// used): its values are sums over n pixels of /255 levels, a step of 1/(n*255), about 1e-6 at a corner's
				// ~3000 pixels, so 7 decimals keep every distinct value and cut the file's growth (an independent
				// review measured +18% at full precision).
				diag?.room ? [quad(diag.room.left), quad(diag.room.right)] : null,
				diag?.patch ?? null,
			];
		if (diag?.foreheadBox || diag?.light || this.recPatches) event.push(diag?.foreheadBox ? rgb3(diag.foreheadBox) : null);
		if (diag?.light) {
			const f = diag.light.face;
			event.push([f ? round6(f.luma) : null, f ? round6(f.redClip) : null, diag.light.wanted, diag.light.applied]);
		} else if (this.recPatches) event.push(null);
		if (this.recPatches) {
			const p = diag?.facePatches;
			event.push(p ? [...p.box.map((v) => Math.round(v * 10) / 10), ...p.values] : null);
		}
		this.keep(event, timestampMs);
		super.push(timestampMs, regions, wall, wallMiss, head, wallRaw, diag);
	}

	/** True: a recording keeps the per-frame diagnostics, so a frame source should compute them. */
	override get wantsDiagnostics(): boolean {
		return true;
	}

	/** The switch, kept as an event in its place, so a replay switches between the same two frames. */
	override switchToTracker(): void {
		this.keep(["s", this.recLastT], null);
		this.recSwitched = true;
		super.switchToTracker();
	}

	/** True when built with facePatches, or while rule allPatches is on: the frame source then computes the 115 patches. */
	override get wantsFacePatches(): boolean {
		return this.recPatches;
	}

	override faceLost(timestampMs: number): void {
		this.keep(["l", timestampMs], timestampMs);
		super.faceLost(timestampMs);
	}

	/** A session read: the rate it showed, and its own reason for showing none (RppgSession.getMetrics calls this). */
	noteRead(bpm: number | null, reason: PulseCheckReadReason, engineBpm?: number | null): void {
		this.keep(engineBpm === undefined ? ["r", this.recLastT, bpm, reason] : ["r", this.recLastT, bpm, reason, engineBpm], null);
	}

	/** A copy of what is kept now, oldest event first. */
	getRecording(): PulseCheckRecording {
		const events: PulseCheckInputEvent[] = [];
		for (let i = 0; i < this.recCount; i++) events.push(this.recRing[(this.recHead + i) % this.recCap]);
		return {
			format: PULSE_CHECK_RECORDING_FORMAT,
			version: PULSE_CHECK_RECORDING_VERSION,
			build: RPPG_WEB_BUILD_VERSION,
			// A switch whose event was let go from the start ran before every kept event: the rules after it apply throughout.
			rules: !this.recSwitched || events.some((e) => e[0] === "s") ? { ...this.recStartRules } : { ...this.rules },
			seconds: this.recSeconds,
			...(this.recPatches ? { facePatchLayout: FACE_PATCH_LAYOUT_ID } : {}),
			...(this.resumeSeed ? { resume: { ...this.resumeSeed } } : {}),
			...(this.personalRate != null ? { prior: this.personalRate } : {}),
			...(this.personalRate != null && this.personalSpread != null ? { priorSd: this.personalSpread } : {}),
			dropped: this.recDropped,
			events,
		};
	}

	private keep(event: PulseCheckInputEvent, t: number | null): void {
		if (t != null && Number.isFinite(t)) {
			// Events kept before the first frame time are filed under it.
			if (this.recLastT == null) for (let i = 0; i < this.recCount; i++) this.recFiled[(this.recHead + i) % this.recCap] = t;
			this.recLastT = this.recLastT == null ? t : Math.max(this.recLastT, t);
		}
		if (this.recCount === this.recCap) this.dropOldest();
		const at = (this.recHead + this.recCount) % this.recCap;
		this.recRing[at] = event;
		this.recFiled[at] = this.recLastT ?? Number.NEGATIVE_INFINITY;
		this.recCount += 1;
		// Let go of events filed before the window, oldest first; the newest event always stays.
		if (this.recLastT == null) return;
		const oldest = this.recLastT - this.recSeconds * 1000;
		while (this.recCount > 1 && this.recFiled[this.recHead] < oldest) this.dropOldest();
	}

	private dropOldest(): void {
		this.recRing[this.recHead] = undefined as unknown as PulseCheckInputEvent;
		this.recHead = (this.recHead + 1) % this.recCap;
		this.recCount -= 1;
		this.recDropped += 1;
	}
}

/** One session read, replayed. */
export type PulseCheckReplayRead = {
	/** The newest frame time before the read (ms), or null. */
	t: number | null;
	/** The rate the session would have shown with the replay's rules, or null. */
	bpm: number | null;
	/** The rate the live session showed. */
	live: number | null;
	/** The session's own reason for showing none, as recorded. */
	reason: PulseCheckReadReason;
	/** The replayed check's state at the read. */
	state: PulseCheckState;
	/** The reading the session would have reported (null with a reason); tier 0 only where the read recorded the engine's rate. */
	reading: PulseReading | null;
	/** Whether the read recorded the engine's own rate (the event's 5th element): without it tier 0 is not replayable. */
	engineRecorded: boolean;
	/** With a face in view and no reading: why (frames under about 1.7 fps: "lowFrameRate"), else absent. */
	readingWhy?: "lowFrameRate";
};

/** One evaluation of the replayed check (about one a second while frames arrive). */
export type PulseCheckReplayEvaluation = {
	/** The time of the frame that brought it (ms). */
	t: number;
	/** The rate the check shows (shownPulseBpm): its `bpm` while the verdict is "measured", else its building rate under rule moreReadings, else null. */
	bpm: number | null;
	state: PulseCheckState;
};

export type PulseCheckReplay = {
	/** One per recorded session read, in order: what the session would have shown. */
	reads: PulseCheckReplayRead[];
	/** One per evaluation of the check, in order. */
	evaluations: PulseCheckReplayEvaluation[];
};

function checkHeader(r: { format?: unknown; version?: unknown }): void {
	if (r.format !== PULSE_CHECK_RECORDING_FORMAT)
		throw new Error(`not a pulse-check recording: format is ${JSON.stringify(r.format)}, expected "${PULSE_CHECK_RECORDING_FORMAT}"`);
	if (r.version !== PULSE_CHECK_RECORDING_VERSION)
		throw new Error(`pulse-check recording version ${JSON.stringify(r.version)} is not version ${PULSE_CHECK_RECORDING_VERSION}, which this build reads`);
}

const toRgb = (c: PulseCheckRgb): Rgb => ({ r: c[0], g: c[1], b: c[2] });

/**
 * Replays a recording through a fresh PulseCheck, the same code the session runs.
 *
 * `rules`: as the session option `pulseCheckRules` (each rule left out takes its default); left out,
 * the rules the recording was made with, and a rule the recording does not name is off: it did not
 * exist in the build that made it, so its check ran without it. With the recording's own rules and
 * `dropped: 0`, every read's `bpm` equals its `live`. `slowSwitch`: "recorded" (default) applies a recorded slow-device
 * switch where it happened; "ignore" leaves it out, so the same file can be scored with and without it.
 */
export function replayPulseCheck(
	recording: PulseCheckRecording,
	options: { rules?: PulseCheckRules; personalRate?: number | null; personalSpread?: number | null; slowSwitch?: "recorded" | "ignore" } = {},
): PulseCheckReplay {
	// slowSwitch: "recorded" (the default) switches where the live check did (an "s" event); "ignore" replays as if the
	// switch never fired, on the rules the session started with.
	const switchAt = options.slowSwitch !== "ignore";
	checkHeader(recording);
	const own: PulseCheckRules = Object.fromEntries(
		PULSE_CHECK_RULE_NAMES.map((name) => [name, recording.rules[name] === true || (name === "moreReadings" && legacyMoreReadings(recording.rules))]),
	);
	// Switch toolboxFilter is not a boolean rule: a recording made with it set replays with it; one without, with it off.
	const tf = (recording.rules as { toolboxFilter?: unknown }).toolboxFilter;
	if (tf === "replace" || tf === "add") own.toolboxFilter = tf;
	// personalRate: the person's own rate to replay with (an evaluation handing each recording the rate the person's
	// earlier recordings left, as the device would have); left out, the one the recording carries.
	const check = new PulseCheck({ rules: options.rules ?? own, resumeAt: recording.resume ?? null, personalRate: options.personalRate !== undefined ? options.personalRate : (recording.prior ?? null), personalSpread: options.personalRate !== undefined ? (options.personalSpread ?? null) : (recording.priorSd ?? null) });
	const reads: PulseCheckReplayRead[] = [];
	const evaluations: PulseCheckReplayEvaluation[] = [];
	for (const e of recording.events) {
		if (e[0] === "f") {
			const [, t, regions, wall, wallRaw, wallMiss, head, room] = e;
			const before = check.evaluations;
			check.push(
				t,
				regions.map(toRgb),
				wall ? toRgb(wall) : undefined,
				wallMiss ?? undefined,
				head === false ? undefined : head === null ? null : { x: head[0], y: head[1], faceWidth: head[2], ...(head[7] != null ? { blink: head[7] } : {}) },
				wallRaw ? toRgb(wallRaw) : undefined,
				// The room (from test.42), which only rule roomLight reads; the face patches (field [11]), which only rule
				// allPatches reads.
				room || e[11] ? { ...(room ? { room: roomOf(room) } : {}), ...(e[11] ? { facePatches: { box: e[11].slice(0, 4) as [number, number, number, number], values: Uint32Array.from(e[11].slice(4)) } } : {}) } : undefined,
			);
			if (check.evaluations !== before) {
				const state = check.getState();
				evaluations.push({ t, bpm: shownPulseBpm(state), state });
			}
		} else if (e[0] === "l") check.faceLost(e[1]);
		else if (e[0] === "s") {
			if (switchAt) check.switchToTracker();
		}
		else if (e[0] === "r") {
			const state = check.getState();
			const reason = e[3];
			const engineRecorded = e.length >= 5;
			const reading = reason != null ? null : check.readingWith(engineRecorded ? (e[4] ?? null) : null);
			const why = reason == null && reading == null ? readingWithheldWhy(check.frameCapBpm()) : null;
			reads.push({
				t: e[1],
				bpm: reason != null ? null : shownPulseBpm(state),
				live: e[2],
				reason,
				state,
				reading,
				engineRecorded,
				...(why ? { readingWhy: why } : {}),
			});
		}
	}
	return { reads, evaluations };
}

// JSON has no NaN, no infinities and no negative zero. The check is handed whatever the frame gave,
// so these are written as strings and read back as numbers; no other string field takes these values.
const SPECIAL: Record<string, number> = { NaN: Number.NaN, Infinity: Number.POSITIVE_INFINITY, "-Infinity": Number.NEGATIVE_INFINITY, "-0": -0 };

/** A recording as JSON text, every number kept exactly (see parsePulseCheckRecording). */
export function serializePulseCheckRecording(recording: PulseCheckRecording): string {
	return JSON.stringify(recording, (_key, v) =>
		typeof v === "number" && (!Number.isFinite(v) || Object.is(v, -0)) ? (Object.is(v, -0) ? "-0" : String(v)) : v,
	);
}

/** Reads a recording written by serializePulseCheckRecording; throws on another format or version. */
export function parsePulseCheckRecording(text: string): PulseCheckRecording {
	const r = JSON.parse(text, (_key, v) => (typeof v === "string" && v in SPECIAL ? SPECIAL[v] : v)) as PulseCheckRecording;
	checkHeader(r);
	return r;
}

/**
 * Recordings from 0.15.0-test.49 and test.50 name the two halves of moreReadings separately (showBuilding, relock);
 * with both on they ran exactly moreReadings. A test.48 recording, made with showBuilding alone, ran half of it,
 * which no rule of this build reproduces: replay such a recording with the test.48 build.
 */
function legacyMoreReadings(rules: object): boolean {
	const r = rules as { showBuilding?: unknown; relock?: unknown };
	return r.showBuilding === true && r.relock === true;
}
