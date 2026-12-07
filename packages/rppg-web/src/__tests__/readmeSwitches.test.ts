import { PULSE_CHECK_RULE_NAMES, PulseCheck } from "../pulseCheck";

// The README and llms.txt name every pulse-check rule the check has, each entry point with its stability, and no
// version number a release would make wrong. Read from the package's own lists, so a new rule cannot be missed.

// Jest provides require and __dirname; this package's tests carry no Node type declarations.
declare const require: (id: string) => any;
declare const __dirname: string;
const fs = require("fs") as { readFileSync: (p: string, enc: string) => string };
const path = require("path") as { join: (...p: string[]) => string };

const readme = fs.readFileSync(path.join(__dirname, "..", "..", "README.md"), "utf8");
const llms = fs.readFileSync(path.join(__dirname, "..", "..", "llms.txt"), "utf8");
const pkg = require("../../package.json") as { name: string; exports: Record<string, unknown> };
const rules = readme.slice(readme.indexOf("## The pulse check"), readme.indexOf("## Per device kind"));
const entries = readme.slice(readme.indexOf("## Entry points and status"), readme.indexOf("## The pulse check"));

describe("README and llms.txt", () => {
	it.each([...PULSE_CHECK_RULE_NAMES])("the README's rule table has a row for %s", (name) => {
		expect(rules).toMatch(new RegExp(`^\\| \`${name}\` \\|`, "m"));
	});
	it("the README and llms.txt name rule trackerFirstNumber and the push's sixth argument", () => {
		expect(rules).toMatch(/^\| `trackerFirstNumber` \|/m);
		expect(llms).toMatch(/`trackerFirstNumber`/);
		expect(readme).toMatch(/rd\?\.source \?\? null, m\.trackerBpm\)/);
		expect(llms).toMatch(/m\.trackerBpm/);
		expect(readme).toMatch(/seven rules/);
	});
	it.each([...PULSE_CHECK_RULE_NAMES])("llms.txt names rule %s", (name) => {
		expect(llms).toMatch(new RegExp(`\`${name}\``));
	});
	it("the rule table lists no rule the check does not have", () => {
		const rows = [...rules.matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]);
		expect(rows.sort()).toEqual([...PULSE_CHECK_RULE_NAMES, "trackerFirstNumber"].sort());
		expect(Object.keys(new PulseCheck().rules).sort()).toEqual([...PULSE_CHECK_RULE_NAMES].sort());
	});
	it("every entry point package.json exports has a row, and the one outside the promise says so", () => {
		for (const k of Object.keys(pkg.exports).filter((k) => k.startsWith("./") && !k.includes("*") && k !== "./package.json")) {
			expect(entries).toContain(`${pkg.name}/${k.slice(2)}`);
		}
		for (const k of ["host"]) {
			expect(entries).toMatch(new RegExp(`\`${pkg.name}/${k}\` \\|[^\\n]*Not covered`));
		}
	});
	it("names no package version (the version lives in package.json and the changelog)", () => {
		const own = /\b0\.1[4-9]\.\d+\b|\b1\.\d+\.\d+\b/;
		expect(readme.slice(0, readme.indexOf("## The engine and the session"))).not.toMatch(own);
		expect(llms).not.toMatch(own);
	});
	it("every entry point the README or llms.txt names is one package.json exports", () => {
		const doors = new Set(Object.keys(pkg.exports));
		for (const text of [readme, llms]) {
			for (const m of text.matchAll(/@elata-biosciences\/rppg-web\/([a-z][\w-]*)/g)) {
				if (m[1] === "pkg") continue;
				expect(doors.has(`./${m[1]}`)).toBe(true);
			}
		}
	});
	it("names the face-time counter an app draws a first-number bar from, on both doors", () => {
		expect(readme).toMatch(/`faceMs`/);
		expect(readme).toMatch(/`display\.faceTimeMs\(\)`/);
	});
	it("the README names none of the deleted withholding rules", () => {
		for (const gone of ["blinkGate", "roomLight", "lightTaint", "slowDouble", "heldFrames"]) {
			expect(readme).not.toContain(gone);
			expect(llms).not.toContain(gone);
		}
	});
	it("states what the device keeps: up to 400 sessions, and that a photo can show a first number at 30 s", () => {
		expect(readme).toMatch(/up to 400 sessions/);
		expect(readme).not.toMatch(/and nothing else,\nin `localStorage`/);
		expect(readme).toMatch(/a photo can show a number then/);
	});
	it("points to no file or helper the package does not ship", () => {
		expect(readme).not.toMatch(/CHANGELOG\.md/);
		expect(readme).not.toMatch(/initEegWasm/);
		expect(readme).not.toMatch(/create-elata-demo/);
	});
	it("states the true limits: first number about 30 s and never before 25 s, best passed in the sample, 24 h last reading, no lockstep claim, repo-only files named", () => {
		expect(readme).toMatch(/about 30 s of face time \(never before 25 s\)/);
		expect(readme).toMatch(/display\.push\(now, rd\?\.bpm \?\? null, rd\?\.tier \?\? null, rd\?\.bpm \?\? null/);
		expect(readme).toMatch(/null when it is over 24 h old/);
		expect(llms).toMatch(/null when it is over 24 h old/);
		expect(readme).not.toMatch(/tested in\s+lockstep/);
		expect(readme).toMatch(/not in the package/);
		expect(readme).not.toMatch(/none older than a year/);
		expect(llms).not.toMatch(/none older than a year/);
	});
});
