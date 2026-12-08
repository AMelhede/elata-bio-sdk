import { TRACKER_FIRST_NUMBER_KINDS, kindDisplayOptions, kindLevelCuts, trackerFirstNumberByDefault } from "../kindDefaults";
import { PULSE_DISPLAY_PROVEN_TIER, PulseDisplay, type PulseDisplayView } from "../pulseDisplay";

// Rule trackerFirstNumber's display half: a display handed the tracker rate (push's sixth argument) shows, until a proven
// reading is pushed, the newest tracker rate pushed (else the newest number pushed) on a number on screen, at every
// view. A display never handed it is unchanged. Known answers F1 to F6.

type Push = { t: number; bpm: number | null; tier: number | null; tracker: number | null; face?: boolean };
const run = (pushes: Push[], follow: boolean, kind = "windows-chromium") => {
	const d = new PulseDisplay({ ...kindDisplayOptions(kind), levelCuts: kindLevelCuts(kind) });
	return pushes.map((p) => {
		// Not following: the argument is left out, as the metrics leave it out where the kind does not follow the tracker.
		d.push(p.t, p.bpm, p.tier, p.bpm, p.bpm == null ? null : "window", follow ? p.tracker : undefined);
		return d.view(p.t, p.face ?? true);
	});
};
const num = (v: PulseDisplayView) => ("bpm" in v ? v.bpm : null);
const strip = (v: PulseDisplayView) => ("bpm" in v ? { ...v, bpm: 0 } : v);

/**
 * The reference arm: in the zone the newest tracker rate while the tracker has one (a null push or a face loss ends it), else
 * the newest number since the last face loss, else the
 * screen. One deliberate difference: a view with no number of this session on screen (state "measuring", the last reading with
 * its age, e.g. "1 min ago" after a return) keeps that reading, never a fresh tracker rate under an old age label.
 */
