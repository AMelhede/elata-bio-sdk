// S5-SPEC K77 (F23, 2026-11-19): the first taken frame is narrow (GOV_FIRST_WIDTH); full width from frame 2 only when predict()
// puts a full-width frame under GOV_UNIT_MS. Red on ecb8a65: its first frame ran at full width (1300 ms here).
import { AnalysisGovernor, GOV_FAST_MS, GOV_UNIT_MS } from "../governor";
// GOV_FIRST_WIDTH is read by name so the answer runs (red) on a build without it; 160 per S5-SPEC F23.
const GOV_FIRST_WIDTH: number = (require("../governor") as { GOV_FIRST_WIDTH?: number }).GOV_FIRST_WIDTH ?? 160;
declare const require: (id: string) => any;

const FULL = 1387;
/** Feed `n` frames; work by the planned width (linear in pixels: `perPx` ms a column, at least `minMs`). */
function feed(n: number, workOf: (width: number) => number) {
	let t = 0;
	const g = new AnalysisGovernor({ worker: false, now: () => t, firstWidth: GOV_FIRST_WIDTH });
	const rows: { width: number; w: number; rung: string }[] = [];
	for (let i = 0; i < n; i++) {
		if (!g.take(t)) {
			t += 33;
			i--;
			continue;
		}
		const p = g.plan();
		const width = Math.min(FULL, p.width ?? FULL);
		const w = workOf(width);
		const t0 = t;
		t += w;
		g.done(t0, t, { width, fullWidth: FULL } as never);
		rows.push({ width, w, rung: g.check().rung });
		t += 33;
	}
	return { g, rows };
}

describe("S5 F23 narrow first frame", () => {
	it("K77 slow thread: width 160 costs 150 ms, full width 1300 ms: no frame over GOV_UNIT_MS is taken; rung Z from frame 2", () => {
		const { rows } = feed(8, (w) => (w <= 160 ? 150 : 1300));
		// eslint-disable-next-line no-console
		console.log(`K77 slow: ${rows.map((r) => `${r.width}:${r.w}:${r.rung}`).join(" ")}`);
		expect(rows.every((r) => r.w <= GOV_UNIT_MS)).toBe(true);
		expect(rows.slice(0, 1).map((r) => r.rung)).toEqual(["Z"]);
		expect(rows.every((r) => r.rung === "Z")).toBe(true);
	});

	it("K77 fast thread: 6 ms at width 160, 24 ms full: full width from frame 2; by frame 6 rung full and slow as with full frames only", () => {
		const { g, rows } = feed(6, (w) => (w <= 160 ? 6 : 24));
		expect(rows[0].width).toBe(160);
		expect(rows.slice(1).every((r) => r.width === FULL)).toBe(true);
		const c = g.check();
		expect(c.rung).toBe("full");
		expect(c.wz5Ms).toBe(24);
		expect(c.slowThread).toBe(24 > GOV_FAST_MS);
	});
});
