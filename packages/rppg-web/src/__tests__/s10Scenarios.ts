// S10 (SPEC-S10 4, 2026-11-20): the S5 loop scenarios K73 to K76 as functions, run on the loopFake thread with or without the engine's
// priority task (scheduler.postTask). s10Loop.test.ts compares them, frame for frame, with the answers 3911a58 gave (its variant
// "V1" without the task, "V2" with it; fixtures/s10-3911a58.json, captured by running these functions on 3911a58 before F33).
import { Thread, loopModule, faceSourceRun } from "./loopFake";

export type ScenarioOut = { taken: number[]; pulled: number; delivered: number; timers: number; tasks: number };

const out = (r: Awaited<ReturnType<typeof faceSourceRun>>): ScenarioOut => {
	const lc = (r.loop ?? {}) as Record<string, number>;
	return { taken: r.takenAt.map((t) => Math.round(t * 1000) / 1000), pulled: lc.pulled ?? 0, delivered: lc.delivered ?? 0, timers: r.timers, tasks: r.tasks };
};

/** K73 to K75's face-source runs: name -> its output. */
export async function faceScenarios(postTask: boolean): Promise<Record<string, ScenarioOut>> {
	const o: Record<string, ScenarioOut> = {};
	o.K73 = out(await faceSourceRun(66, 10_000, 300, 0, { fillerMs: 500, postTask }));
	o["K74 w8"] = out(await faceSourceRun(33, 4_950, 8, 0, { postTask }));
	for (const w of [14, 15, 16]) o[`K74 w${w} u6`] = out(await faceSourceRun(33, 4_950, w, 6, { postTask }));
	o["K75 w50"] = out(await faceSourceRun(33, 3_000, 50, 0, { postTask }));
	o["K75 w10"] = out(await faceSourceRun(33, 3_000, 10, 0, { postTask }));
	return o;
}

/** K76's pull identity on a loop of its own: every delivered frame's meta, the requests made and the loop's pulled count. */
export function k76(postTask: boolean): { got: Record<string, unknown>[]; requests: number[]; pulled: number } {
	const fl = loopModule()!;
	const th2 = new Thread();
	let pending: ((n: number, m: Record<string, number>) => void) | null = null;
	const vid = {
		total: 0,
		currentTime: 0,
		readyState: 4,
		requests: 0,
		requestVideoFrameCallback(cb: (n: number, m: Record<string, number>) => void) {
			vid.requests += 1;
			pending = cb;
			return vid.requests;
		},
		getVideoPlaybackQuality: () => ({ totalVideoFrames: vid.total }),
	};
	const l2 = fl.frameLoopFor(vid, th2.deps({ postTask }));
	const got: Record<string, unknown>[] = [];
	const requests: number[] = [];
	let nextAt = -Infinity;
	l2.setTaker({ nextAtMs: () => nextAt, frame: (_n: number, m: Record<string, unknown> | null) => (got.push({ ...(m ?? {}) }), true) });
	const callbackFrame = (t: number) => {
		th2.run(t);
		vid.total += 1;
		vid.currentTime = t / 1000;
		const cb = pending;
		pending = null;
		cb?.(t, { presentedFrames: vid.total, mediaTime: t / 1000 });
	};
	callbackFrame(0);
	callbackFrame(33);
	nextAt = 33 + 500;
	callbackFrame(66);
	requests.push(vid.requests);
	th2.run(66 + 500 + 1);
	requests.push(vid.requests);
	nextAt = 700;
	callbackFrame(600);
	vid.total += 1;
	vid.currentTime = 0.633;
	th2.run(701);
	requests.push(vid.requests);
	return { got, requests, pulled: (l2.check() as Record<string, number>).pulled };
}
