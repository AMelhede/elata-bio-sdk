import { PULSE_DISPLAY_BAND_BPM, PulseDisplay } from "../pulseDisplay";

// L2 (evsave specs/SPEC-L2-DISPLAY.md): one smoother and one band in place of the median, refresh clock and follow.
// Known answers copied from evsave tools/displayovl.test.mjs, the replay overlay the received files were scored with.

const L2 = { smoothS: 3, bandBpm: 2 };
const live = (ts: number[], bpms: (number | null)[], o: ConstructorParameters<typeof PulseDisplay>[0]) => {
	const d = new PulseDisplay(o);
	return ts.map((t, i) => {
		d.push(t, bpms[i]);
		const v = d.view(t);
		return v.kind === "live" ? v.bpm : null;
	});
};
const ts = Array.from({ length: 90 }, (_, i) => i * 1000);
const today = { recentMs: 30_000, showEveryMs: 5000, follow: 0.6 };

describe("PulseDisplay smoothS and bandBpm", () => {
	it("is off by default: the constructor's behaviour is unchanged", () => {
		const b = ts.map((_, i) => 62 + (i % 7));
		expect(live(ts, b, {})).toEqual(live(ts, b, { bandBpm: 5 }));
		expect(PULSE_DISPLAY_BAND_BPM).toBe(2);
	});

	it("holds a steady heart read as 70 +- 1 still", () => {
		const wob = ts.map((_, i) => 70 + [0, 1, -1, 0.5, -0.5][i % 5]);
		const s = live(ts, wob, L2);
		expect(s.every((v) => v === s[0])).toBe(true);
	});

	it("follows a climb of 0.5 bpm a second within 3 bpm, where today's display falls 4 or more behind", () => {
		const ramp = ts.map((_, i) => 62 + 0.5 * Math.max(0, Math.min(40, i - 20)));
		const worst = (x: (number | null)[]) => Math.max(...ts.map((_, i) => (i >= 25 && i <= 60 ? ramp[i] - (x[i] ?? 0) : 0)));
		expect(worst(live(ts, ramp, L2))).toBeLessThanOrEqual(3);
		expect(worst(live(ts, ramp, today))).toBeGreaterThanOrEqual(4);
	});

	it("is within 5 bpm of a 14 bpm step inside 3 s", () => {
		const stp = ts.map((_, i) => (i < 30 ? 62 : 76));
		const s = live(ts, stp, L2);
		expect(s.findIndex((v, i) => i >= 30 && v != null && Math.abs(v - 76) <= 5)).toBeLessThanOrEqual(33);
	});

	it("starts afresh from a number more than 15 s after the one before", () => {
		const d = new PulseDisplay(L2);
		for (const [t, b] of [[0, 60], [1000, 60], [2000, 60], [22000, 90]] as const) d.push(t, b);
		expect(d.view(22000)).toEqual({ kind: "live", bpm: 90 });
	});

	it("keeps the same seconds live as today's display (it adds or removes no number)", () => {
		const wob = ts.map((_, i) => (i % 17 < 9 ? 70 + [0, 1, -1, 0.5, -0.5][i % 5] : null));
		expect(live(ts, wob, L2).map((v) => v != null)).toEqual(live(ts, wob, today).map((v) => v != null));
	});

	it("weighs numbers by wall time: 17 reads of a burst do not outvote a newer number (L12b-3)", () => {
		const burst: [number, number][] = [];
		for (let i = 0; i < 17; i++) burst.push([18000 + i * 116, 60.3]);
		burst.push([24000, 68.8], [24116, 68.8]);
		const run = (o: ConstructorParameters<typeof PulseDisplay>[0]) => {
			const d = new PulseDisplay(o);
			for (const [t, b] of burst) d.push(t, b);
			return (d.view(24200) as { bpm: number }).bpm;
		};
		expect(run(today)).toBeLessThanOrEqual(61);
		expect(run(L2)).toBeGreaterThanOrEqual(66);
	});

	it("is the same smoother on any read rate: 30 reads a second end each second where 1 read does, within 1 bpm", () => {
		const ev = Array.from({ length: 60 }, (_, k) => [k * 1000, 62 + 0.5 * Math.max(0, Math.min(30, k - 10))] as const);
		const per = (hz: number) => {
			const d = new PulseDisplay(L2);
			const out: number[] = [];
			for (const [t0, b] of ev) for (let i = 0; i < hz; i++) {
				const t = t0 + (i * 1000) / hz;
				d.push(t, b);
				if (i === hz - 1) out.push((d.view(t) as { bpm: number }).bpm);
			}
			return out;
		};
		const a = per(1), b = per(30);
		expect(Math.max(...a.map((v, i) => Math.abs(v - b[i])))).toBeLessThanOrEqual(1);
	});

	it("rejects a negative or non-finite smoothS or bandBpm", () => {
		expect(() => new PulseDisplay({ smoothS: -1 })).toThrow(RangeError);
		expect(() => new PulseDisplay({ smoothS: 3, bandBpm: Number.NaN })).toThrow(RangeError);
	});

	it("reset forgets the smoothed value", () => {
		const d = new PulseDisplay(L2);
		d.push(0, 60);
		d.push(1000, 60);
		d.reset();
		d.push(2000, 90);
		expect(d.view(2000)).toEqual({ kind: "live", bpm: 90 });
	});
});
