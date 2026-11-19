import { FinderLadder, asyncLadderFinder, type AsyncFinderLike } from "../finderLadder";

// S3-2 K62 (u-leave40-60-t20, S3-SPEC section 5 row 1): on a slow thread an asynchronous rung answers a picture D ms after it
// was sent. Its kept copy must be the picture the answer was for (not the frame on screen when the answer came: the face can
// have left by then, and the copy check then drops a sighted finder as blind), and a none its copy check confirms is "gone"
// from the first none, so the time to say "No face" is bounded by the asks (about 2 D), not by a second finder's load.
const FACE = Array.from({ length: 40 }, (_, i) => ({ x: 0.3 + (i % 8) * 0.05, y: 0.25 + Math.floor(i / 8) * 0.1 }));
const flush = () => new Promise((r) => setTimeout(r, 0));
type Pic = { face: boolean };

function run(D: number, leaveMs: number, endMs: number, backMs = Infinity) {
	let t = 0;
	const inflight: { readyMs: number; atMs: number; face: boolean }[] = [];
	const worker: AsyncFinderLike = {
		get busy() {
			return inflight.length > 0;
		},
		request: (image, atMs) => {
			inflight.push({ readyMs: t + D, atMs, face: (image as unknown as Pic).face });
		},
		take: () => {
			const done = inflight.filter((x) => x.readyMs <= t);
			inflight.splice(0, done.length);
			return done.map((x) => ({ atMs: x.atMs, landmarks: x.face ? FACE : null }));
		},
		close: () => {},
		error: null,
	};
	const finder = asyncLadderFinder(worker, { now: () => t, bitmap: (i) => Promise.resolve(i as HTMLCanvasElement) });
	const ladder = new FinderLadder([{ name: "A", load: () => finder }], {
		now: () => t,
		copyFrame: (image) => ({ face: (image as unknown as Pic).face }) as unknown as HTMLCanvasElement,
	});
	return { ladder, step: async (dt: number) => {
		const out: { t: number; known: boolean; gone: number | null }[] = [];
		for (; t <= endMs; t += dt) {
			ladder.detectForVideo({ face: t < leaveMs || t >= backMs } as unknown as HTMLCanvasElement, t);
			out.push({ t, known: ladder.faceKnown(), gone: ladder.faceGoneFromMs() });
			await flush();
		}
		return out;
	} };
}

describe("S3-2 K62: the face leaves on a slow thread (asynchronous rung, answers D ms late)", () => {
	for (const D of [300, 1000]) {
		it(`D ${D} ms, frames every 100 ms, face leaves at 20 s: the rung is not dropped as blind; "gone" from the first none within 2 D + 0.3 s (red on 3b646b0: dropped as blind)`, async () => {
			const L = 20_000;
			const { ladder, step } = run(D, L, 30_000);
			const seen = await step(100);
			const sc = ladder.selfCheck();
			expect(sc.rungs[0].dropped).toBeNull();
			expect(seen.some((s) => s.t < L && s.known)).toBe(true);
			const firstGone = seen.find((s) => s.t >= L && s.gone != null);
			expect(firstGone).toBeDefined();
			expect(firstGone!.t - L).toBeLessThanOrEqual(2 * D + 300);
			// the clock is set back to the first none, never before the face left
			expect(firstGone!.gone!).toBeGreaterThanOrEqual(L);
			// once gone, the copy's own face answer never counts as the face back
			const after = seen.filter((s) => s.t > firstGone!.t + 2 * D);
			expect(after.every((s) => s.gone != null)).toBe(true);
		});
	}
	it("the face comes back: the gone clock is cleared at the first found face", async () => {
		const L = 20_000;
		const { ladder, step } = run(1000, L, 32_000, 26_000);
		const seen = await step(100);
		expect(seen.some((s) => s.t < 26_000 && s.gone != null)).toBe(true);
		expect(ladder.faceGoneFromMs()).toBeNull();
		expect(ladder.faceKnown()).toBe(true);
		expect(ladder.selfCheck().rungs[0].dropped).toBeNull();
	});
});
