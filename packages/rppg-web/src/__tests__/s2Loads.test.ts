import { AnalysisGovernor, GOV_FAST_MS } from "../governor";
import { FinderLadder, LADDER_READY_MS, asyncLadderFinder, type AsyncFinderLike, type LadderFinder } from "../finderLadder";
import { wireThreadLoads } from "../threadLoads";

// S2-SPEC F18 and F15b known answers K49 to K51 (S1d K41, K42) and K43, fake clock: no load before W_z5; on a slow thread the
// finder loads only off the page thread; an asynchronous rung is checked on its kept copy.

const FACE = Array.from({ length: 40 }, (_, i) => ({ x: 0.3 + (i % 8) * 0.05, y: 0.25 + Math.floor(i / 8) * 0.1 }));
const img = {} as HTMLCanvasElement;
const flush = () => new Promise((r) => setTimeout(r, 0));
const syncFinder = (): LadderFinder => ({ detectForVideo: () => ({ faceLandmarks: [FACE] }) }) as unknown as LadderFinder;

function rig(workMs: number, opts: { workerThrows?: boolean } = {}) {
	let t = 0;
	const calls = { page: 0, worker: 0, lazyPage: 0, engine: 0, startWorker: 0, firstLoadAtTaken: null as number | null };
	let taken = 0;
	const mark = () => (calls.firstLoadAtTaken ??= taken);
	const ladder = new FinderLadder(
		[
			{
				name: "A",
				load: () => {
					mark();
					calls.page += 1;
					return syncFinder();
				},
				offThread: () => {
					mark();
					calls.worker += 1;
					if (opts.workerThrows) throw new Error("worker start threw");
					return syncFinder();
				},
			},
			{ name: "B", lazy: true, load: () => ((calls.lazyPage += 1), { t, f: syncFinder() }).f },
		],
		{ now: () => t, holdLoads: true },
	);
	const g = new AnalysisGovernor({ worker: true, now: () => t });
	const lazyAt: number[] = [];
	const origLoad = ladder as unknown as { selfCheck: () => { rungs: { name: string; status: string }[] } };
	wireThreadLoads({ governor: g, ladder, startEngine: () => (calls.engine += 1), startWorker: () => (calls.startWorker += 1), workerAtStart: false, numberOnScreen: () => false, poll: (fn) => (fn(), () => {}) });
	const step = (until: number) => {
		for (; t <= until; t += 66) {
			if (!g.take(t)) continue;
			taken += 1;
			g.plan();
			ladder.detectForVideo(img, t);
			g.done(t, t + workMs, { width: 640 });
			const b = origLoad.selfCheck().rungs.find((r) => r.name === "B");
			if (b && b.status !== "idle" && !lazyAt.length) lazyAt.push(t);
		}
	};
	return { ladder, g, calls, step, lazyAt, taken: () => taken };
}

