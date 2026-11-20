// SPEC-S10 section 4 known answers K150 to K152 and K154 (2026-11-20): F33, the library pulls frames by the engine's priority task
// (scheduler.postTask) where it has one and by a timer where it has none; that is the default and the only path (the S5a winner V2;
// the `variant` option, the V0 branch and the bench's global deleted). K150 is red on 3911a58 (no option: V1, the timer). K153 and
// the S9 part of K152 are in s6Turn.test.ts (its priority thread). Answers of 3911a58: fixtures/s10-3911a58.json.
declare const require: (id: string) => any;
declare const __dirname: string;
const { readFileSync, readdirSync } = require("fs");
const { join } = require("path");
const { execSync } = require("child_process");
import { faceSourceRun } from "./loopFake";
import { faceScenarios, k76, type ScenarioOut } from "./s10Scenarios";

type Fix = { V1: { face: Record<string, ScenarioOut>; k76: ReturnType<typeof k76> }; V2: { face: Record<string, ScenarioOut>; k76: ReturnType<typeof k76> } };
const FIX = JSON.parse(readFileSync(join(__dirname, "fixtures", "s10-3911a58.json"), "utf8")) as Fix;
const ROOT = join(__dirname, "..", "..");

describe("S10 F33 one pull path, chosen by the engine", () => {
	it("K150 default: no option, no global, K75's scenario (work 50 ms at 33 ms frames): every pull posted through deps.postTask at end + 50, 0 timers, pullBy postTask", async () => {
		delete (globalThis as { __rppgLoopVariant?: unknown }).__rppgLoopVariant;
		const r = await faceSourceRun(33, 3_000, 50, 0, { postTask: true });
		const lc = r.loop as Record<string, unknown> | null;
		const gaps = r.takenAt.slice(5).map((x, i, a) => (i ? x - a[i - 1] : null)).filter((x): x is number => x != null);
		// eslint-disable-next-line no-console
		console.log(`K150 pullBy ${lc?.pullBy} tasks ${r.tasks} (delays ${[...new Set(r.taskMs)].join(",")}) timers ${r.timers} pulled ${lc?.pulled} gaps ${[...new Set(gaps)].join(",")}`);
		expect(lc?.pullBy).toBe("postTask");
		expect(r.timers).toBe(0);
		expect(r.tasks).toBeGreaterThan(20);
		expect(r.taskMs.slice(2).every((ms) => ms === 50)).toBe(true);
		expect(gaps.every((x) => x === 100)).toBe(true);
	});

	it("K151 fallback: deps.postTask null: the same pulls through setTimer; K73 to K76 give 3911a58's variant V1 taken sets and times; pullBy timer", async () => {
		const got = await faceScenarios(false);
		for (const k of Object.keys(FIX.V1.face)) {
			expect(got[k].taken).toEqual(FIX.V1.face[k].taken);
			expect(got[k].pulled).toBe(FIX.V1.face[k].pulled);
			expect(got[k].tasks).toBe(0);
		}
		expect(got.K73.timers).toBeGreaterThan(0);
		expect(k76(false)).toEqual(FIX.V1.k76);
		const r = await faceSourceRun(33, 1_000, 50, 0);
		expect((r.loop as Record<string, unknown>).pullBy).toBe("timer");
	});

	it("K152 identity: with the engine's task, K73 to K76 give, frame for frame, 3911a58's variant V2 taken sets (0 timers where it pulled)", async () => {
		const got = await faceScenarios(true);
		for (const k of Object.keys(FIX.V2.face)) {
			expect(got[k].taken).toEqual(FIX.V2.face[k].taken);
			expect(got[k].pulled).toBe(FIX.V2.face[k].pulled);
			expect(got[k].timers).toBe(0);
		}
		expect(k76(true)).toEqual(FIX.V2.k76);
	});

	it("K154 ceilings: one file calls requestVideoFrameCallback, no new constant, no __rppg identifier in dist/videoFrameLoop.js; the dist differs from 3911a58 in videoFrameLoop.js only", () => {
		const src = join(ROOT, "src");
		const callers = readdirSync(src).filter((f: string) => f.endsWith(".ts") && /\.requestVideoFrameCallback!?\(/.test(readFileSync(join(src, f), "utf8")));
		expect(callers).toEqual(["videoFrameLoop.ts"]);
		const loopSrc = readFileSync(join(src, "videoFrameLoop.ts"), "utf8");
		// 3911a58 had 4 module constants (variantOf, median, browserDeps, loops); F33 deletes variantOf and adds none
		expect((loopSrc.match(/^(export )?const /gm) ?? []).length).toBe(3);
		expect(/^(export )?const [A-Z][A-Z0-9_]+ /m.test(loopSrc)).toBe(false);
		expect(/variant|__rppg/.test(readFileSync(join(ROOT, "dist", "videoFrameLoop.js"), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""))).toBe(false);
		expect(/__rppg/.test(readFileSync(join(ROOT, "dist", "videoFrameLoop.js"), "utf8"))).toBe(false);
		// releasediff's class 2 (SPEC-S10 R1) on 3911a58 against this dist: shared .js whose code differs once comments, blank lines and
		// the sourceMappingURL line are stripped. Needs the fork's history (skipped with a printed line in an archive without it).
		const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/^\s*\/\/.*$/, "").trimEnd()).filter((l) => l.trim() !== "").join("\n");
		let base: string[];
		try {
			base = execSync("git ls-tree --name-only 3911a58 dist/", { cwd: ROOT, encoding: "utf8" }).split("\n").filter((f: string) => f.endsWith(".js"));
		} catch {
			// eslint-disable-next-line no-console
			console.log("K154 diff part: no git history of 3911a58 here, not run");
			return;
		}
		const changed: string[] = [];
		const only: string[] = [];
		for (const f of base) {
			let b: string;
			try {
				b = execSync(`git show 3911a58:packages/rppg-web/${f}`, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 });
			} catch {
				continue;
			}
			let c: string;
			try {
				c = readFileSync(join(ROOT, f), "utf8");
			} catch {
				only.push(`base:${f}`);
				continue;
			}
			if (strip(b) !== strip(c)) changed.push(f);
		}
		const now = readdirSync(join(ROOT, "dist")).filter((f: string) => f.endsWith(".js")).map((f: string) => `dist/${f}`);
		for (const f of now) if (!base.includes(f)) only.push(`cand:${f}`);
		// eslint-disable-next-line no-console
		console.log(`K154 dist .js changed from 3911a58: ${changed.join(" ") || "none"}; in one build only: ${only.join(" ") || "none"}`);
		expect(changed).toEqual(["dist/videoFrameLoop.js"]);
		expect(only).toEqual([]);
		expect(/__rppgLoopVariant/.test(execSync("git show 3911a58:packages/rppg-web/dist/videoFrameLoop.js", { cwd: ROOT, encoding: "utf8" }))).toBe(true);
	});
});
