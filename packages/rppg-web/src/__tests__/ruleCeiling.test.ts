import { PULSE_CHECK_RULE_NAMES } from "../pulseCheck";

// The pulse check's rules are the eleven per-kind table entries (kindDefaults.ts): six, and the five withholding rules
// on for the kinds not tested without them. A growing list of special-case rules
// is the sign the design is wrong, so the count may not grow by accident: adding a rule fails this test until its
// author raises the ceiling here on purpose. Deleting a rule lowers the ceiling. 12 on 2026-11-27 for unprovenTracker
// (PATCH, named debt, expires 2026-12-10): a per-kind switch left out of PULSE_CHECK_RULE_NAMES so recordings and every
// kind it is off for keep their rule set key for key, counted here as one rule. On by kind once its lab stage and blind
// check clear it, or its code removed, by 2026-12-10.
const RULE_CEILING = 12;
/** Switches of the check that are rules but not in PULSE_CHECK_RULE_NAMES (left out of recordings). */
const OTHER_RULES = ["unprovenTracker"] as const;

describe("rule ceiling", () => {
	it("the count of the pulse check's rules never grows without a deliberate change here", () => {
		expect(PULSE_CHECK_RULE_NAMES.length + OTHER_RULES.length).toBeLessThanOrEqual(RULE_CEILING);
	});
});
