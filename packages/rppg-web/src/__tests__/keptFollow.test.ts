import { FOLLOW_RESUME_MS, PulseCheck, shownPulseBpm } from "../pulseCheck";

// Across a break the rate proven before it stays the follow's anchor until the check proves again.
// A clean 66 bpm pulse for 40 s, a break with no frames (the check resets), then the same pulse for 30 s.
function run(opts: { breakS?: number; resumeBpm?: number }) {
	const c = new PulseCheck();
	let seed = 11;
	const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
	const push = (s: number, bpm: number) => {
		const p = Math.sin(((2 * Math.PI * bpm) / 60) * s) * 0.004 + rnd() * 0.004;
		const px = { r: 0.6 - p * 0.3, g: 0.4 + p, b: 0.35 - p * 0.2 };
		c.push(s * 1000, [px, px, px]);
	};
	for (let i = 0; i < 30 * 40; i++) push(i / 30, 66);
	const back = 40 + (opts.breakS ?? 26);
	const shown: (number | null)[] = [];
	const followed: boolean[] = [];
	for (let i = 0; i < 30 * 30; i++) {
		push(back + i / 30, opts.resumeBpm ?? 66);
		if (i % 30 === 0) {
			const st = c.getState();
			shown.push(shownPulseBpm(st));
			followed.push(st.followBpm != null && st.verdict !== "measured");
		}
	}
	return { shown, followed };
}
const count = (xs: (number | null)[]) => xs.filter((b) => b != null).length;

describe("keptFollow", () => {
	it("the rate proven before the break is followed after the window is full, near 66", () => {
		const on = run({});
		const after = on.followed.map((f, k) => (f && k >= 16 ? k : -1)).filter((k) => k >= 0);
		expect(after.length).toBeGreaterThan(0);
		for (const k of after) expect(Math.abs((on.shown[k] as number) - 66)).toBeLessThanOrEqual(6);
		expect(count(on.shown)).toBeGreaterThan(0);
	});
	it("not for a different heart", () => {
		expect(run({ resumeBpm: 84 }).followed.some(Boolean)).toBe(false);
	});
	it("no carry across a break longer than FOLLOW_RESUME_MS", () => {
		expect(FOLLOW_RESUME_MS).toBe(45_000);
		expect(run({ breakS: 50 }).shown.slice(0, 14).every((b) => b == null)).toBe(true);
	});
});
