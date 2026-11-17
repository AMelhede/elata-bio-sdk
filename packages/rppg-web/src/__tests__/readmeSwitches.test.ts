import { FIX_SWITCH_NAMES } from "../fixSwitches";
import { HEAD_LANDMARKS, PULSE_CHECK_RULE_NAMES, headCentre } from "../pulseCheck";
import { OWN_PULSE_LOW_BAND_BPM, OWN_PULSE_MIN_AGREEING, REGIONS } from "../pulseCheckCore";

// Testers log every result against the switches the README lists. In 0.15.0-test.5 the README
// still listed five fix switches ("`fixes: false` turns all five off") while the build had seven
// (analysisWidth and analysisWorker, both on by default), so a tester could not know two of the
// things that changed. Read from the package's own lists, so a new switch cannot be missed again.

// Jest provides require and __dirname; this package's tests carry no Node type declarations.
declare const require: (id: string) => any;
declare const __dirname: string;
const fs = require("fs") as { readFileSync: (p: string, enc: string) => string };
const path = require("path") as { join: (...p: string[]) => string };

const readme = fs.readFileSync(path.join(__dirname, "..", "..", "README.md"), "utf8");
const llms = fs.readFileSync(path.join(__dirname, "..", "..", "llms.txt"), "utf8");
const switches = readme.slice(readme.indexOf("## Switches"), readme.indexOf("## What the original package is"));
const example = switches.slice(switches.indexOf("```ts"), switches.indexOf("```", switches.indexOf("```ts") + 5));

describe("README Switches section", () => {
	it("is where it is expected", () => {
		expect(switches.length).toBeGreaterThan(0);
		expect(example.length).toBeGreaterThan(0);
	});

	it.each([...FIX_SWITCH_NAMES])("has a row for fixes.%s and shows it at its default in the example", (name) => {
		expect(switches).toMatch(new RegExp(`^\\| \`fixes\\.${name}\` \\|`, "m"));
		expect(example).toMatch(new RegExp(`\\b${name}: true,`));
	});

	it.each([...PULSE_CHECK_RULE_NAMES])("names pulse-check rule %s in the table and the example", (name) => {
		expect(switches).toMatch(new RegExp(`^\\| \`pulseCheckRules\` \\|.*\`${name}\``, "m"));
		expect(example).toMatch(new RegExp(`\\b${name}: true,`));
	});

	it.each([...PULSE_CHECK_RULE_NAMES])("llms.txt, read by tools and agents, names pulse-check rule %s", (name) => {
		expect(llms).toMatch(new RegExp(`\`${name}\``));
	});

	it("does not count the switches in words a new one would make wrong", () => {
		expect(switches).not.toMatch(/\ball (two|three|four|five|six|seven|eight|nine|ten)\b/);
	});
});

// The movement rule reads the head's bone landmarks by MediaPipe face-mesh index. 0.15.0-test.6's
// README said only that frames need "face landmarks", but a 68-point detector's landmarks give
// headCentre no head (it needs every index up to the highest in HEAD_LANDMARKS), so every window is
// blind and no rate shows. The README names the mesh and the cut-off, and the cut-off is the code's.
describe("README Things to know", () => {
	const things = readme.slice(readme.indexOf("Things to know"), readme.indexOf("## What the original package is"));
	const highest = Math.max(...HEAD_LANDMARKS);
	const mesh = (n: number) => Array.from({ length: n }, () => ({ x: 0.5, y: 0.5 }));

	// A fresh app on a generated face with the pulse on the cheeks only (2026-10-11) showed 70 after
	// 24 s and never showed 50 in 120 s, while the check's own one-second line sat at 49 with room to
	// spare: below OWN_PULSE_LOW_BAND_BPM a window counts only when every region carries the line, and
	// that face's forehead carried none. The table row says "forehead and both cheeks agree", which
	// is that low-band rule; above it two regions suffice. Testers meet the difference on people
	// resting under the bar whose forehead cannot be read, so the README names it, with the code's
	// numbers.
	it("names the rate below which every region must carry the pulse, and how many suffice above it", () => {
		const words = ["no", "one", "two", "three", "four"];
		const flat = things.replace(/\s+/g, " ");
		expect(REGIONS).toEqual(["forehead", "leftCheek", "rightCheek"]);
		expect(flat).toContain(`Below ${OWN_PULSE_LOW_BAND_BPM} beats a minute, the forehead and both cheeks must each carry the pulse.`);
		expect(flat).toContain(`Above it, ${words[OWN_PULSE_MIN_AGREEING]} of the ${words[REGIONS.length]} agreeing are enough`);
	});
});

