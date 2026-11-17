import { PulseTracker } from "../pulseTracker";
import { PULSE_CHECK_RULE_NAMES, PulseCheck, resolvePulseCheckRules, shownPulseBpm } from "../pulseCheck";

// Rule startEvidence is deleted (2026-11-13): its blind check failed (net value 28.64 to 26.58 on the sealed lab people,
// evsave TRIED FB3 and L17) and the owner removed it on every kind. Asking for it changes nothing: the tracker is never
// handed a growing window, and the first number comes when it does without the rule.
function run(rules: Record<string, boolean>, seconds = 30) {
	const check = new PulseCheck({ rules: rules as never, personalRate: 72 });
	let first: number | null = null;
	const handed: unknown[] = [];
	const T = (check as unknown as { tracker: PulseTracker }).tracker;
	const step = T.step.bind(T);
	T.step = (t, s, ev) => {
		const w = (ev as { wholeS?: number | null } | undefined)?.wholeS;
		if (w != null) handed.push(w);
		return step(t, s, ev);
	};
	const shown: Array<number | null> = [];
	for (let i = 0; i < seconds * 30; i++) {
		const t = (i * 1000) / 30;
		const p = Math.sin((2 * Math.PI * 1.2 * t) / 1000);
		const c = { r: 100 + 0.12 * p, g: 100 + 0.4 * p, b: 100 + 0.24 * p };
		check.push(t, [c, c, c]);
		const b = shownPulseBpm(check.getState());
		shown.push(b);
		if (first == null && b != null) first = t / 1000;
	}
	return { first, handed, shown };
}

describe("rule startEvidence is deleted", () => {
	it("is not a rule any more", () => {
		expect(PULSE_CHECK_RULE_NAMES as readonly string[]).not.toContain("startEvidence");
		expect(resolvePulseCheckRules() as unknown as Record<string, boolean>).not.toHaveProperty("startEvidence");
		expect((PulseTracker.prototype as unknown as Record<string, unknown>).markStart).toBeUndefined();
	});
	it("asking for it changes nothing: no growing window is handed to the tracker, the same numbers show", () => {
		const off = run({ tracker: true });
		const asked = run({ tracker: true, startEvidence: true });
		expect(asked.handed).toHaveLength(0);
		expect(asked.first).toBe(off.first);
		expect(asked.shown).toEqual(off.shown);
	});
});
