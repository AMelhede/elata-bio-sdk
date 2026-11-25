import { LAST_RATE_MAX_AGE_MS, PERSONAL_RATE_MAX_AGE_MS, PERSONAL_RATE_SESSIONS } from "../lastRate";
import { PULSE_DISPLAY_RECENT_MS, PULSE_DISPLAY_RECOMMENDED, READING_FORCE_FIRST_MS, READING_FORCE_MARGIN_MAX_MS } from "../pulseDisplay";
import { WITHHOLDING_OFF_KINDS } from "../kindDefaults";

// Every number and limit the README and llms.txt state is read here from the constant that sets it, so a constant that
// changes later fails this test instead of leaving the docs wrong.

declare const require: (id: string) => any;
declare const __dirname: string;
const fs = require("fs") as { readFileSync: (p: string, enc: string) => string };
const path = require("path") as { join: (...p: string[]) => string };
const readme = fs.readFileSync(path.join(__dirname, "..", "..", "README.md"), "utf8");
const llms = fs.readFileSync(path.join(__dirname, "..", "..", "llms.txt"), "utf8");
const s = (ms: number) => ms / 1000;

describe("docs state the limits the code sets", () => {
	it("first number: about the forced time, never before the forced time less the margin", () => {
		expect(readme).toContain(`about ${s(READING_FORCE_FIRST_MS)} s of face time (never before ${s(READING_FORCE_FIRST_MS - READING_FORCE_MARGIN_MAX_MS)} s)`);
	});
	it("stored rates: session count and the one-year limit", () => {
		expect(PERSONAL_RATE_MAX_AGE_MS).toBe(365 * 24 * 3_600_000);
		for (const t of [readme, llms]) { expect(t).toContain(`up to ${PERSONAL_RATE_SESSIONS} session`); expect(t).toContain("older than a year"); }
	});
	it("last reading: the hour limit", () => {
		expect(LAST_RATE_MAX_AGE_MS).toBe(24 * 3_600_000);
		for (const t of [readme, llms]) expect(t).toContain("over 24 h old");
	});
	it("display windows: the bare recent window and the recommended one", () => {
		expect(readme).toContain(`up to ${s(PULSE_DISPLAY_RECENT_MS)} s for a bare \`PulseDisplay\``);
		expect(readme).toContain(`up to ${s(PULSE_DISPLAY_RECOMMENDED.recentMs)} s with \`kindDisplayOptions\``);
		expect(llms).toContain(`${s(PULSE_DISPLAY_RECOMMENDED.recentMs)} s with \`kindDisplayOptions\``);
	});
	it("withholding-off kinds: the count the table names", () => {
		const names = ["Windows Chromium", "Firefox", "iPhone WebKit", "Android Chromium", "Mac Safari"];
		expect(WITHHOLDING_OFF_KINDS.length).toBe(names.length);
		expect(readme).toContain("off for Windows Chromium and Firefox, iPhone WebKit, Android Chromium and Mac Safari.");
	});
});
