import { PulseCheck, PULSE_CHECK_RULE_NAMES, resolvePulseCheckRules } from "../pulseCheck";
import { HEAD_MIN_SIZE, HEAD_MIN_SNR_DB, type HeadRow, headKeepsTime } from "../headMotion";

// Rule headMotion: a rate the head keeps time with (a nod, a walk's steps, or a stride's sway at half the rate) is not a pulse.
const rows = (hz: (axis: "x" | "y") => number, ampPx: number): HeadRow[] =>
	Array.from({ length: 16 * 30 }, (_, i) => {
		const t = i / 30;
		const n = Math.sin(i * 12.9898) * 0.3; // a little tracker noise
		return [t * 1000, 320 + (hz("x") ? ampPx * Math.sin(2 * Math.PI * hz("x") * t) : 0) + n, 240 + (hz("y") ? ampPx * Math.sin(2 * Math.PI * hz("y") * t) : 0) + n, 200];
	});
const end = 16 * 1000 - 1;

describe("rule headMotion", () => {
	it("is on unless set to false, and is a named rule", () => {
		expect(resolvePulseCheckRules().headMotion).toBe(true);
		expect(resolvePulseCheckRules({ headMotion: false }).headMotion).toBe(false);
		expect(PULSE_CHECK_RULE_NAMES).toContain("headMotion");
		expect([HEAD_MIN_SNR_DB, HEAD_MIN_SIZE]).toEqual([3.9, 0.003]);
	});
	it("a head bobbing at the claimed rate keeps time with it (a walk's steps)", () => {
		const bob = rows((a) => (a === "y" ? 2.0 : 0), 20); // a handheld walk: 10% of the face
		expect(headKeepsTime(bob, end, 120)).toBe(true);
	});
	it("a head swaying at half the claimed rate keeps time with it (a walk's stride)", () => {
		const sway = rows((a) => (a === "x" ? 1.0 : 0), 20);
		expect(headKeepsTime(sway, end, 120)).toBe(true);
	});
	it("judges only a moving head, on the same bar as hold still", async () => {
		const { MOVE_MAX } = await import("../pulseGuide");
		const { HEAD_MOVING_MIN } = await import("../headMotion");
		expect(HEAD_MOVING_MIN).toBe(MOVE_MAX);
		// a pulse-sized nudge at the rate (a resting heartbeat shakes the head a little) is not judged
		const nudge = rows((a) => (a === "y" ? 1.2 : 0), 1.5);
		expect(headKeepsTime(nudge, end, 72)).toBe(false);
	});
	it("a still head keeps time with nothing", () => {
		const still = rows(() => 0, 0);
		expect(headKeepsTime(still, end, 72)).toBe(false);
		expect(headKeepsTime(still, end, 120)).toBe(false);
	});
	it("a head bobbing at another rate does not take a pulse away", () => {
		const bob = rows((a) => (a === "y" ? 2.0 : 0), 20);
		expect(headKeepsTime(bob, end, 72)).toBe(false);
	});
	it("a small steady nod at the rate keeps time with it even when the head's spread is under the moving bar", async () => {
		const { headMoving, HEAD_STILL_NOD_SIZE } = await import("../headMotion");
		expect(HEAD_STILL_NOD_SIZE).toBe(0.01);
		// the packed release check's nod: 3 px up and down on a 200 px face (1.5%), once a second
		const nod = rows((a) => (a === "y" ? 1.0 : 0), 3);
		expect(headMoving(nod, end)).toBe(false);
		expect(headKeepsTime(nod, end, 60)).toBe(true);
		expect(headKeepsTime(nod, end, 72)).toBe(false);
	});
	// The release check's scene (scripts/verify-test-release.mjs check 6): no pulse, the face's shading and the head
	// nodding together at 60 a minute, 3 px on a 190 px face. Red from test.55 (deletion pass 3) to the test.68 candidate.
	const scene = (o: { nod?: number; pulse?: number; rules?: Record<string, boolean> }) => {
		let s = 7;
		const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5;
		const c = new PulseCheck({ rules: o.rules ?? {} });
		const shown: number[] = [];
		for (let i = 0; i <= 60 * 30; i++) {
			const t = (i * 1000) / 30;
			const w = (bpm?: number) => (bpm ? Math.sin((2 * Math.PI * bpm * t) / 60000) : 0);
			const n = w(o.nod);
			const q = 0.01 * w(o.pulse) + (o.nod ? 0.008 * n : 0);
			const reg = () => ({ r: 0.59 * (1 - 0.3 * q) + 0.0008 * rnd(), g: 0.47 * (1 - q) + 0.0008 * rnd(), b: 0.39 * (1 - 0.6 * q) + 0.0008 * rnd() });
			const wall = { r: 0.5 + 0.0008 * rnd(), g: 0.5 + 0.0008 * rnd(), b: 0.5 + 0.0008 * rnd() };
			const head = { x: 320 + 0.6 * n + 0.05 * rnd(), y: 240 + 3 * n + 0.05 * rnd(), faceWidth: 190 };
			c.push(t, [reg(), reg(), reg()], wall, undefined, head);
			if (i % 30 === 0 && i > 0) {
				const st = c.getState();
				if (st.verdict === "measured" && st.bpm != null) shown.push(st.bpm);
			}
		}
		return shown;
	};
	it("a nod with no pulse shows nothing; with headMotion off it shows its 60 (the scene tests the rule)", () => {
		expect(scene({ nod: 60 })).toEqual([]);
		const off = scene({ nod: 60, rules: { headMotion: false } });
		expect(off.length).toBeGreaterThanOrEqual(20);
		expect(off.every((b) => Math.abs(b - 60) <= 2)).toBe(true);
	});
	it("a pulse at 70 under a nod at 90 still shows 70", () => {
		const shown = scene({ pulse: 70, nod: 90 });
		expect(shown.length).toBeGreaterThanOrEqual(20);
		expect(shown.every((b) => Math.abs(b - 70) <= 2)).toBe(true);
	});
});
