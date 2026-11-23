import { PULSE_CHECK_RULE_NAMES, resolvePulseCheckRules } from "../pulseCheck";

// Jest provides require and __dirname; this package's tests carry no Node type declarations.
declare const require: (id: string) => any;
declare const __dirname: string;

// Off switches are inventory with a carrying cost (Hodgson, "Feature Toggles", martinfowler.com: keep the inventory
// low and cap the count). Every rule that is off by default is listed here; a new off switch fails this test until its
// author lists it and raises the cap on purpose. The cap only goes down. tracker, localSpread and the five withholding
// rules are off in the library and on for the device kinds of the kind table (kindDefaults.ts).
const OFF_SWITCHES = ["tracker", "localSpread", "blinkGate", "roomLight", "lightTaint", "slowDouble", "heldFrames"];
const MAX_OFF = 7;

describe("off-by-default switch inventory", () => {
	it("every rule off by default is listed, and nothing listed is gone", () => {
		const resolved = resolvePulseCheckRules();
		const offRules = PULSE_CHECK_RULE_NAMES.filter((n) => resolved[n] === false);
		expect([...offRules].sort()).toEqual([...OFF_SWITCHES].sort());
	});
	it("stays at or under the cap", () => {
		expect(OFF_SWITCHES.length).toBeLessThanOrEqual(MAX_OFF);
	});
});

// Session-level switches (createRppgSession options, off unless set) are inventory too, with their own list and
// ceiling.
const OPTION_SWITCHES = ["backgroundFrames"];
const MAX_SESSION_OFF = 1;

describe("off-by-default session switch inventory", () => {
	const src = (require("fs") as { readFileSync: (p: string, e: string) => string }).readFileSync(
		(require("path") as { join: (...p: string[]) => string }).join(__dirname, "..", "rppgSession.ts"),
		"utf8",
	);
	it("every listed switch is a session option", () => {
		for (const n of OPTION_SWITCHES) expect(src).toMatch(new RegExp(`^\\t${n}\\?:`, "m"));
	});
	it("stays at or under its own cap", () => {
		expect(OPTION_SWITCHES.length).toBeLessThanOrEqual(MAX_SESSION_OFF);
	});
});
