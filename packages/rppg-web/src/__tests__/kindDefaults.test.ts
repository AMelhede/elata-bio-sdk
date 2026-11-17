jest.mock("../mediapipeLoader", () => ({
	loadFaceLandmarker: jest.fn(async () => null),
}));
jest.mock("../videoPlayback", () => ({
	ensureVideoPlaying: jest.fn(async () => undefined),
}));
jest.mock("../wasmBackend", () => ({
	loadWasmBackend: jest.fn(async () => ({
		newPipeline: () => ({ push_sample: jest.fn(), get_metrics: jest.fn(() => ({ bpm: 72, confidence: 0.8, signal_quality: 0.7 })), free: jest.fn() }),
	})),
	createUnavailableBackend: jest.fn(() => ({
		newPipeline: () => ({ push_sample: jest.fn(), get_metrics: jest.fn(() => ({ bpm: null, confidence: 0, signal_quality: 0 })), free: jest.fn() }),
	})),
}));
jest.mock("../mediaPipeFaceFrameSource", () => ({
	MediaPipeFaceFrameSource: jest.fn().mockImplementation(function MediaPipeFaceFrameSource(this: any) {
		this.onFrame = null;
		this.asyncFinder = null;
		this.start = jest.fn(async () => {});
		this.stop = jest.fn(async () => {});
	}),
}));
jest.mock("../demoRunner", () => ({
	DemoRunner: jest.fn().mockImplementation(function DemoRunner(this: any) {
		this.start = jest.fn(async () => {});
		this.stop = jest.fn(async () => {});
		this.getDiagnostics = jest.fn(() => ({}));
	}),
}));

import {
	AUDIT_RULES_OFF,
	auditOffByDefault,
	type DeviceClass,
	DISPLAY_BY_KIND,
	DISPLAY_SMOOTH,
	DISPLAY_TODAY,
	KIND_EVIDENCE,
	type KindSwitch,
	MESH_RULE_DEFAULTS,
	UNPROVEN_ON,
	agreeingOffByDefault,
	deviceKindName,
	displaySmoothByDefault,
	fpsCeilingByDefault,
	kindDefaults,
	kindDisplayOptions,
	localSpreadByDefault,
	resolveDeviceKind,
	trackerByDefault,
} from "../kindDefaults";
import { PULSE_CHECK_RULE_NAMES, resolvePulseCheckRules } from "../pulseCheck";
import { PULSE_DISPLAY_BAND_BPM, PULSE_DISPLAY_MEDIAN_MS, PULSE_DISPLAY_RECOMMENDED, PulseDisplay } from "../pulseDisplay";
import { createRppgSession, meshRuleDefaults } from "../rppgSession";

// The per-kind table moved from the testbed page (src/session/hdDevice.ts, displayByKind.ts at page 1049230d) into the
// library in test.69 (testbed DECISIONS.md#kind-table-in-library). Known answer: the fixture is the page's own per-kind
// rules and display, read from the page source at 1049230d by the evidence repo's tools/kindparity.mjs (which reads them
// through tools/pagerules.mjs) for the 10 kinds and 8 corner cases of the same detection. Every rule resolved, every key.

type Case = {
	name: string;
	ua: string;
	env: { max_touch_points?: number; browser?: string };
	kind: string;
	browser: string;
	rules: Record<string, boolean>;
	display: Record<string, number>;
};
// Jest provides require; this package's tests carry no Node type declarations.
declare const require: (id: string) => unknown;
const fixture = require("./fixtures/kind-table-page.json") as { page: string; cases: Case[] };
const sorted = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
const libOf = (c: Case) =>
	kindDefaults(
		resolveDeviceKind({
			userAgent: c.ua,
			maxTouchPoints: c.env.max_touch_points ?? 0,
			brands: null,
			braveApi: false,
			...(c.env.browser ? { browser: c.env.browser } : {}),
		}),
	);

