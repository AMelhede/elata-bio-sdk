import * as gov from "../governor";

// S2-SPEC F17 known answers K47, K48 (fake clock): one piece over the unit never runs twice on the page thread.
type G = {
	take: (t: number) => boolean;
	plan: () => { finder: boolean; width: number | null; where?: string };
	done: (a: number, b: number, part?: { finderMs?: number; width?: number }) => void;
	check: () => { rung: string; log: { why?: string }[] };
};
const make = (worker: boolean) => {
	let t = 0;
	const g = new (gov.AnalysisGovernor as unknown as new (o: unknown) => G)({ worker, now: () => t });
	return { g, set: (x: number) => (t = x) };
};

describe("S2 F17: one piece over the unit, never twice", () => {
	it("K47: one finder call of 600 ms: the next plan has no page-thread finder (worker rung; no worker: Z)", () => {
		for (const worker of [true, false]) {
			const { g } = make(worker);
			expect(g.take(0)).toBe(true);
			expect(g.plan().finder).toBe(true);
			g.done(0, 650, { finderMs: 600, width: 640 });
			let t = 2000;
			while (!g.take(t)) t += 66;
			const p = g.plan();
			expect(p.where === "page" && p.finder).toBe(false);
			expect(g.check().rung).toBe(worker ? "worker" : "Z");
			expect(g.check().log.length).toBe(1);
		}
	});
	it("K48: first frame 511 ms at width 640, no finder: the second frame is planned at width 160", () => {
		const { g } = make(true);
		g.take(0);
		g.plan();
		g.done(0, 511, { finderMs: 0, width: 640 });
		let t = 1100;
		while (!g.take(t)) t += 66;
		expect(g.plan().width).toBe(160);
	});
	it("K47b: frames under the unit still wait for the window (K14 shape: 5 frames of 200 ms before a shed)", () => {
		const { g } = make(true);
		let t = 0;
		for (let i = 0; i < 4; i++) {
			while (!g.take(t)) t += 10;
			g.plan();
			g.done(t, t + 200, { finderMs: 20, width: 640 });
			t += 200;
		}
		expect(g.check().rung).toBe("full");
	});
});

describe("S2 F20 named one-off spans", () => {
	it("K54 governor side: a span is kept in check().oneOffs and the list is capped", () => {
		const g = new gov.AnalysisGovernor({ now: () => 0 } as never);
		g.oneOff("load:A", 5000, 6500);
		expect(g.check().oneOffs).toEqual([{ name: "load:A", startMs: 5000, endMs: 6500 }]);
		for (let i = 0; i < 100; i++) g.oneOff(`x${i}`, i, i + 1);
		expect(g.check().oneOffs?.length).toBe(gov.GOV_ONE_OFF_KEEP);
	});
});
