import { FinderLadder, LADDER_READY_MS, type LadderFinder } from "../finderLadder";

// S1d-SPEC F13 known answers K35 and K36, fake clock at 15 frames a second: on a slow thread loads run one at a time.

const FACE = Array.from({ length: 40 }, (_, i) => ({ x: 0.3 + (i % 8) * 0.05, y: 0.25 + Math.floor(i / 8) * 0.1 }));
const img = {} as HTMLCanvasElement;
const flush = () => new Promise((r) => setTimeout(r, 0));
const finder = (): LadderFinder => ({ detectForVideo: () => ({ faceLandmarks: [FACE] }) }) as unknown as LadderFinder;

function ladderWith(slow: boolean, numberAtMs: number | null) {
	let t = 0;
	let bLoaded: number | null = null;
	const ladder = new FinderLadder(
		[
			{ name: "A", load: () => new Promise<LadderFinder | null>(() => {}) },
			{ name: "B", lazy: true, load: () => { bLoaded = t; return finder(); } },
		],
		{ now: () => t },
	) as FinderLadder & { slowThread?: boolean; numberOnScreen?: (() => boolean) | null };
	ladder.slowThread = slow;
	ladder.numberOnScreen = () => numberAtMs != null && t >= numberAtMs;
	return { ladder, at: () => bLoaded, set: (v: number) => (t = v) };
}

describe("S1d F13: loads one at a time on a slow thread", () => {
	it("K35: slowThread, rung A's load pending 40 s, no number yet: rung B not started at 8 s; started within one view after the first number", async () => {
		const NUMBER = 22_000;
		const x = ladderWith(true, NUMBER);
		for (let k = 0; (k * 1000) / 15 <= 40_000; k++) {
			const t = (k * 1000) / 15;
			x.set(t);
			x.ladder.detectForVideo(img, t);
			if (t <= LADDER_READY_MS + 500) expect(x.at()).toBeNull();
			await flush();
		}
		expect(x.at()).not.toBeNull();
		expect(x.at()!).toBeGreaterThanOrEqual(NUMBER);
		expect(x.at()!).toBeLessThanOrEqual(NUMBER + 250);
	});

	it("K36: slowThread false: rung B's load starts at LADDER_READY_MS", async () => {
		const x = ladderWith(false, null);
		for (let k = 0; (k * 1000) / 15 <= 10_000; k++) {
			const t = (k * 1000) / 15;
			x.set(t);
			x.ladder.detectForVideo(img, t);
			await flush();
		}
		expect(x.at()).not.toBeNull();
		expect(x.at()!).toBeGreaterThanOrEqual(LADDER_READY_MS);
		expect(x.at()!).toBeLessThanOrEqual(LADDER_READY_MS + 100);
	});
});
