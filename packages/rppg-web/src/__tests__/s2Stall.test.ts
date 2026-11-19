import { CameraAliveMeter, CAMERA_STALL_MS } from "../displayTick";
// The page's status rule for the camera (rppg-demo-sandbox src/status.ts line 42): "Camera stopped" exactly when the meter is not alive.
const statusLine = (states: string[]): string[] => states.map((s) => (s !== "alive" ? "Camera stopped. Keep this tab in front, or reload" : ""));

// S2-SPEC F19 known answers K52, K53: the meter's stall clock runs only while the page thread was awake to count frames.
function rig() {
	let frames = 0;
	const m = new CameraAliveMeter({ getVideoPlaybackQuality: () => ({ totalVideoFrames: frames }) }, () => ({ readyState: "live", muted: false }), () => false);
	return { m, frame: () => (frames += 1) };
}

describe("S2 F19: a stall is counted only while the page thread was awake", () => {
	it("K52: frames every 66 ms, the thread blocked 27 s, then frames again: never 'stalled'", () => {
		const x = rig();
		const states: string[] = [];
		let t = 0;
		for (; t < 5000; t += 66) {
			x.frame();
			if (t % 264 === 0) states.push(x.m.state(t));
		}
		// blocked: the camera delivers, but no callback and no view runs on the page thread
		const blockEnd = t + 27_000;
		t = blockEnd;
		states.push(x.m.state(t)); // the first view after the block, before the queued frame callbacks have run
		for (let k = 0; k < 60; k++, t += 66) {
			x.frame();
			if (k % 4 === 0) states.push(x.m.state(t));
		}
		expect(states.filter((s) => s !== "alive")).toEqual([]);
		expect(statusLine(states)).not.toContain("Camera stopped");
	});
	it("K53: views on time and no frame for 2.0 s: 'stalled' at 2.0 s", () => {
		const x = rig();
		let t = 0;
		for (; t < 3000; t += 66) {
			x.frame();
			x.m.state(t);
		}
		const last = t - 66;
		let stalledAt: number | null = null;
		for (; t < last + 4000; t += 250) if (x.m.state(t) === "stalled" && stalledAt == null) stalledAt = t;
		expect(stalledAt).not.toBeNull();
		expect(stalledAt! - last).toBeGreaterThan(CAMERA_STALL_MS);
		expect(stalledAt! - last).toBeLessThanOrEqual(CAMERA_STALL_MS + 250);
	});
	it("K53b: views every 600 ms (a starved timer) and no frame: still 'stalled' within 3 s of awake views", () => {
		const x = rig();
		let t = 0;
		for (; t < 3000; t += 66) {
			x.frame();
			x.m.state(t);
		}
		const last = t - 66;
		let stalledAt: number | null = null;
		for (; t < last + 10_000; t += 600) if (x.m.state(t) === "stalled" && stalledAt == null) stalledAt = t;
		expect(stalledAt).not.toBeNull();
		expect(stalledAt! - last).toBeLessThanOrEqual(3600);
	});
});
