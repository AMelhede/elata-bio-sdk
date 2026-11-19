/**
 * S1c-SPEC F4, the analysis governor (SPEC-UNIVERSAL G5): one thread paints the screen, runs the display's tick and runs the
 * analysis. When one frame's work W is longer than the frame period, frames queue back to back and the screen's turn does
 * not come (431 ms a finder answer against a 67 ms frame period in u-t20; reads 4.5 to 64.7 s apart in the slow cells).
 * Every browser has this one thread, so the rule holds on every device; it reads only the measured work, no device constant.
 *
 * Share: after a frame's work of W ms the next frame is taken no sooner than W ms after that work ended (the analysis takes
 * at most half of the thread). Length: when the median W of the last GOVERNOR_WINDOW taken frames is over GOVERNOR_SHED_MS,
 * shed one rung, in order: the finder every 2nd, 4th, 8th, 16th, 32nd taken frame (the frames between keep the last box),
 * analysis width 320, then 160, then rung Z (no finder call: the kept box). One rung back up after GOVERNOR_UP_AFTER_MS with
 * the median W under GOVERNOR_UP_MS. Every step is logged (time, rung, W) for the self-check.
 *
 * Long-term mechanism: the analysis takes at most half of the thread (built) and no single piece of work is longer than
 * half a tick (not built: one finder call is still one piece of work). Named debt: slowSwitch.ts and the page's HD-too-heavy watch are older
 * triggers on the same mechanism, not yet folded in (S1c-SPEC M4; expiry 2026-12-10, when the page's own HD watch is
 * replaced by this governor's width rungs or the gate shows it does nothing). Tested in governor.test.ts.
 */

export const GOVERNOR_SHED_MS = 125;
export const GOVERNOR_UP_MS = 40;
export const GOVERNOR_UP_AFTER_MS = 30_000;
export const GOVERNOR_WINDOW = 5;

export type GovernorRung = { name: string; finderEvery: number; width: number | null; assumed: boolean };

/** Rung 0 is the session as configured; each rung after it is one shed. The ceiling test holds the sheds at 8. */
export const GOVERNOR_RUNGS: readonly GovernorRung[] = [
	{ name: "full", finderEvery: 1, width: null, assumed: false },
	{ name: "finder/2", finderEvery: 2, width: null, assumed: false },
	{ name: "finder/4", finderEvery: 4, width: null, assumed: false },
	{ name: "finder/8", finderEvery: 8, width: null, assumed: false },
	{ name: "finder/16", finderEvery: 16, width: null, assumed: false },
	{ name: "finder/32", finderEvery: 32, width: null, assumed: false },
	{ name: "width 320", finderEvery: 32, width: 320, assumed: false },
	{ name: "width 160", finderEvery: 32, width: 160, assumed: false },
	{ name: "Z", finderEvery: Infinity, width: 160, assumed: true },
];

export type GovernorPlan = { finder: boolean; width: number | null; assumed: boolean };
export type GovernorStep = { atMs: number; rung: string; wMs: number };
export type GovernorCheck = { rung: string; level: number; medianWorkMs: number | null; taken: number; skipped: number; log: GovernorStep[] };

const median = (xs: number[]): number | null => {
	if (!xs.length) return null;
	const s = [...xs].sort((a, b) => a - b);
	const m = s.length >> 1;
	return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export class AnalysisGovernor {
	private level = 0;
	private works: number[] = [];
	private nextAtMs = -Infinity;
	private sinceFinder = Infinity;
	private lowSinceMs: number | null = null;
	private taken = 0;
	private skipped = 0;
	readonly log: GovernorStep[] = [];

	/** Whether a frame offered at `nowMs` is taken (the share rule); a taken frame's plan comes from plan(). */
	take(nowMs: number): boolean {
		if (nowMs < this.nextAtMs) {
			this.skipped += 1;
			return false;
		}
		this.taken += 1;
		return true;
	}

	/** The taken frame's plan: whether the finder runs on it, the analysis width cap, and rung Z. */
	plan(): GovernorPlan {
		const r = GOVERNOR_RUNGS[this.level];
		const finder = !r.assumed && this.sinceFinder + 1 >= r.finderEvery;
		if (finder) this.sinceFinder = 0;
		else this.sinceFinder += 1;
		return { finder, width: r.width, assumed: r.assumed };
	}

	/** The taken frame's work ran from `startMs` to `endMs`: the share rule and the rung follow. */
	done(startMs: number, endMs: number): void {
		const w = Math.max(0, endMs - startMs);
		this.nextAtMs = endMs + w;
		this.works.push(w);
		if (this.works.length > GOVERNOR_WINDOW) this.works.shift();
		if (this.works.length < GOVERNOR_WINDOW) return;
		const m = median(this.works) as number;
		if (m > GOVERNOR_SHED_MS) {
			this.lowSinceMs = null;
			if (this.level < GOVERNOR_RUNGS.length - 1) this.move(this.level + 1, endMs, m);
			return;
		}
		if (m < GOVERNOR_UP_MS && this.level > 0) {
			this.lowSinceMs ??= endMs;
			if (endMs - this.lowSinceMs >= GOVERNOR_UP_AFTER_MS) {
				this.move(this.level - 1, endMs, m);
				this.lowSinceMs = endMs;
			}
		} else this.lowSinceMs = null;
	}

	private move(level: number, atMs: number, w: number): void {
		this.level = level;
		// A new rung is judged on its own frames.
		this.works = [];
		this.sinceFinder = Infinity;
		if (this.log.length < 100) this.log.push({ atMs: Math.round(atMs), rung: GOVERNOR_RUNGS[level].name, wMs: Math.round(w) });
	}

	rung(): number {
		return this.level;
	}

	check(): GovernorCheck {
		return { rung: GOVERNOR_RUNGS[this.level].name, level: this.level, medianWorkMs: median(this.works), taken: this.taken, skipped: this.skipped, log: [...this.log] };
	}
}
