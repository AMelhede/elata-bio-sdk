import { PULSE_CHECK_RULE_NAMES } from "../pulseCheck";

// The pulse check's rules are the six per-kind table entries (kindDefaults.ts) and trackerFirstNumber. A growing list of special-case rules
// is the sign the design is wrong, so the count may not grow by accident: adding a rule fails this test until its
// author raises the ceiling here on purpose. Deleting a rule lowers the ceiling. trackerFirstNumber is a per-kind switch
// left out of PULSE_CHECK_RULE_NAMES so recordings and every kind it is off for keep their rule set key for key, counted
// here as one rule.
const RULE_CEILING = 7;
/** Switches of the check that are rules but not in PULSE_CHECK_RULE_NAMES (left out of recordings). */
const OTHER_RULES = ["trackerFirstNumber"] as const;

describe("rule ceiling", () => {
	it("the count of the pulse check's rules never grows without a deliberate change here", () => {
		expect(PULSE_CHECK_RULE_NAMES.length + OTHER_RULES.length).toBeLessThanOrEqual(RULE_CEILING);
		// The ceiling is met exactly: a deleted rule lowers it here.
		expect(PULSE_CHECK_RULE_NAMES.length + OTHER_RULES.length).toBe(RULE_CEILING);
	});
});