describe("the per-kind table equals the testbed page's at 1049230d", () => {
	it("holds the 10 kinds and the corner cases", () => {
		expect(fixture.page).toBe("1049230d");
		expect(fixture.cases.filter((c) => !c.name.startsWith("extra ")).map((c) => c.kind)).toEqual([
			"windows-chromium",
			"windows-firefox",
			"android-chromium",
			"android-firefox",
			"iphone-webkit",
			"ipad-webkit",
			"mac-chromium",
			"mac-safari",
			"mac-firefox",
			"other",
		]);
		for (const c of fixture.cases) expect(Object.keys(c.rules).sort()).toEqual([...PULSE_CHECK_RULE_NAMES].sort());
	});
	// The page's rules at 1049230d, plus the AUDIT off set on the two kinds the owner turned it on for (2026-11-17,
	// evsave QUEUE.md 987ae9a): every other kind must still equal the page exactly, and those two exactly the page plus the set.
	const pageWithOffSet = (c: Case) => (auditOffByDefault(libOf(c).deviceClass, libOf(c).browser) ? { ...c.rules, ...AUDIT_RULES_OFF } : c.rules);
	it.each(fixture.cases.map((c) => [c.name, c] as const))("%s: kind, browser, every resolved rule and the display", (_n, c) => {
		const d = libOf(c);
		expect(d.kind).toBe(c.kind);
		expect(d.browser).toBe(c.browser);
		// toolboxFilter (off on every kind, not a page rule) is checked off and left out of the page's set.
		const { toolboxFilter, ...resolved } = resolvePulseCheckRules(meshRuleDefaults(d.rules));
		expect(toolboxFilter).toBe("off");
		expect(sorted(resolved)).toEqual(sorted(pageWithOffSet(c)));
		expect(sorted(d.display)).toEqual(sorted(c.display));
	});
	it("can fail: one rule turned on for a kind that does not have it shows in the comparison", () => {
		const c = fixture.cases.find((x) => x.kind === "android-chromium")!;
		const d = libOf(c);
		expect(sorted(resolvePulseCheckRules(meshRuleDefaults({ ...d.rules, tracker: true })))).not.toEqual(sorted(c.rules));
	});
});

describe("the display rows", () => {
	it("today's row is PULSE_DISPLAY_RECOMMENDED with the 5 s median and no hold; the smoothed row only adds the smoother", () => {
		expect(DISPLAY_TODAY).toEqual({ ...PULSE_DISPLAY_RECOMMENDED, medianMs: PULSE_DISPLAY_MEDIAN_MS, hystBpm: 0, smoothS: 0, bandBpm: PULSE_DISPLAY_BAND_BPM });
		expect(DISPLAY_SMOOTH).toEqual({ ...DISPLAY_TODAY, smoothS: 3, bandBpm: 2 });
		expect(Object.keys(DISPLAY_BY_KIND).filter((k) => displaySmoothByDefault(k)).sort()).toEqual(["android-chromium", "windows-chromium"]);
		expect(kindDisplayOptions("windows-unknown")).toEqual(DISPLAY_TODAY);
		expect(() => new PulseDisplay(kindDisplayOptions("windows-chromium"))).not.toThrow();
	});
});

// A device kind is the operating system plus the browser engine. A switch that is on for a kind with no received run on
// that exact kind must be named (UNPROVEN_ON), or this fails: the testbed's tests/kind-evidence.test.ts, moved with the table.
const BROWSER: Record<string, string> = { chromium: "brave", firefox: "firefox", safari: "safari", webkit: "safari" };
const KINDS: [DeviceClass, string[]][] = [
	["windows", ["chromium", "firefox"]],
	["android", ["chromium", "firefox"]],
	["iphone", ["webkit"]],
	["ipad", ["webkit"]],
	["mac", ["chromium", "safari", "firefox"]],
	["other", ["chromium", "firefox"]],
];
const ON: Record<KindSwitch, (c: DeviceClass, b: string) => boolean> = {
	trackerByDefault,
	localSpreadByDefault,
	agreeingOffByDefault,
	fpsCeilingByDefault,
	displaySmoothByDefault: (c, b) => displaySmoothByDefault(deviceKindName(c, b)),
	auditOffByDefault,
};
const onKinds = (fn: KindSwitch) =>
	[...new Set(KINDS.flatMap(([c, es]) => es.filter((e) => ON[fn](c, BROWSER[e])).map((e) => deviceKindName(c, BROWSER[e]))))].sort();

