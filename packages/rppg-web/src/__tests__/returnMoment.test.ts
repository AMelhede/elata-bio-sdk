import { watchCameraReturn } from "../cameraReturn";
import { PulseDisplay, UNTESTED_LEVEL_CUTS } from "../pulseDisplay";

// The return moment (READING_RETURN_ON_VISIBLE, READING_AGE_LABEL_MS): back on the page, the number on screen becomes the
// last reading and the 30 s first-number clock restarts, whatever the frames did while the page was hidden; a number
// from a return carries no age label under 60 s. Every face here is forced only (tier 1, low under the untested cuts:
// no number ever passes the check), the worst device, the one the rule must hold for.
const S = 1000;
type V = { kind: string; bpm?: number; atMs?: number; showAge?: boolean; held?: { showAge: boolean } };

// The host's visibilitychange calls markReturn; a build without it ignores the call (a replay tool's runs stay the same).
const mark = (d: PulseDisplay, atMs: number) => (d as { markReturn?: (atMs: number) => void }).markReturn?.(atMs);

/** Face time and display from second 0 with one read a second; frames with a face reach the check while `away` is false. */
function run(opts: { hiddenFrom: number; hiddenTo: number; framesWhileHidden: boolean; end?: number }) {
	const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
	const end = opts.end ?? opts.hiddenTo + 120;
	let returnFace: number | null = null;
	let fresh: number | null = null;
	let labelUnder60 = false;
	let shownBefore: number | null = null;
	for (let t = 0; t <= end; t++) {
		const hidden = t >= opts.hiddenFrom && t < opts.hiddenTo;
		if (hidden && !opts.framesWhileHidden) continue; // no frame, no call: the page is asleep
		if (t === opts.hiddenTo) {
			mark(d, t * S);
			returnFace = d.faceTimeMs();
		}
		d.push(t * S, 70, 1, 70);
		const v = d.view(t * S, true) as V;
		if (t < opts.hiddenTo) {
			if (v.atMs != null) shownBefore = v.atMs;
			continue;
		}
		const sinceS = (t - opts.hiddenTo);
		if (sinceS < 60 && (v.showAge === true || v.held?.showAge === true)) labelUnder60 = true;
		const isNew = (v.kind === "live" || v.kind === "recent" || (v.kind === "last" && v.atMs != null)) && v.atMs != null && v.atMs >= opts.hiddenTo * S;
		if (fresh == null && isNew) fresh = (d.faceTimeMs() - (returnFace ?? 0)) / S;
	}
	return { fresh, labelUnder60, shownBefore };
}

describe("the return moment", () => {
	// A burst read the whole hidden span (backgroundFrames): no hole, the face clock never stops, only the visibility signal says
	// the person is back. Forced numbers at 28 and 87 s (the first 1 s of room before 30 s, READING_FORCE_FIRST_ROOM_MS; then 60 face-s apart,
	// one margin early). Then a hidden page with no frames: 19 s away (over READING_RETURN_RESTART_MS), and 8 s away with the
	// number 15 s old at the hide.
	const cases: [string, Parameters<typeof run>[0], number][] = [
		["1. no hole, the number 20 s old at the return", { hiddenFrom: 47, hiddenTo: 107, framesWhileHidden: true }, 87],
		["2. no hole, the number 15 s old at the return", { hiddenFrom: 42, hiddenTo: 102, framesWhileHidden: true }, 87],
		["3. 19 s hidden without frames, the number 13 s old at the hide", { hiddenFrom: 41, hiddenTo: 60, framesWhileHidden: false }, 28],
		["4. 8 s hidden without frames, the number 15 s old at the hide", { hiddenFrom: 43, hiddenTo: 51, framesWhileHidden: false }, 28],
	];
	for (const [name, opts, shownAtS] of cases)
		it(`${name}: a new number within 30 face-s of the return, no age label under 60 s`, () => {
			const r = run(opts);
			expect(r.shownBefore).toBe(shownAtS * S);
			// One line so a failure prints both numbers: the face seconds to the new number and whether a label showed under 60 s.
			expect({ fresh: r.fresh, labelUnder60: r.labelUnder60, fresh30: r.fresh != null && r.fresh <= 30 }).toEqual({ fresh: r.fresh, labelUnder60: false, fresh30: true });
		});
	it("a number from a return is labelled with its age from 60 s on, with no face in view", () => {
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		for (let t = 0; t <= 30; t++) { d.push(t * S, 70, 1, 70); d.view(t * S, true); }
		mark(d, 31 * S);
		expect(d.view(31 * S, false)).toMatchObject({ kind: "measuring", state: "noFace", held: { bpm: 70, showAge: false } });
		// The forced number went on at 28 s (1 s of room before 30 s).
		expect((d.view(28 * S + 59 * S, false) as V).held).toMatchObject({ showAge: false });
		const v = d.view(28 * S + 60 * S, false) as V;
		expect(v.held).toMatchObject({ bpm: 70, showAge: true, ageText: "1 min ago" });
	});
	it("a reading stored by an earlier session (setLast) under 60 s old shows as current, no age label; over 60 s it is labelled", () => {
		const d = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		d.setLast({ bpm: 64, atMs: -20 * S });
		d.push(0, null, null, null);
		const young = d.view(0, true) as { showAge?: boolean; ageText?: string; bpm?: number };
		expect(young.bpm).toBe(64);
		expect(young.showAge).toBe(false);
		expect(young.ageText).toBeUndefined();
		const old = new PulseDisplay({ levelCuts: UNTESTED_LEVEL_CUTS });
		old.setLast({ bpm: 64, atMs: -61 * S });
		old.push(0, null, null, null);
		expect(old.view(0, true)).toMatchObject({ bpm: 64, showAge: true, ageText: "1 min ago" });
	});
	it("the host's own visibility listener runs the return step: onVisible on a visible page only, one listener", () => {
		let fn: (() => void) | null = null;
		let adds = 0;
		const doc = {
			visibilityState: "hidden" as DocumentVisibilityState,
			addEventListener: (_: string, f: () => void) => { fn = f; adds++; },
			removeEventListener: () => { fn = null; },
		};
		let returns = 0;
		const stop = watchCameraReturn(() => ({ readyState: "live" }), () => {}, doc as never, { onVisible: () => returns++ });
		fn!();
		expect(returns).toBe(0);
		doc.visibilityState = "visible";
		fn!();
		expect(returns).toBe(1);
		expect(adds).toBe(1);
		stop();
	});
});