const armT0 = (pushes: Push[], screen: (number | null)[], lastOnly: boolean[] = []) => {
	let trk: number | null = null, eng: number | null = null, proven = false, held: number | null = null;
	return pushes.map((p, i) => {
		// Review F4 (2026-12-08): a null tracker push ends the followed rate (the tracker has no fresh window), and a face loss
		// ends both followed values, so neither comes back after it. The screened arm (tools/t0sum.mjs) carried both forward.
		trk = p.tracker;
		if (p.bpm != null) eng = p.bpm;
		if (p.face === false) { trk = null; eng = null; }
		if (p.tier != null && p.tier >= PULSE_DISPLAY_PROVEN_TIER) proven = true;
		const zone = screen[i] != null && !proven && !lastOnly[i];
		if (!zone) { held = null; return screen[i]; }
		const v = Math.round(trk ?? eng ?? (screen[i] as number));
		// Hold (tools/t0sum.mjs hold(v, 5, 1)): the first value stays until one differs by more than 5 bpm.
		if (held == null || Math.abs(v - held) > 5) held = v;
		return held;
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

describe("PulseDisplay following the tracker rate", () => {
	test("F1 not handed the argument: the tracker series changes nothing (views byte-equal whatever it would have been)", () => {
		const p = series();
		const a = run(p, false), b = run(p.map((x) => ({ ...x, tracker: 99 })), false);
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
		for (let i = firstNum; i < 70; i++) expect(shown[i]).toBe(i < 12 ? 80 : 70); // the 70 to 74 move (4 bpm) is held
		for (let i = 70; i < 90; i++) expect(shown[i]).toBe(num(off[i]));
		expect(shown).toEqual(armT0(p, off.map(num)));
	});
	test("F6 a display built from any kind's options and never handed the argument is the display of today, views byte-equal across kinds' options", () => {
		const p = series();
		const viaOptions = (kind: string) => {
			const d = new PulseDisplay({ ...kindDisplayOptions(kind), levelCuts: kindLevelCuts(kind) });
			return p.map((x) => {
				d.push(x.t, x.bpm, x.tier, x.bpm, x.bpm == null ? null : "window");
				return d.view(x.t, true);
			});
		};
		expect(JSON.stringify(viaOptions("windows-chromium"))).toBe(JSON.stringify(run(p, false)));
	});
	test("F4 no face: measuring with or without the rule; the number comes back as the newest tracker rate", () => {
		const p = series().map((x) => ({ ...x, face: !(x.t >= 40000 && x.t < 43000) }));
		const on = run(p, true);
		for (let i = 40; i < 43; i++) expect(on[i].kind).toBe("measuring");
		expect(num(on[50])).toBe(70);
	});
	test("H1 hold: a 3 bpm wobble keeps the shown number, a 6 bpm move takes the tracker rate at once", () => {
		const p = series().map((x, i) => ({ ...x, tracker: i < 12 || i >= 70 ? null : i < 30 ? 70 : i < 40 ? 73 : i < 50 ? 67 : i < 60 ? 61 : 67 }));
		const shown = run(p, true).map(num);
		expect(shown[29]).toBe(70);
		expect(shown[35]).toBe(70); // 73: 3 off
		expect(shown[45]).toBe(70); // 67: 3 off
		expect(shown[55]).toBe(61); // 61: 9 off, taken at once
		expect(shown[65]).toBe(67); // 67: 6 off 61, taken
		// without the hold the number would follow the wobble
		expect(new Set(shown.slice(28, 70)).size).toBe(3);
	});
	test("H2 hold: exactly 5 bpm off is held, 6 is not", () => {
		const p = series().map((x, i) => ({ ...x, tracker: i < 12 || i >= 70 ? null : i < 30 ? 70 : i < 40 ? 75 : 81 }));
		const shown = run(p, true).map(num);
		expect(shown[35]).toBe(70);
		expect(shown[45]).toBe(81);
	});
	test("H3 hold: a face loss resets the held number", () => {
		const p = series().map((x, i) => ({ ...x, tracker: i < 12 || i >= 70 ? null : i < 47 ? 70 : 74, face: !(i >= 44 && i < 47) }));
		const shown = run(p, true).map(num);
		expect(shown[43]).toBe(70);
		expect(shown[50]).toBe(74); // the 4 bpm move would be held, but the loss reset the held 70: the first value after it is taken
	});
	test("H4 hold: not handed the tracker (other kinds) is unchanged, and after the first proven reading the display's own number shows", () => {
		const p = series().map((x, i) => ({ ...x, tracker: i < 12 || i >= 70 ? null : i < 45 ? 70 : 74 }));
		const off = run(p, false).map(num);
		expect(off.slice(12, 70).some((x, i, a) => x !== a[0])).toBe(true); // the display's own number moves; the tracker is not followed
		const on = run(p, true).map(num);
		for (let i = 70; i < 90; i++) expect(on[i]).toBe(off[i]);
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
		expect(kept).toBe(13); // 2 before the first forced number was aimed 1 s before 30 s (READING_FORCE_FIRST_ROOM_MS)
	});
});

describe("kind table: trackerFirstNumber on exactly three Chromium kinds, and no display option for it", () => {
	const KINDS = ["windows-chromium", "windows-firefox", "android-chromium", "android-firefox", "iphone-webkit", "ipad-webkit", "mac-chromium", "mac-safari", "mac-firefox", "other"];
	test("the reading half is on for the three kinds, and the display options carry no switch for it", () => {
		expect([...TRACKER_FIRST_NUMBER_KINDS].sort()).toEqual(["android-chromium", "mac-chromium", "windows-chromium"]);
		expect(KINDS.filter((k) => "followTracker" in kindDisplayOptions(k))).toEqual([]);
		expect(trackerFirstNumberByDefault("android", "chrome")).toBe(true);
		expect(trackerFirstNumberByDefault("mac", "chrome")).toBe(true);
		expect(trackerFirstNumberByDefault("iphone", "safari")).toBe(false);
		expect(trackerFirstNumberByDefault("mac", "safari")).toBe(false);
	});
});