describe("kind evidence", () => {
	it("every kind a switch is on for has a received run listed, or is named as unproven", () => {
		for (const fn of Object.keys(ON) as KindSwitch[])
			for (const kind of onKinds(fn))
				expect([fn, kind, (KIND_EVIDENCE[fn][kind] ?? 0) > 0 || kind in UNPROVEN_ON[fn]]).toEqual([fn, kind, true]);
	});
	it("the tables stay honest: evidence only for kinds that are on, unproven only while on and without a run", () => {
		for (const fn of Object.keys(ON) as KindSwitch[]) {
			const on = new Set(onKinds(fn));
			for (const kind of Object.keys(KIND_EVIDENCE[fn])) expect([fn, kind, on.has(kind)]).toEqual([fn, kind, true]);
			for (const kind of Object.keys(UNPROVEN_ON[fn])) {
				expect([fn, kind, on.has(kind)]).toEqual([fn, kind, true]);
				expect(KIND_EVIDENCE[fn][kind] ?? 0).toBe(0);
			}
		}
	});
	it("the switches are on for exactly the kinds the received files proved", () => {
		expect(onKinds("trackerByDefault")).toEqual(["iphone-webkit", "windows-chromium"]);
		expect(onKinds("localSpreadByDefault")).toEqual(["iphone-webkit", "windows-chromium"]);
		expect(onKinds("agreeingOffByDefault")).toEqual(["mac-safari", "windows-firefox"]);
		expect(onKinds("fpsCeilingByDefault")).toEqual(["android-chromium"]);
		expect(onKinds("displaySmoothByDefault")).toEqual(["android-chromium", "windows-chromium"]);
		expect(onKinds("auditOffByDefault")).toEqual(["iphone-webkit", "windows-chromium"]);
	});
	it("the check can fail: a kind turned on without a run is caught", () => {
		const kind = "mac-chromium";
		expect((KIND_EVIDENCE.trackerByDefault[kind] ?? 0) > 0 || kind in UNPROVEN_ON.trackerByDefault).toBe(false);
	});
	// A count that only grows has a ceiling (owner's rule): six per-kind switches; a seventh fails until raised here on purpose,
	// with its received runs per kind. The pulse check's own rule ceiling is ruleCeiling.test.ts (27, unchanged by the table).
	// Raised from five to six on purpose 2026-11-17: auditOffByDefault, the owner's off set on Windows Chromium (84) and iPhone (9).
	it("the table holds at most six per-kind switches", () => {
		expect(Object.keys(KIND_EVIDENCE).length).toBeLessThanOrEqual(6);
		expect(Object.keys(UNPROVEN_ON).sort()).toEqual(Object.keys(KIND_EVIDENCE).sort());
	});
});

const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const faceMesh = { detectForVideo: () => ({ faceLandmarks: [] }) } as any;
const make = (o: Record<string, unknown>) => createRppgSession({ video: document.createElement("video"), faceMesh, autoStart: false, ...o });

describe("createRppgSession applies the table by default", () => {
	it("a Windows Chromium device gets the tracker, the face patches and localSpread with no rules passed", async () => {
		const s = await make({ device: { userAgent: WIN, maxTouchPoints: 0, brands: null, braveApi: false } });
		const r = s.getBuildSwitches().pulseCheckRules!;
		// blinkGate false: the AUDIT off set is on for Windows Chromium (owner, 2026-11-17).
		expect([r.tracker, r.allPatches, r.localSpread, r.fpsCeiling, r.moreReadings, r.blinkGate]).toEqual([true, true, true, false, true, false]);
		expect(s.getKindDefaults()?.kind).toBe("windows-chromium");
		expect(s.getKindDefaults()?.display).toEqual(DISPLAY_SMOOTH);
	});
	it("an app's explicit rules win over the kind's", async () => {
		const s = await make({ device: { userAgent: WIN }, pulseCheckRules: { tracker: false, blinkGate: false } });
		const r = s.getBuildSwitches().pulseCheckRules!;
		expect([r.tracker, r.allPatches, r.localSpread, r.blinkGate, r.moreReadings]).toEqual([false, true, true, false, true]);
	});
	it("kindDefaults: false runs the plain library defaults (test.68's)", async () => {
		const s = await make({ device: { userAgent: WIN }, kindDefaults: false });
		expect(s.getBuildSwitches().pulseCheckRules).toEqual(resolvePulseCheckRules(MESH_RULE_DEFAULTS));
		expect(s.getKindDefaults()).toBeNull();
	});
	it("an Android Chromium device keeps the streak rules with the frame-rate ceiling; the reading comes from navigator when no device is given", async () => {
		const a = (await make({ device: { userAgent: ANDROID } })).getBuildSwitches().pulseCheckRules!;
		expect([a.tracker, a.allPatches, a.fpsCeiling, a.localSpread]).toEqual([false, false, true, false]);
		const j = await make({});
		expect(j.getKindDefaults()?.kind).toBe(deviceKindName(resolveDeviceKind().deviceClass, resolveDeviceKind().browser));
	});
	it("with pulseCheck: false there is no check and so no rules, whatever the table", async () => {
		const s = await make({ device: { userAgent: WIN }, pulseCheck: false });
		expect(s.getBuildSwitches().pulseCheckRules).toBeNull();
	});
});
