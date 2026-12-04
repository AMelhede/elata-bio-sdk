import { DISPLAY_SMOOTH, DISPLAY_TODAY } from "../kindDefaults";
import { formatAge, PULSE_DISPLAY_LIVE_MS, PulseDisplay, READING_FORCE_FIRST_MS, READING_FORCE_FIRST_ROOM_MS, READING_FORCE_GAP_MS, READING_HELD_LOW_MS } from "../pulseDisplay";

// The display of a reading with its tier: a higher tier takes the screen at
// once, a lower one waits while the higher is live, a number held past 10 s is low, and no face is the one "measuring".
const S = 1000;

describe("4. tiered pushes", () => {
	it("low first, high at once, a lower tier waits for the live stage to pass, then held numbers age to low", () => {
		const d = new PulseDisplay();
		d.push(8 * S, 72, 1);
		expect(d.view(8 * S)).toEqual({ kind: "live", bpm: 72, tier: 1, level: "low" });
		d.push(20 * S, 80, 5);
		expect(d.view(20 * S)).toEqual({ kind: "live", bpm: 80, tier: 5, level: "high" });
		for (let t = 21; t <= 25; t++) {
			d.push(t * S, 60, 1);
			expect([t, d.view(t * S)]).toEqual([t, { kind: "live", bpm: 80, tier: 5, level: "high" }]);
		}
		expect(PULSE_DISPLAY_LIVE_MS).toBe(5 * S);
		for (let t = 26; t <= 30; t++) d.push(t * S, 60, 1);
		expect(d.view(30 * S)).toEqual({ kind: "live", bpm: 60, tier: 1, level: "low" });
		// A high number held: recent while within 10 s, still high; past READING_HELD_LOW_MS, low with its age.
		const h = new PulseDisplay();
		h.push(30 * S, 80, 5);
		expect(h.view(38 * S)).toEqual({ kind: "recent", bpm: 80, agoS: 8, tier: 5, level: "high" });
		expect(h.view(30 * S + READING_HELD_LOW_MS + S)).toEqual({ kind: "last", bpm: 80, agoS: 11, tier: 5, level: "low" });
	});
	it("no face: measuring with reason noFace; the face back gives the held number with its age", () => {
		const d = new PulseDisplay({ ...DISPLAY_TODAY });
		d.push(20 * S, 80, 5);
		expect(d.view(25 * S, false)).toEqual({ kind: "measuring", reason: "noFace" });
		expect(d.view(32 * S, true)).toEqual({ kind: "recent", bpm: 80, agoS: 12, tier: 5, level: "low" });
	});
	it("the smoothed display starts over at a higher tier too", () => {
		const d = new PulseDisplay({ ...DISPLAY_SMOOTH });
		d.push(8 * S, 60, 1);
		d.push(9 * S, 61, 1);
		d.push(10 * S, 90, 5);
		expect(d.view(10 * S)).toEqual({ kind: "live", bpm: 90, tier: 5, level: "high" });
	});
	it("levelCuts: a kind's calibrated cuts decide the level; setLast readings carry level null", () => {
		const d = new PulseDisplay({ levelCuts: { high: null, medium: 2 } });
		d.setLast({ bpm: 70, atMs: 0 });
		d.push(1, 72, 0);
		d.reset();
		expect(d.view(5 * S)).toEqual({ kind: "last", bpm: 70, agoS: 5, tier: null, level: null });
		d.push(6 * S, 72, 5);
		expect(d.view(6 * S)).toEqual({ kind: "live", bpm: 72, tier: 5, level: "medium" });
		d.push(12 * S, 73, 1);
		expect(d.view(12 * S)).toEqual({ kind: "live", bpm: 73, tier: 1, level: "low" });
	});
});

describe("5. pushes without a tier are today's display", () => {
	it.each([
		["today", DISPLAY_TODAY],
		["smoothed", DISPLAY_SMOOTH],
	])("%s: the same views as an untiered display on the same pushes, with no tier or level field", (_n, opts) => {
		const a = new PulseDisplay({ ...opts });
		const b = new PulseDisplay({ ...opts });
		let x = 7;
		for (let t = 0; t < 120 * S; t += 400) {
			x = (x * 1103515245 + 12345) % 2147483648;
			const bpm = t % 30000 < 20000 ? 60 + (x % 40) / 4 : null;
			a.push(t, bpm);
			b.push(t, bpm, undefined);
			const va = a.view(t);
			expect(b.view(t)).toEqual(va);
			expect("level" in va || "tier" in va || "reason" in va).toBe(false);
		}
	});
});

