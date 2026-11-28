// Audit 2026-11-28 (patch 05): the README said nothing about Content Security Policy, and a strict policy without
// 'wasm-unsafe-eval' leaves the page on "Measuring" (measured in Chromium). The privacy statement and the CSP line a
// developer needs ship with the package.
export {};
declare const require: (id: string) => any;
declare const __dirname: string;
const fs = require("fs") as { readFileSync: (p: string, enc: string) => string };
const path = require("path") as { join: (...p: string[]) => string };
const readme = fs.readFileSync(path.join(__dirname, "..", "..", "README.md"), "utf8");

it("the README has a privacy and security section with the CSP a page needs", () => {
	const i = readme.indexOf("## Privacy and security");
	expect(i).toBeGreaterThan(-1);
	const s = readme.slice(i, readme.indexOf("\n## ", i + 5));
	expect(s).toMatch(/'wasm-unsafe-eval'/);
	expect(s).toMatch(/worker-src 'self' blob:/);
	expect(s).toMatch(/GOOGLE_HOSTED_LANDMARKER/);
	expect(s).toMatch(/elata-rppg:last-rate/);
	expect(s).toMatch(/rememberRate: false/);
	expect(s).toMatch(/SECURITY\.md/);
	expect(s).not.toMatch(/[\u2013\u2014]/);
});
