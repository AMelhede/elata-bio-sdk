import { TRACKER_FIRST_NUMBER_KINDS, kindDisplayOptions, kindLevelCuts, trackerFirstNumberByDefault } from "../kindDefaults";
import { PULSE_DISPLAY_PROVEN_TIER, PulseDisplay, type PulseDisplayView } from "../pulseDisplay";

// Rule trackerFirstNumber's display half, PulseDisplay followTracker (PATCH, named debt, expires with 1.1.0; idea
// next-forced-follow, arm T0 of lane/lean/next/repick/repick.mjs): until a proven reading is pushed, a number on screen is the
// newest tracker rate pushed (else the newest number pushed), at every view. Known answers F1 to F5.

type Push = { t: number; bpm: number | null; tier: number | null; tracker: number | null; face?: boolean };
const run = (pushes: Push[], follow: boolean, kind = "windows-chromium") => {
	const d = new PulseDisplay({ ...kindDisplayOptions(kind), followTracker: follow, levelCuts: kindLevelCuts(kind) });
	return pushes.map((p) => {
		d.push(p.t, p.bpm, p.tier, p.bpm, p.bpm == null ? null : "window", p.tracker);
		return d.view(p.t, p.face ?? true);
	});
};
const num = (v: PulseDisplayView) => ("bpm" in v ? v.bpm : null);
const strip = (v: PulseDisplayView) => ("bpm" in v ? { ...v, bpm: 0 } : v);

/**
 * The screened arm (repick.mjs followArm at R 0 with source T): in the zone the newest tracker, else the newest number, else the
 * screen. One deliberate difference: a view with no number of this session on screen (state "measuring", the last reading with
 * its age, e.g. "1 min ago" after a return) keeps that reading, never a fresh tracker rate under an old age label.
 */
const armT0 = (pushes: Push[], screen: (number | null)[], lastOnly: boolean[] = []) => {
	let trk: number | null = null, eng: number | null = null, proven = false;
	return pushes.map((p, i) => {
		if (p.tracker != null) trk = p.tracker;
		if (p.bpm != null) eng = p.bpm;
		if (p.tier != null && p.tier >= PULSE_DISPLAY_PROVEN_TIER) proven = true;
		const zone = screen[i] != null && !proven && !lastOnly[i];
		return zone ? Math.round(trk ?? eng ?? (screen[i] as number)) : screen[i];
	});
};

// 90 s at 1 s reads: unproven window readings of 80, the tracker at 70 then 74, a proven reading of 72 from 70 s.
const series = (): Push[] =>
	Array.from({ length: 90 }, (_, i) => ({
		t: i * 1000,
		bpm: i < 8 ? null : i >= 70 ? 72 : 80,
		tier: i < 8 ? null : i >= 70 ? 5 : 1,
		tracker: i < 12 ? null : i >= 70 ? null : i < 45 ? 70 : 74,
	}));

