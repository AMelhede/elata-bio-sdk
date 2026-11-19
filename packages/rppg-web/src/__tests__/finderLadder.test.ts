import {
	ASSUMED_BOX_H,
	ASSUMED_BOX_W,
	type FinderAnswer,
	FinderLadder,
	LADDER_KEEP_MAX_MS,
	LADDER_READY_MS,
	LADDER_SILENT_MS,
	LADDER_THROWS,
	LADDER_RECHECK_MS,
	LADDER_SECOND_OPINION,
	type LadderFinder,
} from "../finderLadder";
import type { FaceLandmarkerPoint } from "../mediapipeLoader";

// SPEC-UNIVERSAL K8 (G3 finder ladder): every frame gets a box, a broken or slow finder is passed over, a finder that answers
// late is still a face. Fake clocks only.

const S = 1000;
const FACE: FaceLandmarkerPoint[] = Array.from({ length: 40 }, (_, i) => ({ x: 0.3 + (i % 8) * 0.05, y: 0.25 + Math.floor(i / 8) * 0.1 }));
const img = {} as HTMLCanvasElement;
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A synchronous finder that finds FACE, or throws from frame `throwFrom` on. */
function syncFinder(throwFrom = Infinity): LadderFinder & { calls: number } {
	const f = {
		calls: 0,
		detectForVideo() {
			f.calls += 1;
			if (f.calls > throwFrom) throw new Error("finder throws");
			return { faceLandmarks: [FACE] };
		},
	};
	return f;
}

/** An asynchronous finder: each run takes `tookMs`; its newest finished answer is FACE (or none with `face` false). */
function asyncFinder(now: () => number, tookMs: number, face = true): LadderFinder {
	let started: number | null = null;
	let last: FinderAnswer | null = null;
	return {
		detectForVideo() {
			const t = now();
			if (started != null && t - started >= tookMs) {
				last = { atMs: started, tookMs, landmarks: face ? FACE : null };
				started = null;
			}
			if (started == null) started = t;
			return { faceLandmarks: [] };
		},
		latestAnswer: () => last,
	};
}

function deferred<T>() {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((r) => { resolve = r; });
	return { promise, resolve };
}

