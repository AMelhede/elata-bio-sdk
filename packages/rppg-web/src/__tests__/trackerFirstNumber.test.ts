// Rule trackerFirstNumber (PATCH, named debt, expires with 1.1.0): until a session's first proven reading, the number a
// display forces is the pulse tracker's rate at that moment, never re-picked on a clock. Known answers:
//   U1 a clean 72 bpm stream (proven early) hands out the same readings and the same views with the rule on as off;
//   U2 a stream the check never proves shows the tracker's rate at the first forced point, and the number changes only at
//      the off arm's forced points (never between them);
//   U3 the two reading deadlines hold on every kind with the rule on and off, the face time of every number is the same in
//      both arms, and over 200 seeded random series every view's kind, tier, level, state, forced flag, time and age equal
//      the off arm's (only the number may differ); a re-pick that commits a number between forced points fails the
//      comparison (the comparison is not blind to it).
// U4 (received replay, switch off byte-equal) and U5 (the stored lab and received streams to the digit) run outside the
// package, on recordings (lane/lean/next/t60lib).
import { FACE_GONE_RESET_MS } from "../demoRunner";
import { DISPLAY_BY_KIND, type DeviceClass, deviceKindName, kindDefaults } from "../kindDefaults";
import { type PulseCheckRules, PulseCheck } from "../pulseCheck";
import { PulseDisplay, type PulseDisplayView } from "../pulseDisplay";

const DEVICES: Record<string, { deviceClass: DeviceClass; browser: string }> = {
	"windows-chromium": { deviceClass: "windows", browser: "chrome" },
	"windows-firefox": { deviceClass: "windows", browser: "firefox" },
	"android-chromium": { deviceClass: "android", browser: "chrome" },
	"android-firefox": { deviceClass: "android", browser: "firefox" },
	"iphone-webkit": { deviceClass: "iphone", browser: "safari" },
	"ipad-webkit": { deviceClass: "ipad", browser: "safari" },
	"mac-chromium": { deviceClass: "mac", browser: "chrome" },
	"mac-safari": { deviceClass: "mac", browser: "safari" },
	"mac-firefox": { deviceClass: "mac", browser: "firefox" },
	other: { deviceClass: "other", browser: "unknown" },
};
const KINDS = Object.keys(DISPLAY_BY_KIND);
const kd = (kind: string) => kindDefaults({ ...DEVICES[kind], kind: deviceKindName(DEVICES[kind].deviceClass, DEVICES[kind].browser) });
// The reading half of the rule alone: the display half (followTracker, followTracker.test.ts) is taken out here, so U1 to U3
// keep checking the reading on every kind as built for T60 (the display half changes the number at every view by design).
const display = (kind: string) => {
	const d = kd(kind);
	const { followTracker: _follow, ...opts } = d.display;
	return new PulseDisplay({ ...opts, levelCuts: d.levelCuts });
};
const hasNumber = (v: PulseDisplayView): v is Extract<PulseDisplayView, { bpm: number }> => v.kind !== "measuring" && Number.isFinite((v as { bpm?: number }).bpm);

/** Everything a view carries except its number. */
function shape(v: PulseDisplayView): string {
	const o = { ...(v as Record<string, unknown>) };
	delete o.bpm;
	if (o.held && typeof o.held === "object") {
		const h = { ...(o.held as Record<string, unknown>) };
		delete h.bpm;
		o.held = h;
	}
	return JSON.stringify(o, Object.keys(o).sort());
}

type Step = { t: number; face: boolean; rd: { bpm: number; tier: number; source?: string | null } | null; view: PulseDisplayView; faceMs: number };

/** A page's loop (as readingDeadlines.test.ts): frames at 30 fps into the check, a read every 400 ms into the display. */
function runCheck(kind: string, rules: PulseCheckRules, o: { durS: number; bpm: number; amp: number; noise: number; lost?: [number, number][] }): Step[] {
	let wall = 1_700_000_000_000;
	const check = new PulseCheck({ rules, now: () => wall });
	const disp = display(kind);
	let seed = 12345;
	const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
	let phase = 0;
	let lostSince: number | null = null;
	let nextRead = 0;
	let prevRead: number | null = null;
	let faceMs = 0;
	const out: Step[] = [];
	for (let i = 0; i < o.durS * 30; i++) {
		const t = (i * 1000) / 30;
		wall = 1_700_000_000_000 + t;
		phase += (2 * Math.PI * o.bpm) / 60 / 30;
		const s = t / 1000;
		if (!(o.lost ?? []).some(([a, b]) => s >= a && s < b)) {
			lostSince = null;
			const p = Math.sin(phase) * o.amp;
			const region = (k: number) => {
				const q = p * (1 - 0.1 * k) + rnd() * o.noise;
				return { r: 0.6 - q * 0.3, g: 0.4 + q, b: 0.35 - q * 0.2 };
			};
			check.push(t, [region(0), region(1), region(2)]);
		} else {
			lostSince ??= t;
			check.faceLost(t);
		}
		if (t < nextRead) continue;
		nextRead += 400;
		const face = lostSince == null || t - lostSince < FACE_GONE_RESET_MS;
		if (face && prevRead != null) faceMs += t - prevRead;
		prevRead = t;
		const rd = face ? check.readingWith(null) : null;
		disp.push(t, rd ? rd.bpm : null, rd ? rd.tier : null, rd ? rd.bpm : null, rd ? (rd.source ?? null) : null);
		out.push({ t, face, rd: rd ? { bpm: rd.bpm, tier: rd.tier, source: rd.source ?? null } : null, view: disp.view(t, face), faceMs });
	}
	return out;
}
const off = (kind: string): PulseCheckRules => {
	const { trackerFirstNumber: _drop, ...r } = kd(kind).rules;
	return r;
};
const on = (kind: string): PulseCheckRules => ({ ...kd(kind).rules, trackerFirstNumber: true });

