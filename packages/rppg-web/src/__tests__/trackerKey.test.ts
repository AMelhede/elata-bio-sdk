import { PulseDisplay } from "../pulseDisplay";
import { DISPLAY_BY_KIND, TRACKER_FIRST_NUMBER_KINDS, kindDisplayOptions } from "../kindDefaults";

// Row 17, the per-kind key (audit 2026-12-01): an app that hands the sixth push argument `trackerBpm ?? null` must get the same
// screen as one that hands nothing, on every kind the tracker follow is not switched on for. The key is the kind table alone.
const S = 1000;
type Arg = undefined | null | number;
function views(kind: string, tracker: Arg): string {
	const d = new PulseDisplay(kindDisplayOptions(kind));
	const out: unknown[] = [];
	for (let t = 0; t <= 70; t++) {
		const bpm = t < 8 ? null : 66 + (t % 7);
		d.push(t * S, bpm, t < 8 ? 0 : 2, bpm, "check", tracker === undefined ? undefined : tracker);
		out.push(d.view(t * S, true));
	}
	return JSON.stringify(out);
}
describe("the tracker follow key", () => {
	for (const kind of Object.keys(DISPLAY_BY_KIND)) {
		const on = TRACKER_FIRST_NUMBER_KINDS.includes(kind);
		it(`${kind}: ${on ? "follow is on" : "null, a number and nothing give the same screen"}`, () => {
			expect(kindDisplayOptions(kind).followTracker === true).toBe(on);
			if (!on) {
				const none = views(kind, undefined);
				expect(views(kind, null)).toBe(none);
				expect(views(kind, 90)).toBe(none);
			}
		});
	}
});
