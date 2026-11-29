import { kindPulseCheckRules, trackerFirstNumberByDefault } from "../kindDefaults";
import { PULSE_CHECK_RULE_NAMES, PulseCheck, resolvePulseCheckRules } from "../pulseCheck";
import { PulseTracker } from "../pulseTracker";
import { bandToRows, UnprovenTracker } from "../unprovenTracker";

// Rule trackerFirstNumber (named debt, expires with 1.1.0): until the first proven reading, an unproven reading takes the
// pulse tracker's rate over the face's spectra so far. Known answers for the parts; the replay against received sessions
// is run outside this package (trackerFirstNumber.test.ts holds the display-level known answers).
const ROWS = Array.from({ length: 139 }, (_, j) => 42 + j);
const line = (b0: number, a = 30, w = 1.5) => ROWS.map((b) => [b, 1 + a * Math.exp(-0.5 * ((b - b0) / w) ** 2)] as [number, number]);

function feed(check: PulseCheck, bpm: number, fromS: number, seconds: number, amp = 0.01) {
	let s = 7;
	const noise = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.4;
	for (let t = fromS * 1000; t <= (fromS + seconds) * 1000; t += 1000 / 30) {
		const p = amp * Math.sin((2 * Math.PI * bpm * t) / 60000);
		const region = () => ({ r: 150 * (1 - 0.3 * p) + noise(), g: 120 * (1 - p) + noise(), b: 100 * (1 - 0.6 * p) + noise() });
		check.push(t, [region(), region(), region()]);
	}
}

describe("rule trackerFirstNumber: the tracker part", () => {
	it("is off unless true, left out of the resolved rules while off, and not a recorded rule", () => {
		expect("trackerFirstNumber" in resolvePulseCheckRules()).toBe(false);
		expect("trackerFirstNumber" in resolvePulseCheckRules({ trackerFirstNumber: false })).toBe(false);
		expect(resolvePulseCheckRules({ trackerFirstNumber: true }).trackerFirstNumber).toBe(true);
		expect(PULSE_CHECK_RULE_NAMES as readonly string[]).not.toContain("trackerFirstNumber");
	});
	it("is on by kind for Windows Chromium, Android Chromium and Mac Chromium only", () => {
		for (const [c, b] of [["windows", "chrome"], ["android", "chrome"], ["mac", "chrome"]] as const) {
			expect(trackerFirstNumberByDefault(c, b)).toBe(true);
			expect(kindPulseCheckRules({ deviceClass: c, browser: b }).trackerFirstNumber).toBe(true);
		}
		for (const [c, b] of [["windows", "firefox"], ["iphone", "safari"], ["mac", "safari"], ["ipad", "safari"], ["other", "chrome"], ["windows", "unknown"]] as const)
			expect([c, b, trackerFirstNumberByDefault(c, b), "trackerFirstNumber" in kindPulseCheckRules({ deviceClass: c, browser: b })]).toEqual([c, b, false, false]);
	});
	it("resamples a band to 1 bpm rows 42 to 180", () => {
		const r = bandToRows(Array.from({ length: 300 }, (_, i) => [40 + i * 0.5, 40 + i * 0.5] as [number, number]))!;
		expect([r.length, r[0], r[38], r[138]]).toEqual([139, 42, 80, 180]);
		expect(bandToRows([[60, 1]])).toBeNull();
	});
	it("reads a clear line in every window (72), and only windows after the last face loss", () => {
		const u = new UnprovenTracker();
		u.frame(0);
		let r: number | null = null;
		for (let i = 0; i < 20; i++) r = u.evaluate(16000 + i * 1000, 16000, line(72));
		expect(r).toBe(72);
		u.faceLost(36000);
		// Every window up to 51 s starts before the loss: none is read, so there is no number.
		for (let i = 0; i < 15; i++) expect(u.evaluate(37000 + i * 1000, 16000, line(110))).toBeNull();
		expect(u.evaluate(52000, 16000, line(110))).toBe(110);
	});
	it("has no number when the newest spectrum is over 10 s old, and reads at most 60 s back", () => {
		const u = new UnprovenTracker();
		u.frame(0);
		for (let i = 0; i < 5; i++) u.evaluate(16000 + i * 1000, 16000, line(72));
		expect(u.evaluate(31000, 16000, null)).toBeNull();
		const v = new UnprovenTracker();
		v.frame(0);
		for (let i = 0; i < 30; i++) v.evaluate(16000 + i * 1000, 16000, line(60, 30));
		let r: number | null = null;
		// 61 s later every 60 window is out of reach: the tracker reads the 100 windows alone.
		for (let i = 0; i < 61; i++) r = v.evaluate(46000 + i * 1000, 16000, line(100, 3));
		expect(r).toBe(100);
	});
	it("a continued run equals a fresh tracker over the same windows, with evaluations skipped and the start moving", () => {
		let q = 11;
		const rnd = () => ((q = (q * 16807) % 2147483647) / 2147483647);
		const bands: Array<[number, Array<[number, number]>]> = [];
		const u = new UnprovenTracker();
		u.frame(0);
		let checked = 0;
		for (let i = 0; i < 90; i++) {
			const t = 16000 + i * 1000;
			const b = line(60 + Math.round(40 * rnd()), 5 + 20 * rnd()).map(([x, p]) => [x, p + rnd()] as [number, number]);
			bands.push([t, b]);
			u.add(t, b, 16000);
			if (rnd() < 0.4) continue;
			const tr = new PulseTracker();
			let o: { bpm: number } | null = null;
			for (const [te, B] of bands) if (te - 16000 >= t - 60000 - 1e-6) o = tr.step(te, bandToRows(B)!.map((p, j) => [42 + j, p] as [number, number]));
			expect(u.rate(t, 16000)).toBe(o ? Math.round(o.bpm) : null);
			checked++;
		}
		expect(checked).toBeGreaterThan(40);
	});
	it("off, the check's readings are the same as with no rules named; on, an unproven reading carries the tracker's rate", () => {
		const a = new PulseCheck(), b = new PulseCheck({ rules: { trackerFirstNumber: false } }), c = new PulseCheck({ rules: { trackerFirstNumber: true } });
		const ra: string[] = [], rb: string[] = [];
		let unproven = 0, carried = 0;
		// A weak pulse (amplitude 0.0005) that the check does not prove in 40 s, so the readings stay unproven past the first
		// full 16 s window (ported to 1.0.0, 2026-11-27: at 0.002 the check proves at 16 s, before any full window's band).
		for (let s = 0; s < 40; s++) {
			feed(a, 75, s, 0.999, 0.0005);
			feed(b, 75, s, 0.999, 0.0005);
			feed(c, 75, s, 0.999, 0.0005);
			ra.push(JSON.stringify(a.readingWith(null)));
			rb.push(JSON.stringify(b.readingWith(null)));
			const rc = c.readingWith(null);
			const p2 = c.getState().unprovenTrackerBpm;
			expect("unprovenTrackerBpm" in a.getState()).toBe(false);
			if (rc && rc.tier < 4 && p2 != null) {
				unproven++;
				if (rc.bpm === p2) carried++;
			}
		}
		expect(rb).toEqual(ra);
		expect(unproven).toBeGreaterThan(0);
		expect(carried).toBe(unproven);
	});
});
