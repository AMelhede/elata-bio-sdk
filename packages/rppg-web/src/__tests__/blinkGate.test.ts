import { BLINK_MAX_MS, BLINK_RISE, BLINK_BASE_MS, BlinkDetector, PulseCheck, resolvePulseCheckRules, shownPulseBpm } from "../pulseCheck";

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
/** With rule smallBlinks (an owner-run test, off unless true): no cap on a blink's closure, and small blinks added up. */
const seen = (xs: [number, number][], small = true) => { const d = new BlinkDetector(small); for (const [t, v] of xs) d.push(t, v); return d.seen; };

describe("BlinkDetector with smallBlinks (SPEC-LIVE-1 T3)", () => {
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
	const firstSeen = (xs: [number, number][]) => { const d = new BlinkDetector(true); for (const [t, v] of xs) { d.push(t, v); if (d.seen) return t / 1000; } return null; };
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
		const d = new BlinkDetector(true);
		for (const [t, v] of scores(120, 0.4, 0.055)) d.push(t, v);
		expect(d.riseSum).toBeLessThan(1);
	});
	it("still opens at once on one blink of today's size", () => {
		const t = firstSeen(smallBlinks(10, 0.1, 0.16, [3]));
		expect(t).not.toBeNull();
		expect(t!).toBeLessThan(3.5);
	});
});

/** The blink detector of 0.15.0-test.66, copied byte for byte in behaviour: the reference the default must equal. */
class Test66Blink {
	private scores: [number, number][] = [];
	private start: { t: number; base: number } | null = null;
	seen = false;
	push(t: number, score: number): void {
		const prev = this.scores.filter(([u]) => u >= t - BLINK_BASE_MS && u < t).map(([, v]) => v);
		this.scores.push([t, score]);
		while (this.scores.length && this.scores[0][0] < t - BLINK_BASE_MS) this.scores.shift();
		const covered = prev.length >= 2 && t - this.scores[0][0] >= BLINK_BASE_MS / 2;
		if (this.start == null) {
			if (!covered) return;
			const sorted = [...prev].sort((a, b) => a - b);
			const n = sorted.length;
			const base = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
			if (score >= base + 0.1574) this.start = { t, base };
		} else if (score < this.start.base + 0.1574) {
			if (t - this.start.t <= 500) this.seen = true;
			this.start = null;
		}
	}
}

describe("BlinkDetector by default: the blink rule of test.66, unchanged (smallBlinks off)", () => {
	const openAt = (d: { push(t: number, v: number): void; seen: boolean }, xs: [number, number][]) => { for (const [t, v] of xs) { d.push(t, v); if (d.seen) return t; } return null; };
	const thin = (xs: [number, number][], hz: number) => xs.filter(([t], i) => i === 0 || Math.floor((t * hz) / 1000) !== Math.floor((xs[i - 1][0] * hz) / 1000));
	it("keeps test.66's constants and its rule off unless asked", () => {
		expect(BLINK_MAX_MS).toBe(500);
		expect(BLINK_RISE).toBe(0.1574);
		expect(resolvePulseCheckRules().smallBlinks).toBe(false);
		expect(resolvePulseCheckRules({ smallBlinks: true }).smallBlinks).toBe(true);
		expect(new BlinkDetector().smallBlinks).toBe(false);
	});
	it("refuses a slow blink over 500 ms, eyes that stay shut and small blinks, as test.66 did", () => {
		expect(seen(scores(5, 0.06, 0.03, [{ at: 3, ms: 800 }]), false)).toBe(false);
		expect(seen(scores(5, 0.06, 0.03, [{ at: 3, ms: BLINK_MAX_MS + 300 }]), false)).toBe(false);
		expect(seen(scores(8, 0.06, 0.03, [{ at: 3, ms: 1500 }]), false)).toBe(false);
		expect(seen(scores(5, 0.06, 0.03, [{ at: 3, ms: 200 }]), false)).toBe(true);
		expect(seen(scores(5, 0.06, 0.03, [{ at: 0.3, ms: 200 }]), false)).toBe(false);
		expect(seen(thin(scores(8, 0.06, 0.03, [{ at: 4, ms: 700 }]), 5.5), false)).toBe(false);
	});
	it("opens at exactly test.66's moment on every trace: blinks of 100 to 1500 ms, photos, small rises, 30 to 3.3 scores a second", () => {
		let n = 0, opened = 0;
		for (const level of [0.06, 0.2, 0.43]) for (const jitter of [0.01, 0.03, 0.06]) for (const ms of [100, 200, 400, 480, 520, 700, 1500])
			for (const hz of [30, 15, 10, 5.5, 3.3]) for (const blinkAt of [[] as number[], [0.5], [3], [3, 9]]) {
				const xs = thin(scores(12, level, jitter, blinkAt.map((at) => ({ at, ms }))), hz);
				const a = openAt(new BlinkDetector(), xs), b = openAt(new Test66Blink(), xs);
				expect(a).toBe(b); n++; if (b != null) opened++;
			}
		// Small rises just under the bar (the face seen from below) stay shut by default, as in test.66.
		const small: [number, number][] = []; for (let i = 0; i < 60 * 30; i++) { const t = (i * 1000) / 30; small.push([t, 0.43 + ([5, 15, 25, 35].some((x) => t >= x * 1000 && t < x * 1000 + 300) ? 0.15 : 0) + 0.004 * 2 * rnd()]); }
		expect(openAt(new BlinkDetector(), small)).toBe(openAt(new Test66Blink(), small));
		expect(openAt(new BlinkDetector(), small)).toBeNull();
		expect(openAt(new BlinkDetector(true), small)).not.toBeNull();
		expect(n).toBe(3 * 3 * 7 * 5 * 4);
		expect(opened).toBeGreaterThan(50);
	});
	it("a PulseCheck builds its detector from the rule: off by default, on with smallBlinks", () => {
		expect((new PulseCheck({ rules: { blinkGate: true } }) as unknown as { blinks: BlinkDetector }).blinks.smallBlinks).toBe(false);
		expect((new PulseCheck({ rules: { blinkGate: true, smallBlinks: true } }) as unknown as { blinks: BlinkDetector }).blinks.smallBlinks).toBe(true);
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