/** The face time of every new number on screen (a new time it went on screen, or a new value), as the deadline test counts. */
function numberEvents(steps: Step[]): { faceMs: number; atMs: unknown; forced: unknown; tier: unknown }[] {
	const ev: { faceMs: number; atMs: unknown; forced: unknown; tier: unknown }[] = [];
	let lastAt: unknown;
	for (const s of steps) {
		if (!s.face || !hasNumber(s.view)) continue;
		const v = s.view as { atMs?: number; forced?: boolean; tier?: number | null };
		if (v.atMs === lastAt) continue;
		lastAt = v.atMs;
		ev.push({ faceMs: s.faceMs, atMs: v.atMs, forced: v.forced ?? false, tier: v.tier ?? null });
	}
	return ev;
}

describe("rule trackerFirstNumber: U1 a clean 72 bpm stream", () => {
	it("hands out the same readings and views with the rule on as off (Windows Chromium, where it is on by kind)", () => {
		const a = runCheck("windows-chromium", off("windows-chromium"), { durS: 120, bpm: 72, amp: 0.004, noise: 0.004 });
		const b = runCheck("windows-chromium", on("windows-chromium"), { durS: 120, bpm: 72, amp: 0.004, noise: 0.004 });
		expect(JSON.stringify(b)).toBe(JSON.stringify(a));
		// It is proven: a proven reading is on screen before the forced first number would be due.
		const first = a.findIndex((s) => s.rd != null && s.rd.tier >= 4);
		expect(first).toBeGreaterThan(0);
		expect(a[first].faceMs).toBeLessThan(30_000);
		expect(a.some((s) => hasNumber(s.view) && Math.abs((s.view as { bpm: number }).bpm - 72) <= 2)).toBe(true);
	}, 120_000);
});

describe("rule trackerFirstNumber: U2 a stream the check never proves", () => {
	it("forces the tracker's rate at the first forced point and changes the number only at the off arm's forced points", () => {
		const opts = { durS: 150, bpm: 66, amp: 0.0005, noise: 0.012 };
		const a = runCheck("windows-chromium", off("windows-chromium"), opts);
		const b = runCheck("windows-chromium", on("windows-chromium"), opts);
		// Never proven in either arm.
		expect(a.some((s) => s.rd != null && s.rd.tier >= 4)).toBe(false);
		// The readings differ (the rule reaches this stream) only in the number: tier and source equal on every read.
		expect(b.map((s) => (s.rd ? [s.rd.tier, s.rd.source] : null))).toEqual(a.map((s) => (s.rd ? [s.rd.tier, s.rd.source] : null)));
		expect(b.filter((s, i) => s.rd && a[i].rd && s.rd.bpm !== a[i].rd!.bpm).length).toBeGreaterThan(0);
		// Every view equal but for its number; the numbers go on screen at the same moments.
		expect(b.map((s) => shape(s.view))).toEqual(a.map((s) => shape(s.view)));
		const ea = numberEvents(a), eb = numberEvents(b);
		expect(eb).toEqual(ea);
		expect(ea.length).toBeGreaterThanOrEqual(2);
		expect(ea.every((e) => e.forced === true)).toBe(true);
		// The first pick is the reading handed out at that moment, which is the tracker's rate there.
		const k = b.findIndex((s) => hasNumber(s.view));
		const pick = (b[k].view as { bpm: number }).bpm;
		const handed = b.slice(0, k + 1).filter((s) => s.rd).map((s) => s.rd!.bpm);
		expect(handed).toContain(pick);
		// Between the forced points the number never changes.
		let cur: number | null = null;
		let at: unknown = null;
		for (const s of b) {
			if (!hasNumber(s.view)) continue;
			const v = s.view as { bpm: number; atMs?: number };
			if (v.atMs !== at) {
				at = v.atMs;
				cur = v.bpm;
			}
			expect(v.bpm).toBe(cur);
		}
	}, 120_000);
});

/** One run of the deadline harness: first number by 30 s of face time, then one within every 60 s. */
function deadlines(steps: Step[]): { first: number | null; worst: number } {
	const ev = numberEvents(steps);
	const faceEnd = steps.length ? steps[steps.length - 1].faceMs : 0;
	const gaps = ev.slice(1).map((e, i) => e.faceMs - ev[i].faceMs);
	return { first: ev[0]?.faceMs ?? null, worst: Math.max(0, ...gaps, ev.length ? faceEnd - ev[ev.length - 1].faceMs : faceEnd) };
}

