import { BLINK_RISE, BlinkDetector, PulseCheck, resolvePulseCheckRules, shownPulseBpm } from "../pulseCheck";

// Rule blinkGate: no rate until the eyes have blinked since the face appeared; a photo does not blink.

let seed = 5;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
/** Blink scores at 30 a second for `s` seconds: an open level with jitter, plus blinks starting at the given times. */
function scores(s: number, level: number, jitter: number, blinks: { at: number; ms: number }[] = []): [number, number][] {
	const out: [number, number][] = [];
	for (let i = 0; i < s * 30; i++) {
		const t = (i * 1000) / 30;
		const b = blinks.find((x) => t >= x.at * 1000 && t < x.at * 1000 + x.ms);
		out.push([t, b ? 0.7 : level + jitter * 2 * rnd()]);
	}
	return out;
}
const seen = (xs: [number, number][]) => { const d = new BlinkDetector(); for (const [t, v] of xs) d.push(t, v); return d.seen; };

describe("BlinkDetector", () => {
	it("sees a real blink over open eyes", () => {
		expect(seen(scores(5, 0.06, 0.03, [{ at: 3, ms: 200 }]))).toBe(true);
	});
	it("never sees a blink on a photo, even one with half-shut eyes shaking in a hand", () => {
		expect(seen(scores(60, 0.06, 0.03))).toBe(false);
		expect(seen(scores(60, 0.4, 0.06))).toBe(false);
	});
	it("takes a slow blink as a blink, but not eyes that stay shut, or a blink before 1 s of open eyes", () => {
		expect(seen(scores(5, 0.06, 0.03, [{ at: 3, ms: 800 }]))).toBe(true);
		expect(seen(scores(8, 0.06, 0.03, [{ at: 3, ms: 1500 }]))).toBe(true);
		expect(seen(scores(8, 0.06, 0.03, [{ at: 3, ms: 5000 }]))).toBe(false);
		expect(seen(scores(5, 0.06, 0.03, [{ at: 0.3, ms: 200 }]))).toBe(false);
	});
	it("sees a slow blink at the few blink scores a second a slow phone or laptop gives", () => {
		const thin = (xs: [number, number][], hz: number) => xs.filter(([t], i) => i === 0 || Math.floor((t * hz) / 1000) !== Math.floor((xs[i - 1][0] * hz) / 1000));
		expect(seen(thin(scores(8, 0.06, 0.03, [{ at: 4, ms: 700 }]), 5.5))).toBe(true);
		expect(seen(thin(scores(60, 0.4, 0.06), 5.5))).toBe(false);
	});
});

describe("BlinkDetector: small blinks added up (SPEC-LIVE-1 T5)", () => {
	/** Open eyes at `level` with a little jitter, 30 scores a second, and rises of `size` lasting 300 ms at the given times. */
	const smallBlinks = (s: number, level: number, size: number, at: number[]): [number, number][] => {
		const out: [number, number][] = [];
		for (let i = 0; i < s * 30; i++) {
			const t = (i * 1000) / 30;
			const up = at.some((x) => t >= x * 1000 && t < x * 1000 + 300);
			out.push([t, level + (up ? size : 0) + 0.004 * 2 * rnd()]);
		}
		return out;
	};
	const firstSeen = (xs: [number, number][]) => { const d = new BlinkDetector(); for (const [t, v] of xs) { d.push(t, v); if (d.seen) return t / 1000; } return null; };
	it("opens on three 0.15 rises in 30 s, as a face seen from below blinks (6c03d8b8: largest rise 0.151)", () => {
		expect(0.15).toBeLessThan(BLINK_RISE);
		const t = firstSeen(smallBlinks(40, 0.43, 0.15, [5, 15, 25]));
		expect(t).not.toBeNull();
		expect(t!).toBeGreaterThan(15);
		expect(t!).toBeLessThan(26);
		// One small rise alone, or small rises further apart than 30 s, are not enough.
		expect(firstSeen(smallBlinks(40, 0.43, 0.15, [5]))).toBeNull();
		expect(firstSeen(smallBlinks(80, 0.43, 0.15, [5, 40, 75]))).toBeNull();
	});
	it("never opens on a photo whose score shakes by 0.11, however long", () => {
		expect(seen(scores(120, 0.4, 0.055))).toBe(false);
		expect(seen(scores(120, 0.06, 0.055))).toBe(false);
		const d = new BlinkDetector();
		for (const [t, v] of scores(120, 0.4, 0.055)) d.push(t, v);
		expect(d.riseSum).toBeLessThan(1);
	});
	it("still opens at once on one blink of today's size", () => {
		const t = firstSeen(smallBlinks(10, 0.1, 0.16, [3]));
		expect(t).not.toBeNull();
		expect(t!).toBeLessThan(3.5);
	});
});

describe("rule blinkGate", () => {
	it("is off by default", () => {
		expect(resolvePulseCheckRules().blinkGate).toBe(false);
	});
	function run(gate: boolean, blinkAt: number | null, tracker = false) {
		const check = new PulseCheck({ rules: { blinkGate: gate, tracker } });
		const shown: (number | null)[] = [];
		const s = scores(60, 0.06, 0.03, blinkAt == null ? [] : [{ at: blinkAt, ms: 200 }]);
		for (const [t, blink] of s) {
			const p = Math.sin((2 * Math.PI * 1.2 * t) / 1000);
			const c = { r: 100 + 0.12 * p, g: 100 + 0.4 * p, b: 100 + 0.24 * p };
			check.push(t, [c, c, c], undefined, undefined, { x: 320, y: 240, faceWidth: 140, blink });
			shown.push(shownPulseBpm(check.getState()));
		}
		return shown;
	}
	it("withholds every rate on a face that never blinks, and after a blink shows what the check shows without it", () => {
		const off = run(false, null);
		expect(off.some((b) => b != null)).toBe(true);
		expect(run(true, null).every((b) => b == null)).toBe(true);
		const late = run(true, 40);
		const i = 41 * 30;
		expect(late.slice(0, 40 * 30).every((b) => b == null)).toBe(true);
		expect(late.slice(i)).toEqual(run(false, 40).slice(i));
	});
	it("holds with the tracker deciding too: nothing on a face that never blinks, and the tracker's own number from the blink on", () => {
		const off = run(false, null, true);
		expect(off.some((b) => b != null)).toBe(true);
		expect(run(true, null, true).every((b) => b == null)).toBe(true);
		const late = run(true, 40, true);
		const i = 41 * 30;
		expect(late.slice(0, 40 * 30).every((b) => b == null)).toBe(true);
		expect(late.slice(i)).toEqual(run(false, 40, true).slice(i));
	});
});
