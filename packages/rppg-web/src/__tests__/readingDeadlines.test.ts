// The two reading deadlines, on every device kind, on what the library reports:
//   1. a first number by READING_FIRST_DEADLINE_MS (30 s) of face time;
//   2. after it, a new or re-committed number within every READING_GAP_DEADLINE_MS (60 s) of face time while a face is
//      in view, to the end of the run.
// A change may make a number later, steadier or different; it may not miss either deadline. The deadlines are fixed
// here as literals, not read from pulseDisplay.ts, so a change to the display's constants cannot move the bar with it.
//
// What runs: the pulse check with each kind's rules (kindDefaults) and the display with each kind's options and level
// cuts (kindDefaults display plus levelCuts, as the README's "Per device kind" section wires it), joined the way a page
// joins them: every read, the session's reading (PulseCheck.readingWith, as RppgSession.getMetrics reports it) goes to
// PulseDisplay.push as the number, its tier and the best estimate, and PulseDisplay.view is read with the session's face
// in view flag (Metrics.faceInView: false once no face has been found for FACE_GONE_RESET_MS).
// What does not run here: the WASM engine (its rate is passed as null, the case with the least to show), the camera, the
// face finder and the page's own code (its return gate after a hidden page, its rendering). See the deadline NOTES.
import { FACE_GONE_RESET_MS } from "../demoRunner";
import { DISPLAY_BY_KIND, type DeviceClass, deviceKindName, kindDefaults, LEVEL_CUTS_BY_KIND } from "../kindDefaults";
import { PulseCheck } from "../pulseCheck";
import { PulseDisplay, type PulseDisplayView } from "../pulseDisplay";

const READING_FIRST_DEADLINE_MS = 30_000;
const READING_GAP_DEADLINE_MS = 60_000;

/** One device per kind the package lists (DISPLAY_BY_KIND); the test fails when a kind is added without one here. */
const DEVICES: Record<string, { deviceClass: DeviceClass; browser: string }> = {
	"windows-chromium": { deviceClass: "windows", browser: "chrome" },
	"windows-firefox": { deviceClass: "windows", browser: "firefox" },
	"android-chromium": { deviceClass: "android", browser: "chrome" },
	"android-firefox": { deviceClass: "android", browser: "firefox" },
	"iphone-webkit": { deviceClass: "iphone", browser: "safari" },
	"ipad-webkit": { deviceClass: "ipad", browser: "safari" },
	"mac-chromium": { deviceClass: "mac", browser: "chrome" },
	"mac-safari": { deviceClass: "mac", browser: "safari" },
	"mac-firefox": { deviceClass: "mac", browser: "firefox" },
	other: { deviceClass: "other", browser: "unknown" },
};
const KINDS = Object.keys(DISPLAY_BY_KIND);

type Series = {
	name: string;
	/** Seconds of wall time the run lasts. */
	durS: number;
	/** The pulse rate at second s, bpm. */
	bpm: (s: number) => number;
	/** Pulse amplitude and camera noise on the green channel (the 0 to 1 scale the check reads). */
	amp: number;
	noise: number;
	/** Whether the face is found at second s. */
	face: (s: number) => boolean;
};

const always = () => true;
const lostAt = (spans: [number, number][]) => (s: number) => !spans.some(([a, b]) => s >= a && s < b);
const SERIES: Series[] = [
	{ name: "clean 72 bpm", durS: 150, bpm: () => 72, amp: 0.004, noise: 0.004, face: always },
	{ name: "weak, noisy pulse", durS: 150, bpm: (s) => 66 + 2 * Math.sin(s / 7), amp: 0.0015, noise: 0.012, face: always },
	{ name: "no pulse, flat with camera noise", durS: 150, bpm: () => 72, amp: 0, noise: 0.004, face: always },
	{ name: "slow 38 bpm", durS: 150, bpm: () => 38, amp: 0.004, noise: 0.004, face: always },
	// Two 5 s face losses: one before the first number is due, one after it.
	{ name: "clean 72 bpm with 5 s face losses", durS: 160, bpm: () => 72, amp: 0.004, noise: 0.004, face: lostAt([[12, 17], [80, 85]]) },
];

const FPS = 30;
/** The page's read interval (setInterval of syncFromSession). */
const READ_MS = 400;

type Run = { firstFaceMs: number | null; gaps: number[]; tailMs: number; faceMs: number; events: number; libFirstFaceMs: number | null };

function hasNumber(v: PulseDisplayView): v is Extract<PulseDisplayView, { bpm: number }> {
	return v.kind !== "measuring" && Number.isFinite((v as { bpm?: number }).bpm);
}