describe.each(KINDS)("rule trackerFirstNumber: U3 deadlines with the rule on and off on %s", (kind) => {
	const SERIES = [
		{ name: "clean 72", durS: 150, bpm: 72, amp: 0.004, noise: 0.004 },
		{ name: "weak, noisy", durS: 150, bpm: 66, amp: 0.0015, noise: 0.012 },
		{ name: "no pulse", durS: 150, bpm: 72, amp: 0, noise: 0.004 },
		{ name: "clean 72 with 5 s face losses", durS: 160, bpm: 72, amp: 0.004, noise: 0.004, lost: [[12, 17], [80, 85]] as [number, number][] },
	];
	it.each(SERIES.map((s) => [s.name, s] as const))("%s: both deadlines in both arms, the same number times", (_n, s) => {
		const a = runCheck(kind, off(kind), s);
		const b = runCheck(kind, on(kind), s);
		for (const r of [deadlines(a), deadlines(b)]) {
			expect(r.first != null && r.first <= 30_000).toBe(true);
			expect(r.worst).toBeLessThanOrEqual(60_000);
		}
		expect(numberEvents(b)).toEqual(numberEvents(a));
		expect(b.map((x) => shape(x.view))).toEqual(a.map((x) => shape(x.view)));
	}, 120_000);
});

// --- the property over seeded random read series, at the display (what the rule hands it: the number of an unproven read
// before the first proven one replaced by another number, or not replaced where the tracker has none).
type Read = { t: number; face: boolean; bpm: number | null; tier: number | null; src: string | null; alt: number | null };
function series(seed: number): Read[] {
	let q = seed * 7919 + 13;
	const r = () => (q = (q * 16807) % 2147483647) / 2147483647;
	const n = 100 + Math.floor(r() * 400);
	const out: Read[] = [];
	let t = 0, bpm = 50 + r() * 70, alt = 50 + r() * 70, lostLeft = 0;
	const provenFrom = r() < 0.5 ? Infinity : 20_000 + r() * 150_000;
	for (let i = 0; i < n; i++) {
		t += 200 + r() * 1300;
		if (lostLeft <= 0 && r() < 0.01) lostLeft = 1 + Math.floor(r() * 20);
		const face = lostLeft <= 0;
		if (lostLeft > 0) lostLeft--;
		bpm = Math.min(170, Math.max(42, bpm + (r() - 0.5) * 12));
		alt = Math.min(170, Math.max(42, alt + (r() - 0.5) * 12));
		const proven = t >= provenFrom && r() < 0.7;
		const tier = !face || r() < 0.05 ? null : proven ? 4 + Math.floor(r() * 2) : Math.floor(r() * 4);
		out.push({ t, face, bpm: tier == null ? null : Math.round(bpm), tier, src: tier == null ? null : r() < 0.5 ? "window" : "engine", alt: r() < 0.15 ? null : Math.round(alt) });
	}
	return out;
}
/** The views of one arm; `swap` replaces an unproven read's number before the first proven read; `repickAt` commits one
 * extra number (tier 4) at that read, as a clock re-pick would. */
function views(kind: string, s: Read[], swap: boolean, repickAt = -1): string[] {
	const d = display(kind);
	let proven = false;
	return s.map((x, i) => {
		let bpm = x.bpm, tier = x.tier;
		if (x.tier != null && x.tier >= 4) proven = true;
		if (swap && !proven && x.tier != null && x.tier < 4 && x.alt != null) bpm = x.alt;
		if (i === repickAt) tier = 4;
		d.push(x.t, bpm, tier, bpm, (x.src as never) ?? null);
		return shape(d.view(x.t, x.face));
	});
}

describe("rule trackerFirstNumber: U3 the property over 200 seeded random series", () => {
	it("every view's times, tier, level, state and forced flag equal the off arm's on every kind; a re-pick fails", () => {
		let compared = 0, differ = 0, caught = 0, repicks = 0;
		for (let k = 0; k < 200; k++) {
			const kind = KINDS[k % KINDS.length];
			const s = series(k + 1);
			const a = views(kind, s, false), b = views(kind, s, true);
			compared += a.length;
			for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) differ++;
			// Negative control: a re-pick inside the zone (a forced number on screen, nothing proven yet) between forced points.
			const zone = a.map((v, i) => i).filter((i) => {
				const v = JSON.parse(a[i]);
				return v.forced === true && s[i].bpm != null && s[i].face && !s.slice(0, i + 1).some((x) => x.tier != null && x.tier >= 4);
			});
			if (zone.length > 4) {
				repicks++;
				const c = views(kind, s, true, zone[Math.floor(zone.length / 2)]);
				if (c.some((v, i) => v !== b[i])) caught++;
			}
		}
		expect(compared).toBeGreaterThan(40_000);
		expect(differ).toBe(0);
		expect(repicks).toBeGreaterThan(20);
		expect(caught).toBe(repicks);
	}, 120_000);
});
