import * as gov from "../governor";

// S1d-SPEC F14 known answers K37 to K40, fake clock: one governor over every recurring piece of the page thread.
// Written against the API (optional calls) so a build without F14 fails on behaviour, not on a missing method.

type Step = { atMs: number; rung: string; wMs: number; why?: string };
type Check = { rung: string; log: Step[]; overUnit?: string[]; work?: Record<string, { count: number; longest: number }> };
type G = {
	take: (t: number) => boolean;
	plan: () => { finder: boolean; width: number | null };
	done: (a: number, b: number, part?: { finderMs?: number; width?: number }) => void;
	check: () => Check;
	log: Step[];
	onWorker?: (() => void) | null;
	run?: (name: string, fn: () => void) => boolean;
	setView?: (run: () => void, last: () => number | null, periodMs?: number) => void;
};
const make = (o: { worker: boolean; now: () => number }) => new (gov.AnalysisGovernor as unknown as new (o: unknown) => G)(o);
const rungName = (g: G) => g.check().rung;

describe("S1d F14: one governor over every recurring job", () => {
	it("K37: frame (100 ms) and sync (80 ms) offered every 10 ms: no job starts within d of the last one's end; governed share over 10 s at most 50%", () => {
		let t = 0;
		const g = make({ worker: false, now: () => t });
		const runs: { name: string; start: number; end: number }[] = [];
		for (t = 0; t < 10_000; ) {
			const at2 = t;
			const ran = g.run?.("sync", () => {
				t += 80;
			});
			if (ran) runs.push({ name: "sync", start: at2, end: at2 + 80 });
			const at = t;
			if (g.take(at)) {
				g.plan();
				runs.push({ name: "frame", start: at, end: at + 100 });
				g.done(at, at + 100, { finderMs: 0, width: 640 });
				t = at + 100;
			}
			t = Math.ceil((t + 1) / 10) * 10;
		}
		expect(runs.some((r) => r.name === "sync")).toBe(true);
		const sorted = [...runs].sort((a, b) => a.start - b.start);
		for (let i = 1; i < sorted.length; i++) {
			const prev = sorted[i - 1];
			expect(sorted[i].start).toBeGreaterThanOrEqual(prev.end + (prev.end - prev.start));
		}
		// The share over the stretch each job's own rest closes: from the first start to the last end plus its d.
		const busy = runs.reduce((s, r) => s + (r.end - r.start), 0);
		const lastRun = sorted[sorted.length - 1];
		expect(busy / (lastRun.end + (lastRun.end - lastRun.start) - sorted[0].start)).toBeLessThanOrEqual(0.5);
	});

	it("K38: the tick's timer never fires, a frame every 300 ms, a forced number due at 30 000 ms: the view runs at least every 800 ms and the number is set by 30 300 ms", () => {
		let t = 0;
		const g = make({ worker: false, now: () => t });
		const views: number[] = [];
		let setAt: number | null = null;
		g.setView?.(
			() => {
				views.push(t);
				if (setAt == null && t >= 30_000) setAt = t;
			},
			() => (views.length ? views[views.length - 1] : null),
			250,
		);
		for (t = 0; t <= 40_000; t += 300) {
			if (!g.take(t)) continue;
			g.plan();
			g.done(t, t + 60, { finderMs: 0, width: 640 });
		}
		expect(setAt).not.toBeNull();
		expect(setAt!).toBeLessThanOrEqual(30_300);
		for (let i = 1; i < views.length; i++) expect(views[i] - views[i - 1]).toBeLessThanOrEqual(800);
		expect(views[0]).toBeLessThanOrEqual(800);
	});

	const shedOn = (worker: boolean, wf: number, wpx: number) => {
		let t = 0;
		const g = make({ worker, now: () => t });
		let asked = 0;
		g.onWorker = () => {
			asked += 1;
		};
		for (let k = 0; k < gov.GOVERNOR_WINDOW; k++) {
			while (!g.take(t)) t += 10;
			const p = g.plan() as { finder: boolean; where?: string };
			// S2 F17: a finder answered in the worker costs the page thread nothing (red with F17 before: the harness put W_f on the worker rung's page work)
			const fp = p.finder && (p.where ?? "page") === "page" ? wf : 0;
			const w = fp + wpx;
			g.done(t, t + w, { finderMs: fp, width: 640 });
			t += w;
		}
		return { g, asked };
	};

	it("K39: W_f 550, W_px 110: rung worker after 5 taken frames in one step; no worker: Z in one step; W_f 200, W_px 30, no worker: finder every 4th", () => {
		const a = shedOn(true, 550, 110);
		expect(rungName(a.g)).toBe("worker");
		expect(a.g.log.length).toBe(1);
		expect(a.asked).toBe(1);
		const b = shedOn(false, 550, 110);
		expect(rungName(b.g)).toBe("Z");
		expect(b.g.log.length).toBe(1);
		const c = shedOn(false, 200, 30);
		expect(rungName(c.g)).toBe("finder/4");
		expect(c.g.log.length).toBe(1);
		// The ceiling: 8 sheds or fewer.
		expect(gov.GOVERNOR_RUNGS.length - 1).toBeLessThanOrEqual(8);
	});

	it("K39b: a worker that cannot be made: the worker rungs go, the rung is chosen again without them", () => {
		const a = shedOn(true, 550, 110);
		(a.g as unknown as { workerFailed?: () => void }).workerFailed?.();
		expect(rungName(a.g)).toBe("Z");
	});

	it("K40: a job with median 600 ms: over_unit logged and its period 6000 ms or more", () => {
		let t = 0;
		const g = make({ worker: false, now: () => t });
		const starts: number[] = [];
		for (t = 0; t < 60_000; ) {
			const at = t;
			const ran = g.run?.("selfcheck", () => {
				starts.push(at);
				t += 600;
			});
			if (!ran) t += 50;
		}
		expect(starts.length).toBeGreaterThan(1);
		for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(6_000);
		const c = g.check();
		expect(c.overUnit).toContain("selfcheck");
		expect(c.log.some((s) => s.why === "over_unit selfcheck")).toBe(true);
		expect(c.work?.selfcheck?.count).toBe(starts.length);
		expect(c.work?.selfcheck?.longest).toBe(600);
	});
});
