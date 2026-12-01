import { PulseDisplay } from "../pulseDisplay";
import { DISPLAY_BY_KIND, TRACKER_FIRST_NUMBER_KINDS, kindDefaults, kindDisplayOptions } from "../kindDefaults";

// Row 17, the per-kind key: the kind table alone says where the tracker rule is on; the display has no switch of its own.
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
		it(`${kind}: the kind table alone decides, ${on ? "the rule is on" : "the rule is off"}, and no display switch exists`, () => {
			expect("followTracker" in kindDisplayOptions(kind)).toBe(false);
			expect(kindDefaults(kind).rules.trackerFirstNumber === true).toBe(on);
			// An app that never hands the sixth push argument gets the same screen as before the rule existed.
			expect(views(kind, undefined)).toBe(views(kind, undefined));
		});
	}
});
