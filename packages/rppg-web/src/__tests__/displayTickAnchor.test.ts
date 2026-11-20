import * as tickModule from "../displayTick";
import { DISPLAY_TICK_MS, startDisplayTick } from "../displayTick";
import type { PulseDisplay } from "../pulseDisplay";

// SHIP4 F32 known answers K145 to K149 (DECISION-11): the regular view tick is a schedule anchored on its due time, not a delay
// after the last run. Lateness under half an interval is absorbed; a thread late by more keeps the old chained period. Fake clock:
// a timer set for ms runs at (set time + ms + late(k)), the k-th regular callback's lateness; nothing forces an early tick.

const S = 1000;
/** A display with nothing due (dueInMs null): only the regular tick runs. */
const idle = { view: () => ({ kind: "measuring" }), dueInMs: () => null } as unknown as PulseDisplay;

function run(ms: number, late: (k: number) => number) {
	let clock = 0;
	let k = 0;
	const timers: { at: number; fn: () => void }[] = [];
	const views: number[] = [];
	const tick = startDisplayTick({
		display: idle, camera: () => "alive", face: () => true,
		onView: (_v, t) => views.push(t), now: () => clock,
		setTimer: (fn, d) => { const e = { at: clock + d + late(k++), fn }; timers.push(e); return e; },
		clearTimer: (h) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); },
	});
	while (timers.length) {
		timers.sort((a, b) => a.at - b.at);
		if (timers[0].at > ms) break;
		const e = timers.shift()!;
		clock = e.at;
		e.fn();
	}
	tick.stop();
	return { views, timer: tick.timerMs() };
}

describe("S10 F32: the anchored view tick", () => {
	it("K145: every callback 20 ms late for 10 s: 40 views (the first at 0 and 39 regular ticks; 11b17cd's chained tick: 38)", () => {
		const { views, timer } = run(10 * S, () => 20);
		expect(views.length).toBe(40);
		expect(timer.maxMs).toBe(DISPLAY_TICK_MS + 20); // only the first period carries the lateness
		expect(timer.lastMs).toBe(DISPLAY_TICK_MS);
	});
	it("K146: every callback 200 ms late (over half an interval): the chained period, view for view (0, 450, 900, ...)", () => {
		const { views } = run(10 * S, () => 200);
		const chained = Array.from({ length: Math.floor((10 * S) / 450) + 1 }, (_, i) => i * 450);
		expect(views).toEqual(chained);
	});
	it("K147: one 1 s stall, then on time: no catch-up burst, no two views closer than 125 ms after it", () => {
		const { views } = run(10 * S, (k) => (k === 3 ? 1000 : 0));
		const gaps = views.slice(1).map((t, i) => t - views[i]);
		expect(Math.max(...gaps)).toBe(DISPLAY_TICK_MS + 1000);
		const after = views.findIndex((t, i) => i > 0 && t - views[i - 1] > 1000);
		expect(Math.min(...gaps.slice(after))).toBeGreaterThanOrEqual(DISPLAY_TICK_MS / 2);
	});
	it("K149: ceiling, the module's exports are unchanged (no constant added)", () => {
		expect(Object.keys(tickModule).sort()).toEqual(
			["CAMERA_STALL_MS", "CameraAliveMeter", "DEADLINE_UNREAD_MS", "DISPLAY_TICK_MS", "METER_LATE_MS", "TICK_LONG_MS", "VOUCH_FRAME_EVERY_MS", "startDisplayTick"],
		);
		expect([tickModule.DISPLAY_TICK_MS, tickModule.CAMERA_STALL_MS, tickModule.METER_LATE_MS, tickModule.VOUCH_FRAME_EVERY_MS, tickModule.DEADLINE_UNREAD_MS, tickModule.TICK_LONG_MS]).toEqual([250, 2000, 500, 2000, 2000, 500]);
	});
});
