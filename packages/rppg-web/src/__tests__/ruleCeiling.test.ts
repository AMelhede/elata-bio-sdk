import { PULSE_CHECK_RULE_NAMES } from "../pulseCheck";

// The pulse check's rules are the six per-kind table entries (kindDefaults.ts). A growing list of special-case rules
// is the sign the design is wrong, so the count may not grow by accident: adding a rule fails this test until its
// author raises the ceiling here on purpose. Deleting a rule lowers the ceiling.
const RULE_CEILING = 6;

describe("rule ceiling", () => {
	it("the count of the pulse check's rules never grows without a deliberate change here", () => {
		expect(PULSE_CHECK_RULE_NAMES.length).toBeLessThanOrEqual(RULE_CEILING);
	});
});