describe("K8: the finder ladder", () => {
	it("rung A throws from frame 100: rung B or Z answers within 5 frames, and no frame is ever without a box", async () => {
		let t = 0;
		const a = syncFinder(100);
		const b = syncFinder();
		const ladder = new FinderLadder([{ name: "A", load: () => a }, { name: "B", load: () => b, lazy: true }], { now: () => t });
		const rungs: string[] = [];
		for (let k = 0; k < 200; k++) {
			t = (k * S) / 15;
			const res = ladder.detectForVideo(img, t);
			expect(res.faceLandmarks.length).toBe(1);
			expect(res.faceLandmarks[0].length).toBeGreaterThanOrEqual(4);
			rungs.push(ladder.rung());
			await flush();
		}
		expect(rungs[99]).toBe("A");
		const firstOff = rungs.findIndex((r, i) => i >= 100 && r !== "A");
		expect(firstOff).toBe(100);
		// B loads once A is dropped (after LADDER_THROWS throws); until then rung Z gives the last box A found.
		const firstB = rungs.indexOf("B");
		expect(firstB).toBeGreaterThan(100);
		expect(firstB).toBeLessThanOrEqual(100 + LADDER_THROWS + 1);
		expect(rungs.slice(firstB).every((r) => r === "B")).toBe(true);
		expect(ladder.selfCheck().rungs[0]).toMatchObject({ name: "A", status: "dropped" });
	});

	it("rung A never ready: rung Z by 8 s with the centre box and the face not known; A takes over when it resolves at 20 s", async () => {
		let t = 0;
		const d = deferred<LadderFinder | null>();
		const ladder = new FinderLadder([{ name: "A", load: () => d.promise }], { now: () => t });
		let atEight: string | null = null;
		let centre: FaceLandmarkerPoint[] | null = null;
		for (let k = 0; k * S / 15 <= 30 * S; k++) {
			t = (k * S) / 15;
			if (t >= 20 * S && t < 20 * S + 70) d.resolve(syncFinder());
			const res = ladder.detectForVideo(img, t);
			expect(res.faceLandmarks.length).toBe(1);
			if (t <= LADDER_READY_MS && t + S / 15 > LADDER_READY_MS) {
				atEight = ladder.rung();
				centre = res.faceLandmarks[0];
				expect(ladder.faceKnown()).toBe(false);
			}
			await flush();
		}
		expect(atEight).toBe("Z");
		const xs = centre!.map((p) => p.x), ys = centre!.map((p) => p.y);
		expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(ASSUMED_BOX_W, 6);
		expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(ASSUMED_BOX_H, 6);
		expect(ladder.rung()).toBe("A");
		expect(ladder.faceKnown()).toBe(true);
		const change = ladder.selfCheck().changes.find((c) => c.to === "A");
		expect(change!.atMs).toBeGreaterThanOrEqual(20 * S);
		expect(change!.atMs).toBeLessThanOrEqual(20 * S + 200);
	});

	it("a lazy rung B starts loading only once A is not ready 8 s after the first frame", async () => {
		let t = 0;
		let bLoaded: number | null = null;
		const ladder = new FinderLadder([
			{ name: "A", load: () => new Promise<LadderFinder | null>(() => {}) },
			{ name: "B", lazy: true, load: () => { bLoaded = t; return syncFinder(); } },
		], { now: () => t });
		for (let k = 0; k * S / 15 <= 10 * S; k++) {
			t = (k * S) / 15;
			ladder.detectForVideo(img, t);
			await flush();
		}
		expect(bLoaded).not.toBeNull();
		expect(bLoaded!).toBeGreaterThanOrEqual(LADDER_READY_MS);
		expect(bLoaded!).toBeLessThanOrEqual(LADDER_READY_MS + 100);
		expect(ladder.rung()).toBe("B");
	});

	it("a 500 ms finder: its boxes are kept between answers, never 'no face' with a face; silent for 3 s it is dropped", async () => {
		let t = 0;
		const ladder = new FinderLadder([{ name: "B", load: () => asyncFinder(() => t, 500) }], { now: () => t });
		await flush();
		let noFace = 0, known = 0;
		for (let k = 0; k * S / 15 <= 20 * S; k++) {
			t = (k * S) / 15;
			const res = ladder.detectForVideo(img, t);
			expect(res.faceLandmarks.length).toBe(1);
			if (ladder.faceKnown()) { known += 1; if (res.faceLandmarks[0] == null) noFace += 1; }
		}
		expect(noFace).toBe(0);
		// After its first answer (500 ms) every frame is the finder's own, kept up to max(300, 3 x 500) ms.
		expect(known).toBeGreaterThanOrEqual(Math.floor(19.4 * 15));
		expect(LADDER_KEEP_MAX_MS).toBe(2000);
		// A finder that stops answering: rung Z from then, and dropped after LADDER_SILENT_MS.
		const stuck = new FinderLadder([{ name: "B", load: () => ({ detectForVideo: () => ({ faceLandmarks: [] }), latestAnswer: () => null }) }], { now: () => t });
		await flush();
		const t0 = t;
		for (let k = 1; k * S / 15 <= LADDER_SILENT_MS + 500; k++) {
			t = t0 + (k * S) / 15;
			expect(stuck.detectForVideo(img, t).faceLandmarks.length).toBe(1);
			expect(stuck.rung()).toBe("Z");
		}
		expect(stuck.selfCheck().rungs[0].status).toBe("dropped");
	});

	it("a finder that answers 'no face' is known: no box, the face is not in view (only a finder that ran may say so)", async () => {
		let t = 0;
		const ladder = new FinderLadder([{ name: "A", load: () => ({ detectForVideo: () => ({ faceLandmarks: [] }) }) }], { now: () => t });
		await flush();
		t = 100;
		expect(ladder.detectForVideo(img, t).faceLandmarks).toEqual([]);
		expect(ladder.faceKnown()).toBe(true);
		const async = new FinderLadder([{ name: "B", load: () => asyncFinder(() => t, 100, false) }], { now: () => t });
		await flush();
		for (let k = 0; k < 30; k++) { t = 200 + k * 66; async.detectForVideo(img, t); }
		expect(async.detectForVideo(img, t + 66).faceLandmarks).toEqual([]);
		expect(async.faceKnown()).toBe(true);
	});

	it("rung Z keeps the last box any rung found, and a load that fails drops the rung at once", async () => {
		let t = 0;
		let calls = 0;
		const a: LadderFinder = { detectForVideo: () => { calls += 1; if (calls > 3) throw new Error("x"); return { faceLandmarks: [FACE] }; } };
		const ladder = new FinderLadder([{ name: "A", load: () => a }, { name: "B", load: () => Promise.reject(new Error("blocked")) }], { now: () => t });
		await flush();
		let res = ladder.detectForVideo(img, 0);
		for (let k = 1; k < 12; k++) { t = k * 66; res = ladder.detectForVideo(img, t); }
		expect(ladder.rung()).toBe("Z");
		const xs = res.faceLandmarks[0].map((p) => p.x);
		expect(Math.min(...xs)).toBeCloseTo(0.3, 1);
		expect(ladder.selfCheck().rungs[1]).toMatchObject({ status: "dropped" });
		expect(ladder.selfCheck().rungs[1].dropped).toMatch(/blocked/);
	});
});