describe("S2 F18 and F15b: loads wait for the thread's measure", () => {
	it(`K49 (S1d K41): frames every 66 ms, 100 ms of work each: no load before the 5th taken frame; slowThread; the worker loader once, the page loader never`, async () => {
		const x = rig(100);
		x.step(3000);
		await flush();
		expect(x.calls.firstLoadAtTaken).toBe(5);
		expect(x.ladder.selfCheck().slowThread).toBe(true);
		expect(x.g.check().slowThread).toBe(true);
		expect(x.g.check().wz5Ms).toBe(100);
		expect(x.calls.worker).toBe(1);
		expect(x.calls.page).toBe(0);
		expect(x.calls.lazyPage).toBe(0);
		expect(x.calls.startWorker).toBe(0);
		// the engine waits for a number or a ready finder (here the worker rung is ready: started)
		expect(x.calls.engine).toBe(1);
		// the governor's own worker rungs are gone (no second model)
		expect(x.g.check().worker).toBe(false);
	});
	it(`K50: frame work 3 ms (under GOV_FAST_MS ${GOV_FAST_MS.toFixed(1)}): slowThread false, the page loader after 5 frames, the lazy rung at LADDER_READY_MS (K36)`, async () => {
		const x = rig(3);
		x.step(LADDER_READY_MS + 500);
		await flush();
		expect(x.calls.firstLoadAtTaken).toBe(5);
		expect(x.ladder.selfCheck().slowThread).toBe(false);
		expect(x.calls.page).toBe(1);
		expect(x.calls.worker).toBe(0);
		expect(x.calls.engine).toBe(1);
	});
	it("K50b: the lazy rung of a fast thread starts at LADDER_READY_MS after the first frame when rung A never gets ready", async () => {
		let t = 0;
		let bAt: number | null = null;
		const ladder = new FinderLadder(
			[
				{ name: "A", load: () => new Promise<LadderFinder | null>(() => {}) },
				{ name: "B", lazy: true, load: () => ((bAt = t), syncFinder()) },
			],
			{ now: () => t, holdLoads: true },
		);
		const g = new AnalysisGovernor({ worker: true, now: () => t });
		wireThreadLoads({ governor: g, ladder, startEngine: null, startWorker: () => {}, workerAtStart: false, numberOnScreen: () => false });
		for (; t <= LADDER_READY_MS + 500; t += 66) {
			if (!g.take(t)) continue;
			g.plan();
			ladder.detectForVideo(img, t);
			g.done(t, t + 3, { width: 640 });
			await flush();
		}
		expect(bAt).not.toBeNull();
		expect(bAt!).toBeGreaterThanOrEqual(LADDER_READY_MS);
		expect(bAt!).toBeLessThanOrEqual(LADDER_READY_MS + 100);
	});
	it("K51 (S1d K42): slow and the worker start throws: no page-thread load, rung Z, faceKnown false", async () => {
		const x = rig(100, { workerThrows: true });
		x.step(6000);
		await flush();
		x.step(7000);
		expect(x.calls.worker).toBe(1);
		expect(x.calls.page).toBe(0);
		expect(x.calls.lazyPage).toBe(0);
		expect(x.ladder.rung()).toBe("Z");
		expect(x.ladder.faceKnown()).toBe(false);
	});
	it("no governor: a held ladder loads at once, as before", () => {
		let n = 0;
		const ladder = new FinderLadder([{ name: "A", load: () => ((n += 1), syncFinder()) }], { holdLoads: true });
		expect(n).toBe(0);
		wireThreadLoads({ governor: null, ladder, startEngine: null, startWorker: () => {}, workerAtStart: false, numberOnScreen: () => false });
		expect(n).toBe(1);
	});
	it("W_z5 from the frames taken by 2 s when fewer than 5 are taken; none taken counts as slow", () => {
		let t = 0;
		const g = new AnalysisGovernor({ worker: true, now: () => t });
		g.take(0);
		g.plan();
		g.done(0, 1500, { width: 640 });
		g.take(2100);
		expect(g.check().wz5Ms).toBe(1500);
		expect(g.check().slowThread).toBe(true);
		const h = new AnalysisGovernor({ worker: true, now: () => t });
		(h as unknown as { nextAtMs: number }).nextAtMs = 1e9;
		h.take(0);
		h.take(2001);
		expect(h.check().wz5Ms).toBeNull();
		expect(h.check().slowThread).toBe(true);
	});
});

describe("S2 F15b rule 6 (S1d K43): an asynchronous rung is checked on its kept copy", () => {
	it("K43: proven, then none on the same picture: asked on its copy, none there, dropped 'failed its own picture', never 'gone'", async () => {
		let t = 0;
		let blind = false;
		const out: { atMs: number; landmarks: typeof FACE | null }[] = [];
		const sent: unknown[] = [];
		const worker: AsyncFinderLike = {
			busy: false,
			request: (image, atMs) => {
				sent.push(image);
				out.push({ atMs, landmarks: blind ? null : FACE });
			},
			take: () => out.splice(0),
			close: () => {},
			error: null,
		};
		const copy = { copy: true } as unknown as HTMLCanvasElement;
		const finder = asyncLadderFinder(worker, { now: () => t, bitmap: (i) => Promise.resolve(i as HTMLCanvasElement) });
		const ladder = new FinderLadder([{ name: "A", load: () => finder }], { now: () => t, copyFrame: () => copy });
		const seen: { t: number; known: boolean }[] = [];
		for (; t <= 8000; t += 66) {
			if (t >= 3000) blind = true;
			ladder.detectForVideo(img, t);
			seen.push({ t, known: ladder.faceKnown() });
			await flush();
		}
		const sc = ladder.selfCheck();
		expect(seen.some((s) => s.t < 3000 && s.known)).toBe(true);
		expect(sent).toContain(copy);
		expect(sc.rungs[0].dropped).toBe("failed its own picture");
		expect(sc.goneFromMs).toBeNull();
		expect(ladder.rung()).toBe("Z");
	});
});