/** One run of a series on one kind: the face time at the first number and the face time between numbers after it. */
function run(kind: string, series: Series): Run {
	const dev = DEVICES[kind];
	const kd = kindDefaults({ ...dev, kind: deviceKindName(dev.deviceClass, dev.browser) });
	let wall = 1_700_000_000_000;
	const check = new PulseCheck({ rules: kd.rules, now: () => wall });
	const display = new PulseDisplay({ ...kd.display, levelCuts: kd.levelCuts });
	let seed = 12345;
	const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
	let phase = 0;
	let lostSince: number | null = null;
	let nextRead = 0;
	let prevRead: number | null = null;
	let faceMs = 0;
	let firstFaceMs: number | null = null;
	let libFirstFaceMs: number | null = null;
	let lastEventFaceMs: number | null = null;
	let lastKey: string | null = null;
	const gaps: number[] = [];
	let events = 0;
	const frames = series.durS * FPS;
	for (let i = 0; i < frames; i++) {
		const t = (i * 1000) / FPS;
		const s = t / 1000;
		wall = 1_700_000_000_000 + t;
		phase += (2 * Math.PI * series.bpm(s)) / 60 / FPS;
		if (series.face(s)) {
			lostSince = null;
			const p = Math.sin(phase) * series.amp;
			const region = (k: number) => {
				const q = p * (1 - 0.1 * k) + rnd() * series.noise;
				return { r: 0.6 - q * 0.3, g: 0.4 + q, b: 0.35 - q * 0.2 };
			};
			check.push(t, [region(0), region(1), region(2)]);
		} else {
			lostSince ??= t;
			check.faceLost(t);
		}
		if (t < nextRead) continue;
		nextRead += READ_MS;
		// The session's face flag: no face for FACE_GONE_RESET_MS clears the reading and reads no face.
		const faceInView = lostSince == null || t - lostSince < FACE_GONE_RESET_MS;
		if (faceInView && prevRead != null) faceMs += t - prevRead;
		prevRead = t;
		const rd = faceInView ? check.readingWith(null) : null;
		display.push(t, rd ? rd.bpm : null, rd ? rd.tier : null, rd ? rd.bpm : null, rd ? (rd.source ?? null) : null);
		const v = display.view(t, faceInView);
		if (!faceInView || !hasNumber(v)) continue;
		const key = `${(v as { atMs?: number }).atMs}|${v.bpm}`;
		if (key === lastKey) continue;
		lastKey = key;
		events++;
		if (firstFaceMs == null) {
			firstFaceMs = faceMs;
			libFirstFaceMs = display.numberFaceMs();
			// The library's own face clock agrees with this test's within one read.
			expect(Math.abs(libFirstFaceMs - faceMs)).toBeLessThanOrEqual(READ_MS);
		} else if (lastEventFaceMs != null) gaps.push(faceMs - lastEventFaceMs);
		lastEventFaceMs = faceMs;
	}
	return { firstFaceMs, gaps, tailMs: lastEventFaceMs == null ? faceMs : faceMs - lastEventFaceMs, faceMs, events, libFirstFaceMs };
}

/** Every run's line, printed once at the end (face time, first number, count of numbers, longest gap). */
const LINES: string[] = [];
afterAll(() => console.log(LINES.map((l) => `DEADLINE ${l}`).join("\n")));

describe("the kind list", () => {
	it("every kind the package lists has a device here, and each device reads as its kind", () => {
		expect([...KINDS].sort()).toEqual(Object.keys(DEVICES).sort());
		expect([...Object.keys(LEVEL_CUTS_BY_KIND)].sort()).toEqual([...KINDS].sort());
		for (const k of KINDS) expect(deviceKindName(DEVICES[k].deviceClass, DEVICES[k].browser)).toBe(k);
	});
});

describe.each(KINDS)("reading deadlines on %s", (kind) => {
	it.each(SERIES.map((s) => [s.name, s] as const))("%s: a first number by 30 s of face time, then one within every 60 s", (_name, series) => {
		const r = run(kind, series);
		const worstGap = Math.max(0, ...r.gaps, r.tailMs);
		// One line per run, so a failing kind prints its numbers.
		const line = `${kind} | ${series.name} | face ${(r.faceMs / 1000).toFixed(1)} s | first ${r.firstFaceMs == null ? "none" : (r.firstFaceMs / 1000).toFixed(1)} s | numbers ${r.events} | longest gap ${(worstGap / 1000).toFixed(1)} s`;
		LINES.push(line);
		expect({ line, first: r.firstFaceMs != null && r.firstFaceMs <= READING_FIRST_DEADLINE_MS }).toEqual({ line, first: true });
		expect({ line, gap: worstGap <= READING_GAP_DEADLINE_MS }).toEqual({ line, gap: true });
		// The run is long enough to need the 60 s rule at least once after the first number.
		expect(r.faceMs - (r.firstFaceMs ?? 0)).toBeGreaterThan(READING_GAP_DEADLINE_MS);
	}, 120_000);
});
