import {
	butterBandpass1,
	estimateOwnPulse,
	filtfilt2,
	pulseDetrend,
	type RawRoiSample,
	smoothnessPriorDetrend,
	type ToolboxFilter,
	toolboxPostFilter,
} from "../pulseCheckCore";
import { PULSE_CHECK_RULE_NAMES, resolvePulseCheckRules } from "../pulseCheck";
import { kindPulseCheckRules, TOOLBOX_FILTER_BY_KIND, toolboxFilterByDefault } from "../kindDefaults";

// Switch toolboxFilter (PATCH, expires 2026-12-10): rPPG-Toolbox's POS post-filter on the engine's pulse. Known answers
// from scipy 1.17.1 on rPPG-Toolbox's own code (utils.detrend lambda 100, butter(1, [0.75, 3] / 10, 'bandpass'), filtfilt)
// for x = sin(2 pi 1.2 t) + 0.05 t^2 + 0.3 sin(2 pi 0.1 t) + 0.2 cos(2 pi 2.5 t) at 20 Hz, 320 samples.
const FS = 20;
const N = 320;
const x = Array.from({ length: N }, (_, k) => {
	const t = k / FS;
	return Math.sin(2 * Math.PI * 1.2 * t) + 0.05 * t * t + 0.3 * Math.sin(2 * Math.PI * 0.1 * t) + 0.2 * Math.cos(2 * Math.PI * 2.5 * t);
});
const IDX = [0, 1, 5, 50, 160, 319];
const DETRENDED = [-0.1493353686, 0.1817080377, 0.5700191253, 0.0125251639, -0.387631454, 1.0639058267];
const FILTERED = [0.0093171693, 0.2528385853, 0.7013147504, -0.0002982368, -0.3944975902, 0.0002115704];

describe("toolbox post-filter: the same numbers as rPPG-Toolbox's scipy code", () => {
	it("butter(1, [0.75, 3] Hz) at 20 Hz", () => {
		const { b, a } = butterBandpass1(FS);
		expect(b[0]).toBeCloseTo(0.26949684278634095, 12);
		expect(b[1]).toBe(0);
		expect(b[2]).toBeCloseTo(-0.26949684278634095, 12);
		expect(a[1]).toBeCloseTo(-1.2948130166156442, 12);
		expect(a[2]).toBeCloseTo(0.46100631442731826, 12);
	});
	it("smoothness-prior detrend, lambda 100", () => {
		const d = smoothnessPriorDetrend(x);
		IDX.forEach((i, j) => expect(d[i]).toBeCloseTo(DETRENDED[j], 7));
	});
	it("detrend then filtfilt", () => {
		const y = toolboxPostFilter(x);
		IDX.forEach((i, j) => expect(y[i]).toBeCloseTo(FILTERED[j], 7));
		const { b, a } = butterBandpass1(FS);
		expect(filtfilt2(b, a, smoothnessPriorDetrend(x))).toEqual(y);
	});
	it("off is our detrend unchanged; add is theirs after ours", () => {
		expect(pulseDetrend(x, "off")).toEqual(pulseDetrend(x));
		expect(pulseDetrend(x, "replace")).toEqual(toolboxPostFilter(x));
		expect(pulseDetrend(x, "add")).toEqual(toolboxPostFilter(pulseDetrend(x, "off")));
	});
});

describe("switch toolboxFilter", () => {
	it("is off unless set, is not a boolean rule, and no kind turns it on", () => {
		expect(resolvePulseCheckRules().toolboxFilter).toBe("off");
		expect(resolvePulseCheckRules({ toolboxFilter: "replace" }).toolboxFilter).toBe("replace");
		expect(resolvePulseCheckRules({ toolboxFilter: "add" }).toolboxFilter).toBe("add");
		expect(resolvePulseCheckRules({ toolboxFilter: "bogus" as ToolboxFilter }).toolboxFilter).toBe("off");
		expect(PULSE_CHECK_RULE_NAMES as readonly string[]).not.toContain("toolboxFilter");
		expect(Object.keys(TOOLBOX_FILTER_BY_KIND)).toEqual([]);
		for (const [c, b] of [["windows", "chrome"], ["android", "chrome"], ["iphone", "safari"], ["mac", "safari"], ["mac", "chrome"]] as const) {
			expect(toolboxFilterByDefault(c, b)).toBe("off");
			expect("toolboxFilter" in kindPulseCheckRules({ deviceClass: c, browser: b })).toBe(false);
		}
	});
});

// Three regions at 30 fps, one pulse at `bpm` in the colour direction POS keeps, light camera noise, 20 s.
function capture(bpm: number) {
	let s = 11;
	const noise = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.2;
	const rows: RawRoiSample[] = [];
	for (let t = 0; t <= 20000; t += 1000 / 30) {
		const p = 0.006 * Math.sin((2 * Math.PI * bpm * t) / 60000);
		const region = () => [150 * (1 - 0.3 * p) + noise(), 110 * (1 - p) + noise(), 90 * (1 - 0.6 * p) + noise()];
		rows.push([t, ...region(), ...region(), ...region(), 180, 175, 170] as unknown as RawRoiSample);
	}
	return rows;
}
const read = (rows: RawRoiSample[], mode: ToolboxFilter, coherent: boolean) =>
	estimateOwnPulse(rows, 16, rows[rows.length - 1][0], undefined, undefined, coherent, true, true, false, null, false, false, false, mode);

describe("the engine's window with the switch", () => {
	it.each([false, true])("72 bpm reads 72 on every arm (coherent %s)", (coherent) => {
		for (const mode of ["off", "replace", "add"] as const) {
			const e = read(capture(72), mode, coherent);
			expect(e).not.toBeNull();
			expect(Math.abs((e?.bpmFine ?? e?.bpm ?? 0) - 72)).toBeLessThan(3);
		}
	});
	it("50 bpm: our arm reads it; what each toolbox arm reads is reported (the slow-rate cost)", () => {
		const out: Record<string, { bpm: number | null; snrDb: number | null }> = {};
		for (const mode of ["off", "replace", "add"] as const) {
			const e = read(capture(50), mode, true);
			out[mode] = { bpm: e?.bpmFine ?? e?.bpm ?? null, snrDb: e?.snrDb ?? null };
		}
		// biome-ignore lint/suspicious/noConsole: the report this test exists for
		console.log(`toolboxFilter 50 bpm synthetic: ${JSON.stringify(out)}`);
		expect(Math.abs((out.off.bpm ?? 0) - 50)).toBeLessThan(3);
	});
});