describe("PulseDisplay followTracker", () => {
	test("F1 off: the tracker argument changes nothing (views byte-equal with and without it)", () => {
		const p = series();
		const a = run(p, false), b = run(p.map((x) => ({ ...x, tracker: null })), false);
		expect(JSON.stringify(a)).toBe(JSON.stringify(b));
	});
	test("F2 on: a number where off has one, every field equal but the number", () => {
		const p = series();
		const off = run(p, false), on = run(p, true);
		expect(on.map((v) => num(v) != null)).toEqual(off.map((v) => num(v) != null));
		expect(on.map(strip)).toEqual(off.map(strip));
	});
	test("F3 on: the number is the newest tracker rate before anything proven, the newest number before the first tracker rate, the display's own after a proven reading", () => {
		const p = series();
		const off = run(p, false), on = run(p, true);
		const shown = on.map(num);
		const firstNum = shown.findIndex((x) => x != null);
		expect(firstNum).toBeGreaterThan(0);
		for (let i = firstNum; i < 70; i++) expect(shown[i]).toBe(i < 12 ? 80 : i < 45 ? 70 : 74);
		for (let i = 70; i < 90; i++) expect(shown[i]).toBe(num(off[i]));
		expect(shown).toEqual(armT0(p, off.map(num)));
	});
	test("F6 on, but no push ever carries the tracker argument: views byte-equal to off (an app that does not pass Metrics.trackerBpm)", () => {
		const p = series();
		const d = new PulseDisplay({ ...kindDisplayOptions("windows-chromium"), levelCuts: kindLevelCuts("windows-chromium") });
		const v = p.map((x) => {
			d.push(x.t, x.bpm, x.tier, x.bpm, x.bpm == null ? null : "window");
			return d.view(x.t, true);
		});
		expect(JSON.stringify(v)).toBe(JSON.stringify(run(p, false)));
	});
	test("F4 no face: measuring with or without the rule; the number comes back as the newest tracker rate", () => {
		const p = series().map((x) => ({ ...x, face: !(x.t >= 40000 && x.t < 43000) }));
		const on = run(p, true);
		for (let i = 40; i < 43; i++) expect(on[i].kind).toBe("measuring");
		expect(num(on[50])).toBe(74);
	});
	test("F5 property: 200 seeded random series, on equals the screened arm T0 at every view and off but for the number", () => {
		let seed = 7;
		const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
		let differ = 0, followed = 0, kept = 0;
		for (let s = 0; s < 200; s++) {
			const provenAt = rnd() < 0.5 ? Math.floor(20 + rnd() * 100) : 999;
			const p: Push[] = Array.from({ length: 130 }, (_, i) => {
				const has = i > 5 && rnd() < 0.9;
				return {
					t: i * 1000 + Math.floor(rnd() * 300),
					bpm: has ? 55 + Math.floor(rnd() * 60) : null,
					tier: has ? (i >= provenAt ? 4 + Math.floor(rnd() * 2) : Math.floor(rnd() * 4)) : null,
					tracker: rnd() < 0.7 && i > 8 ? 50 + Math.floor(rnd() * 70) : null,
					face: rnd() < 0.97,
				};
			});
			const off = run(p, false), on = run(p, true);
			const lastOnly = off.map((v) => v.kind === "last" && v.state === "measuring");
			kept += lastOnly.filter((x, i) => x && armT0(p, off.map(num))[i] !== num(off[i])).length;
			const want = armT0(p, off.map(num), lastOnly);
			on.forEach((v, i) => {
				if (num(v) !== want[i] || JSON.stringify(strip(v)) !== JSON.stringify(strip(off[i]))) differ++;
				if (num(v) !== num(off[i])) followed++;
			});
		}
		expect(differ).toBe(0);
		expect(followed).toBeGreaterThan(1000);
		// The two views of the deliberate difference above (seed 7): the last reading kept with its age.
		expect(kept).toBe(2);
	});
});

describe("kind table: trackerFirstNumber and followTracker on exactly the three Chromium kinds of the REPICK verdict", () => {
	const KINDS = ["windows-chromium", "windows-firefox", "android-chromium", "android-firefox", "iphone-webkit", "ipad-webkit", "mac-chromium", "mac-safari", "mac-firefox", "other"];
	test("the display half is on where the reading half is, and nowhere else", () => {
		expect([...TRACKER_FIRST_NUMBER_KINDS].sort()).toEqual(["android-chromium", "mac-chromium", "windows-chromium"]);
		expect(KINDS.filter((k) => kindDisplayOptions(k).followTracker === true)).toEqual(["windows-chromium", "android-chromium", "mac-chromium"]);
		expect(trackerFirstNumberByDefault("android", "chrome")).toBe(true);
		expect(trackerFirstNumberByDefault("mac", "chrome")).toBe(true);
		expect(trackerFirstNumberByDefault("iphone", "safari")).toBe(false);
		expect(KINDS.filter((k) => "followTracker" in kindDisplayOptions(k))).toEqual(["windows-chromium", "android-chromium", "mac-chromium"]);
		expect(trackerFirstNumberByDefault("mac", "safari")).toBe(false);
	});
});