// Readers install the exact version the README's install line names, and tools follow llms.txt's
// source link. Both are read from package.json (official name, version and homepage repository),
// so bumping package.json alone cannot leave either naming the build before or another identity.
describe("README and llms.txt name this build", () => {
	const pkg = require("../../package.json") as { name: string; version: string; homepage: string };
	const repo = pkg.homepage.match(/^(https:\/\/github\.com\/[^/]+\/[^/#]+)/)?.[1];

	it("the README's version line and install line give package.json's name and version", () => {
		expect(pkg.name).toBe("@elata-biosciences/rppg-web");
		expect(readme).toContain(`Version ${pkg.version} adds`);
		expect(readme).toContain(`npm install ${pkg.name}@${pkg.version}\n`);
		expect(readme).not.toMatch(/@amelhede\/|-test\.\d+/);
	});

	it("llms.txt's source link points at the repository package.json's homepage names", () => {
		expect(repo).toBeTruthy();
		expect(llms).toContain(`${repo}/tree/main/packages/rppg-web`);
		expect(llms).not.toMatch(/AMelhede|release\/test/);
	});
});

// PUBLISHING.md is what the person publishing follows, from a fresh window. Its first line names the
// branch it publishes from and its checkout command must name the same one; every version it names
// is package.json's, and its app line pins the official name to exactly that version.
describe("PUBLISHING.md names this branch and this build", () => {
	const pkg = require("../../package.json") as { name: string; version: string };
	const publishing = fs.readFileSync(path.join(__dirname, "..", "..", "PUBLISHING.md"), "utf8");
	const branch = publishing.match(/This branch \(`([^`]+)`\)/)?.[1];

	it("checks out the branch its first line names, and names no other release branch", () => {
		expect(branch).toMatch(/^release\//);
		expect(publishing).toContain(`git checkout -B ${branch} origin/${branch}`);
		const named = publishing.match(/release\/[\w.-]+/g) ?? [];
		expect(named.length).toBeGreaterThan(0);
		expect(named.every((b) => b === branch)).toBe(true);
	});

	it("gives package.json's version wherever it names a version, and the app line pins it", () => {
		// the npm CLI's own minimum ("npm 11.15.0 or newer") is not this package's version
		const named = publishing.replace(/npm \d+\.\d+\.\d+/g, "").match(/\b\d+\.\d+\.\d+(-test\.\d+)?\b/g) ?? [];
		expect(named.length).toBeGreaterThan(0);
		expect(named.every((v) => v === pkg.version)).toBe(true);
		expect(publishing).toContain(`"${pkg.name}": "${pkg.version}"`);
	});

	it("reads the version it publishes from package.json", () => {
		expect(publishing).toContain(`node -p "require('./package.json').version"`);
	});
});

// npm shows the package.json description beside the name, so it is the first thing a tester reads.
// 0.15.0-test.5's said "five heart-rate fixes and a real-pulse check" while the build had seven
// switches (five fixes, two speed changes) and a check with five rules. Its counts are read from the
// same lists, and the speed changes from the README rows that say "Speed.".
describe("package.json description", () => {
	const pkg = require("../../package.json") as { description: string };
	const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty", "twenty-one", "twenty-two", "twenty-three", "twenty-four", "twenty-five", "twenty-six", "twenty-seven", "twenty-eight"];
	const speed = FIX_SWITCH_NAMES.filter((name) =>
		new RegExp(`^\\| \`fixes\\.${name}\` \\| Speed\\.`, "m").test(switches),
	).length;

	it("counts the fix switches, the speed changes among them and the check's rules the build has", () => {
		expect(speed).toBeGreaterThan(0);
		expect(pkg.description).toContain(`${words[FIX_SWITCH_NAMES.length]} fix switches`);
		expect(pkg.description).toContain(`${words[speed]} speed change${speed === 1 ? "" : "s"}`);
		expect(pkg.description).toContain(`real-pulse check with ${words[PULSE_CHECK_RULE_NAMES.length]} rules`);
	});

	it("is one sentence", () => {
		expect(pkg.description.trim().split(/[.!?](\s|$)/).filter((s) => s.trim()).length).toBe(1);
	});
});