// S1c-SPEC F6 (K20 to K23): a finder that is alive but blind. Pictures are tokens; the kept copy is the token it was made from.
describe("F6: every no-face answer is checked against a known answer", () => {
	type Pic = { pic: "face" | "wall" };
	const pic = (p: Pic["pic"]) => ({ pic: p }) as unknown as HTMLCanvasElement;
	const copier = (image: HTMLVideoElement | HTMLCanvasElement) => ({ pic: (image as unknown as Pic).pic, copy: true }) as unknown as HTMLCanvasElement;
	/** A synchronous finder that sees a face on a "face" picture, blind (none on everything) from call `blindFrom` on, or after `lost` turns true. */
	function seer(blindFrom = Infinity) {
		const f = {
			calls: 0,
			lostNow: false,
			detectForVideo(image: HTMLVideoElement | HTMLCanvasElement) {
				f.calls += 1;
				const blind = f.calls > blindFrom || f.lostNow;
				return { faceLandmarks: !blind && (image as unknown as Pic).pic === "face" ? [FACE] : [] };
			},
			contextLost: () => f.lostNow,
		};
		return f;
	}

	it("K20: rung A answers none from frame 100 on the same picture: dropped within 3 answers, never two no-face answers believed", () => {
		let t = 0;
		const a = seer(100);
		const ladder = new FinderLadder([{ name: "A", load: () => a }], { now: () => t, copyFrame: copier });
		let believed = 0;
		let droppedAt: number | null = null;
		for (let k = 0; k < 200; k++) {
			t = (k * S) / 15;
			const res = ladder.detectForVideo(pic("face"), t);
			if (ladder.faceKnown() && !res.faceLandmarks[0]?.length) believed += 1;
			else expect(res.faceLandmarks.length).toBe(1);
			if (ladder.rung() === "Z" && droppedAt == null) droppedAt = k;
		}
		expect(droppedAt).not.toBeNull();
		expect(droppedAt!).toBeLessThanOrEqual(100 + 3);
		expect(believed).toBeLessThanOrEqual(1);
		expect(ladder.selfCheck().rungs[0].dropped).toBe("failed its own picture");
	});

	it("K21: the picture turns to a wall at frame 100: A finds the face on its kept copy, the no-face stands, A stays", () => {
		let t = 0;
		const a = seer();
		const ladder = new FinderLadder([{ name: "A", load: () => a }], { now: () => t, copyFrame: copier });
		let noFace = 0;
		for (let k = 0; k < 400; k++) {
			t = (k * S) / 15;
			const res = ladder.detectForVideo(pic(k < 100 ? "face" : "wall"), t);
			if (k >= 100 && ladder.faceKnown() && res.faceLandmarks.length === 0) noFace += 1;
		}
		expect(ladder.rung()).toBe("A");
		expect(ladder.selfCheck().rungs[0].status).toBe("ready");
		expect(noFace).toBe(300);
		// Asked on its copy at the 2nd no-face answer and again every LADDER_RECHECK_MS: 300 frames, 2 extra asks over 20 s.
		expect(a.calls).toBe(400 + 1 + Math.floor((299 - 1) / 15 / (LADDER_RECHECK_MS / S)));
	});

	it("K22: A blind from frame 0, B finds the face: A is dropped once B is ready (second opinion after LADDER_SECOND_OPINION)", async () => {
		let t = 0;
		const a = seer(0);
		const b = seer();
		let bLoads = 0;
		const ladder = new FinderLadder(
			[{ name: "A", load: () => a }, { name: "B", load: () => { bLoads += 1; return Promise.resolve(b); }, lazy: true }],
			{ now: () => t, copyFrame: copier },
		);
		let gotB: number | null = null;
		for (let k = 0; k < 300; k++) {
			t = (k * S) / 15;
			ladder.detectForVideo(pic("face"), t);
			await flush();
			if (ladder.rung() === "B" && gotB == null) gotB = t;
		}
		expect(LADDER_SECOND_OPINION).toBe(5000);
		expect(bLoads).toBe(1);
		expect(gotB).not.toBeNull();
		expect(gotB!).toBeGreaterThanOrEqual(LADDER_SECOND_OPINION);
		expect(gotB!).toBeLessThanOrEqual(LADDER_SECOND_OPINION + 500);
		expect(ladder.selfCheck().rungs[0].dropped).toBe("second opinion found a face");
	});

	it("K22b: A never found a face, B finds none either: the no-face stands, A stays, B loaded once", async () => {
		let t = 0;
		const a = seer();
		const b = seer();
		let bLoads = 0;
		const ladder = new FinderLadder(
			[{ name: "A", load: () => a }, { name: "B", load: () => { bLoads += 1; return Promise.resolve(b); }, lazy: true }],
			{ now: () => t, copyFrame: copier },
		);
		for (let k = 0; k < 300; k++) {
			t = (k * S) / 15;
			ladder.detectForVideo(pic("wall"), t);
			await flush();
		}
		expect(bLoads).toBe(1);
		expect(ladder.rung()).toBe("A");
		expect(ladder.selfCheck().rungs[0].status).toBe("ready");
	});

	it("K23: context lost: dropped at the next answer", () => {
		let t = 0;
		const a = seer();
		const ladder = new FinderLadder([{ name: "A", load: () => a }], { now: () => t, copyFrame: copier });
		for (let k = 0; k < 50; k++) { t = (k * S) / 15; ladder.detectForVideo(pic("face"), t); }
		expect(ladder.rung()).toBe("A");
		a.lostNow = true;
		const calls = a.calls;
		t += S / 15;
		const res = ladder.detectForVideo(pic("face"), t);
		expect(a.calls).toBe(calls);
		expect(ladder.rung()).toBe("Z");
		expect(res.faceLandmarks.length).toBe(1);
		expect(ladder.faceKnown()).toBe(false);
		expect(ladder.selfCheck().rungs[0].dropped).toBe("context lost");
	});
});