// The state machine: on when pushes carry the best current estimate.
describe("8. the state machine's forced rules", () => {
	it("first number by 30 s: with a face in view and no reading, the best estimate shows by 30 s (on the last call before it) at the lowest level", () => {
		expect(READING_FORCE_FIRST_MS).toBe(30 * S);
		const d = new PulseDisplay({ levelCuts: { high: 5, medium: 0 } });
		expect(READING_FORCE_FIRST_ROOM_MS).toBe(1 * S);
		for (let t = 0; t < 28.5 * S; t += 500) {
			d.push(t, null, null, t >= 20 * S ? 74 : null);
			expect([t, d.view(t)]).toEqual([t, { kind: "measuring", state: "measuring" }]);
		}
		// Calls every 500 ms, aimed 1 s before 30 s (READING_FORCE_FIRST_ROOM_MS): at 28.5 s the next call would be at 29 s, so the number shows now.
		d.push(28.5 * S, null, null, 75);
		expect(d.view(28.5 * S)).toEqual({ kind: "live", bpm: 75, tier: 0, level: "low", forced: true, state: "live", showAge: false, atMs: 28.5 * S, source: "engine" });
		// A reading of any tier replaces the forced number at once.
		d.push(31 * S, 70, 1, 70);
		expect(d.view(31 * S)).toEqual({ kind: "live", bpm: 70, tier: 1, level: "medium", state: "live", showAge: false, atMs: 31 * S, source: null });
	});
	it("no estimate at all: still measuring after 30 s (never a generic number); no face: no forcing, the timer runs on", () => {
		const d = new PulseDisplay();
		for (let t = 0; t <= 40 * S; t += 1000) d.push(t, null, null, null);
		expect(d.view(40 * S)).toEqual({ kind: "measuring", state: "measuring" });
		const e = new PulseDisplay();
		for (let t = 0; t <= 35 * S; t += 1000) d.push(t, null, null, 80);
		for (let t = 0; t <= 35 * S; t += 1000) e.push(t, null, null, 80);
		expect(e.view(35 * S, false)).toEqual({ kind: "measuring", reason: "noFace", state: "noFace" });
		expect(e.view(35 * S, true)).toMatchObject({ kind: "live", bpm: 80, forced: true, level: "low" });
	});
	it("never over 60 s between new numbers: a held number is replaced by the best estimate at 60 s, lowest level", () => {
		expect(READING_FORCE_GAP_MS).toBe(60 * S);
		const d = new PulseDisplay();
		d.push(10 * S, 72, 5, 72);
		expect(d.view(10 * S)).toEqual({ kind: "live", bpm: 72, tier: 5, level: "high", state: "live", showAge: false, atMs: 10 * S, source: null });
		for (let t = 11 * S; t < 69 * S; t += 1000) d.push(t, null, null, 81);
		expect(d.view(68 * S)).toEqual({ kind: "last", bpm: 72, agoS: 58, tier: 5, level: "low", state: "held", showAge: false, atMs: 10 * S, source: null });
		// Calls every second: at 69 s the next call would be at 70 s, 60 s after the last number, so the new one shows now.
		d.push(69 * S, null, null, 82);
		expect(d.view(69 * S)).toEqual({ kind: "live", bpm: 82, tier: 0, level: "low", forced: true, state: "live", showAge: false, atMs: 69 * S, source: "engine" });
		expect(d.view(72 * S)).toEqual({ kind: "live", bpm: 82, tier: 0, level: "low", forced: true, state: "held", showAge: false, atMs: 69 * S, source: "engine" });
	});
	it("the bounds hold BY 30 s and 60 s of face time at any call rate: 2 fps and 30 fps, steps that miss 30.0, face lost 1.5 s every 10 s", () => {
		// Known answer (a bench that missed at 33 and 63 face-s): the force fired on the first call AFTER the bound, one
		// call late (up to 0.5 s at 2 fps). Now it fires on the last call before: face time at the first number is at most 30 s,
		// and at most 60 s between new numbers, measured on the display's own clock (faceTimeMs).
		for (const stepMs of [470, 33]) for (const blinks of [false, true]) {
			const d = new PulseDisplay();
			const news: number[] = [];
			let at: number | undefined;
			for (let t = 0; t <= 300 * S; t += stepMs) {
				const face = !blinks || t % (10 * S) < 8.5 * S;
				if (face) d.push(t, null, null, 72, "argmax");
				const v = d.view(t, face);
				const a = v.kind === "measuring" ? undefined : v.atMs;
				if (a != null && a !== at) {
					at = a;
					news.push(d.faceTimeMs());
				}
			}
			expect([stepMs, blinks, news[0] <= READING_FORCE_FIRST_MS - READING_FORCE_FIRST_ROOM_MS, news[0] > READING_FORCE_FIRST_MS - READING_FORCE_FIRST_ROOM_MS - 2 * stepMs]).toEqual([stepMs, blinks, true, true]);
			const gaps = news.slice(1).map((x, i) => x - news[i]);
			expect([stepMs, blinks, gaps.length >= 3, Math.max(...gaps) <= READING_FORCE_GAP_MS]).toEqual([stepMs, blinks, true, true]);
		}
	});
	it("the bounds hold at any call jitter: steps alternating 0.3 s and 1.2 s, 2 fps jittered, a 0.1 s then 1.9 s pattern", () => {
		// Known answer (a bench with frame holes: first numbers 30.0 to 30.7 face-s, gaps 60.0 to 60.5): the margin
		// was the LAST step, so a short step before a long one overshot the bound. Now it is 1.5 times the longest of the last 10
		// steps, capped at 5 s: by 30 s and 60 s whatever the jitter, and never before 25 s.
		const patterns: [string, number[]][] = [
			["0.3/1.2", [300, 1200]],
			["2fps jitter", [350, 650, 420, 580, 500, 610, 390]],
			["0.1/1.9", [100, 100, 100, 1900]],
			["1.2/0.3/0.3", [1200, 300, 300]],
		];
		let badAccessor = 0;
		for (const [name, steps] of patterns)
			for (let phase = 0; phase < steps.length; phase++) {
				const d = new PulseDisplay();
				const news: number[] = [];
				let at: number | undefined;
				for (let t = 0, k = phase; t <= 300 * S; t += steps[k++ % steps.length]) {
					d.push(t, null, null, 72, "argmax");
					const v = d.view(t, true);
					const a = v.kind === "measuring" ? undefined : v.atMs;
					if (a != null && a !== at) {
						at = a;
						news.push(d.faceTimeMs());
						if ((d as unknown as { numberFaceMs?: () => number }).numberFaceMs?.() !== d.faceTimeMs()) badAccessor++;
					}
				}
				const gaps = news.slice(1).map((x, i) => x - news[i]);
				expect([name, phase, news[0] <= READING_FORCE_FIRST_MS, news[0] >= READING_FORCE_FIRST_MS - 5 * S]).toEqual([name, phase, true, true]);
				expect([name, phase, gaps.length >= 3, Math.max(...gaps) <= READING_FORCE_GAP_MS, Math.min(...gaps) >= READING_FORCE_GAP_MS - 5 * S]).toEqual([name, phase, true, true, true]);
			}
		// numberFaceMs: the face time at which the newest number went on screen (for a page's record and a strict scorer).
		expect(badAccessor).toBe(0);
	});
	it("no face: the last number of this session with no age label under 60 s; without the best argument nothing is forced (today's display)", () => {
		const d = new PulseDisplay();
		d.push(10 * S, 72, 5, 72);
		expect(d.view(25 * S, false)).toEqual({ kind: "measuring", reason: "noFace", state: "noFace", held: { bpm: 72, atMs: 10 * S, agoS: 15, showAge: false } });
		const p = new PulseDisplay();
		p.push(10 * S, 72, 5);
		for (let t = 11 * S; t <= 80 * S; t += 1000) p.push(t, null, null);
		expect(p.view(80 * S)).toEqual({ kind: "last", bpm: 72, agoS: 70, tier: 5, level: "low" });
	});
	it("case 1: measuring at the start of a new session shows the last stored reading with its age (72, 2 h ago)", () => {
		const d = new PulseDisplay();
		const now = 2 * 3600 * S;
		d.setLast({ bpm: 72, atMs: 0 });
		d.push(now, null, null, null);
		expect(d.view(now)).toEqual({ kind: "last", bpm: 72, agoS: 7200, tier: null, level: null, state: "measuring", showAge: true, ageText: "2 h ago" });
		// A stored reading seconds old still shows its age (someone back within seconds).
		const e = new PulseDisplay();
		e.setLast({ bpm: 72, atMs: 0 });
		e.push(20 * S, null, null, null);
		expect(e.view(20 * S)).toMatchObject({ kind: "last", bpm: 72, state: "measuring", showAge: false });
		// Owner 2026-11-19: age labels only over 60 s, stored or not; the same stored number 2 h old keeps its label.
		const f = new PulseDisplay();
		f.setLast({ bpm: 72, atMs: -2 * 3600 * S });
		f.push(0, null, null, null);
		expect(f.view(0)).toMatchObject({ kind: "last", bpm: 72, state: "measuring", showAge: true, ageText: "2 h ago" });
	});
	it("case 2: no face shows the last number of this session with no label under 60 s, then minutes (75 s is 1 min ago)", () => {
		const d = new PulseDisplay();
		d.push(10 * S, 72, 5, 72);
		expect(d.view(70 * S, false)).toEqual({ kind: "measuring", reason: "noFace", state: "noFace", held: { bpm: 72, atMs: 10 * S, agoS: 60, showAge: true, ageText: "1 min ago" } });
		expect(d.view(30 * S, false)).toMatchObject({ held: { bpm: 72, agoS: 20, showAge: false } });
		expect(d.view(85 * S, false)).toMatchObject({ held: { agoS: 75, ageText: "1 min ago" } });
	});
	it("the age label: seconds under a minute, then whole minutes, hours, days, weeks, months, years", () => {
		const M = 60 * S, H = 60 * M, D = 24 * H;
		expect(
			[0, 20 * S, 59 * S, 60 * S, 75 * S, 119 * S, 59 * M, H, 2 * H + 59 * M, D, 6 * D, 7 * D, 29 * D, 30 * D, 364 * D, 365 * D, 800 * D].map(formatAge),
		).toEqual([
			"0 s ago", "20 s ago", "59 s ago", "1 min ago", "1 min ago", "1 min ago", "59 min ago", "1 h ago", "2 h ago", "1 day ago", "6 days ago", "1 week ago",
			"4 weeks ago", "1 month ago", "12 months ago", "1 year ago", "2 years ago",
		]);
		expect(formatAge(75 * S)).toBe("1 min ago");
	});
});
