import { PulseCheck, resolvePulseCheckRules, shownPulseBpm } from "../pulseCheck";

// Rule lightTaint (off unless true; a per-kind table entry): a window whose rate the wall beside the face carries is the
// light's, not evidence of a pulse, so it never counts toward a streak. The face carries a rhythm at 72 bpm throughout;
// the wall carries the same rhythm until `lampOffS`, then holds still.
function firstShownAfter(lightTaint: boolean, lampOffS: number, seconds = 70): number | null {
	const check = new PulseCheck({ rules: { lightTaint } });
	let s = 7;
	const noise = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.2;
	for (let i = 0; i < seconds * 30; i++) {
		const t = (i * 1000) / 30;
		const p = 0.01 * Math.sin((2 * Math.PI * 72 * t) / 60000);
		const region = () => ({ r: 150 * (1 - 0.3 * p) + noise(), g: 120 * (1 - p) + noise(), b: 100 * (1 - 0.6 * p) + noise() });
		const lit = t < lampOffS * 1000 ? 1 + 2 * p : 1;
		const wall = { r: 0.3 * lit + noise() * 1e-3, g: 0.3 * lit + noise() * 1e-3, b: 0.3 * lit + noise() * 1e-3 };
		check.push(t, [region(), region(), region()], wall, undefined, undefined);
		if (t >= lampOffS * 1000 && shownPulseBpm(check.getState()) != null) return t / 1000;
	}
	return null;
}

/** The check's state at the end of a run with the lamp on throughout. */
function lampState(lightTaint: boolean) {
	const check = new PulseCheck({ rules: { lightTaint } });
	let s = 7;
	const noise = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.2;
	let maxStreak = 0;
	for (let i = 0; i < 40 * 30; i++) {
		const t = (i * 1000) / 30;
		const p = 0.01 * Math.sin((2 * Math.PI * 72 * t) / 60000);
		const region = () => ({ r: 150 * (1 - 0.3 * p) + noise(), g: 120 * (1 - p) + noise(), b: 100 * (1 - 0.6 * p) + noise() });
		const wall = { r: 0.3 * (1 + 0.5 * p) + 0.01 * noise(), g: 0.3 * (1 + 0.5 * p) + 0.01 * noise(), b: 0.3 * (1 + 0.5 * p) + 0.01 * noise() };
		check.push(t, [region(), region(), region()], wall, undefined, undefined);
		maxStreak = Math.max(maxStreak, check.getState().streak);
	}
	return { maxStreak, state: check.getState() };
}

describe("rule lightTaint", () => {
	it("is off unless set to true", () => {
		expect(resolvePulseCheckRules().lightTaint).toBe(false);
		expect(resolvePulseCheckRules({ lightTaint: true }).lightTaint).toBe(true);
	});
	it("off: windows the wall carries build a streak (only the wall check holds the number back)", () => {
		const off = lampState(false);
		expect(off.maxStreak).toBeGreaterThan(4);
		expect(off.state.wallMatch).toBe(true);
		expect(shownPulseBpm(off.state)).toBeNull();
	});
	it("on: the same windows build no streak at all", () => {
		expect(lampState(true).maxStreak).toBe(0);
	});
	it("on: a face the wall does not carry shows as with the rule off", () => {
		expect(firstShownAfter(true, 0)).toBe(firstShownAfter(false, 0));
		expect(firstShownAfter(true, 0)).not.toBeNull();
	});
});