// S1d K25 (2026-11-19, c-nowebgl-ch of S1c): an asynchronous rung asked less often than its keep time is still the face. The
// frame source asks the ladder only every few frames (landmark reuse: up to 5 frames or 300 ms with a still face; the governor's
// finder every Nth frame), so an answer to the previous ask is always one ask interval old. Red before: B answered every ask
// (30 ms runs) and the ladder fell to Z for the whole session on a fast no-WebGL Chromium, the face never known.
describe("K25 an asynchronous rung asked at any interval", () => {
	for (const every of [67, 333, 2000, 4000]) {
		it(`asked every ${every} ms, answering in 30 ms: B answers every ask after the first`, () => {
			let t = 0;
			const ladder = new FinderLadder([{ name: "B", load: () => asyncFinder(() => t, 30) }], { now: () => t, assumeFace: true });
			const by: string[] = [];
			for (let i = 0; i < 12; i++) {
				t = 1000 + i * every;
				ladder.detectForVideo(img, t);
				by.push(ladder.rung());
			}
			expect(by.slice(1)).toEqual(Array(11).fill("B"));
			expect(ladder.faceKnown()).toBe(true);
		});
	}
	it("a rung whose newest answer is older than the ask before the last is not fresh (stuck: Z, then dropped silent)", () => {
		let t = 0;
		let answers = true;
		const inner = asyncFinder(() => t, 30);
		const f: LadderFinder = { detectForVideo: (i, ts) => (answers ? inner.detectForVideo(i, ts) : { faceLandmarks: [] }), latestAnswer: () => inner.latestAnswer!() };
		const ladder = new FinderLadder([{ name: "B", load: () => f }], { now: () => t, assumeFace: true });
		for (let i = 0; i < 4; i++) { t = 1000 + i * 333; ladder.detectForVideo(img, t); }
		expect(ladder.rung()).toBe("B");
		answers = false;
		t += 333; ladder.detectForVideo(img, t);
		t += 333; ladder.detectForVideo(img, t);
		expect(ladder.rung()).toBe("Z");
		t += LADDER_SILENT_MS; ladder.detectForVideo(img, t);
		expect(ladder.selfCheck().rungs[0].dropped).toMatch(/no answer/);
	});
});
