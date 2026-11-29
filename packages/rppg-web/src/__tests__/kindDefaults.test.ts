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
jest.mock("../mediaPipeFrameSource", () => ({
	MediaPipeFrameSource: jest.fn().mockImplementation(function MediaPipeFrameSource(this: any) {
		this.onFrame = null;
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
	DISPLAY_BY_KIND,
	DISPLAY_SMOOTH,
	DISPLAY_TODAY,
	agreeingOffByDefault,
	deviceKindName,
	displaySmoothByDefault,
	kindDefaults,
	kindDisplayOptions,
	kindPulseCheckRules,
	landmarkEveryOtherByDefault,
	localSpreadByDefault,
	resolveDeviceKind,
	screenLightOffByDefault,
	trackerByDefault,
	trackerFirstNumberByDefault,
	withholdingByDefault,
	type DeviceClass,
} from "../kindDefaults";
import { PULSE_CHECK_RULE_NAMES, resolvePulseCheckRules } from "../pulseCheck";
import * as KIND_DEFAULTS from "../kindDefaults";

/** The per-kind switches: every exported function of kindDefaults named ...ByDefault. */
const PER_KIND_SWITCHES = Object.keys(KIND_DEFAULTS).filter((k) => k.endsWith("ByDefault"));
import { PULSE_DISPLAY_BAND_BPM, PULSE_DISPLAY_MEDIAN_MS, PULSE_DISPLAY_RECOMMENDED, PulseDisplay } from "../pulseDisplay";
import { createRppgSession } from "../rppgSession";

// Known answer: per device kind (10 kinds and 8 corner cases of the same detection), the kind, the browser, every one
// of the rules, the landmark reuse and the display.
type Case = {
	name: string;
	ua: string;
	env: { max_touch_points?: number; browser?: string };
	kind: string;
	browser: string;
	landmarkEveryOther: boolean;
	rules: Record<string, boolean>;
	display: Record<string, number>;
};
// Jest provides require; this package's tests carry no Node type declarations.
declare const require: (id: string) => unknown;
const fixture = require("./fixtures/kind-table.json") as { cases: Case[] };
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

describe("the per-kind table", () => {
	it("holds the 10 kinds and the corner cases, each with every rule", () => {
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
	it.each(fixture.cases.map((c) => [c.name, c] as const))("%s: kind, browser, every resolved rule and the display", (_n, c) => {
		const d = libOf(c);
		expect(d.kind).toBe(c.kind);
		expect(d.browser).toBe(c.browser);
		// trackerFirstNumber (not in the page's rule set) is named only on the kinds it is on for, and absent, key and all, on
		// every other kind.
		const { trackerFirstNumber, ...resolved } = resolvePulseCheckRules(d.rules);
		expect(trackerFirstNumber).toBe(trackerFirstNumberByDefault(d.deviceClass, d.browser) ? true : undefined);
		if (!trackerFirstNumberByDefault(d.deviceClass, d.browser)) expect("trackerFirstNumber" in d.rules).toBe(false);
		expect(sorted(resolved)).toEqual(sorted(c.rules));
		expect(d.landmarkEveryOther).toBe(c.landmarkEveryOther);
		// followTracker (rule trackerFirstNumber's display half) is named only where that rule is on, and absent elsewhere.
		const { followTracker, ...display } = d.display;
		expect(followTracker).toBe(trackerFirstNumberByDefault(d.deviceClass, d.browser) ? true : undefined);
		expect(sorted(display)).toEqual(sorted(c.display));
	});
	it("can fail: one rule turned on for a kind that does not have it shows in the comparison", () => {
		const c = fixture.cases.find((x) => x.kind === "android-chromium")!;
		const d = libOf(c);
		expect(sorted(resolvePulseCheckRules({ ...d.rules, tracker: true }))).not.toEqual(sorted(c.rules));
	});
	it("names every rule for every kind", () => {
		// A kind with trackerFirstNumber off (it is named only where on): every rule of PULSE_CHECK_RULE_NAMES, and nothing else.
		const r = kindPulseCheckRules({ deviceClass: "android", browser: "firefox" });
		expect(Object.keys(r).sort()).toEqual([...PULSE_CHECK_RULE_NAMES].sort());
		const on = kindPulseCheckRules({ deviceClass: "android", browser: "chrome" });
		expect(Object.keys(on).sort()).toEqual([...PULSE_CHECK_RULE_NAMES, "trackerFirstNumber"].sort());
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

const BROWSER: Record<string, string> = { chromium: "chrome", firefox: "firefox", safari: "safari", webkit: "safari" };
const KINDS: [DeviceClass, string[]][] = [
	["windows", ["chromium", "firefox"]],
	["android", ["chromium", "firefox"]],
	["iphone", ["webkit"]],
	["ipad", ["webkit"]],
	["mac", ["chromium", "safari", "firefox"]],
	["other", ["chromium", "firefox"]],
];
const onKinds = (on: (c: DeviceClass, b: string) => boolean) =>
	[...new Set(KINDS.flatMap(([c, es]) => es.filter((e) => on(c, BROWSER[e])).map((e) => deviceKindName(c, BROWSER[e]))))].sort();

describe("the per-kind switches", () => {
	it("each is on for exactly its kinds", () => {
		expect(onKinds(trackerByDefault)).toEqual(["iphone-webkit", "windows-chromium"]);
		expect(onKinds(localSpreadByDefault)).toEqual(["iphone-webkit", "windows-chromium"]);
		expect(onKinds(agreeingOffByDefault)).toEqual(["mac-safari", "windows-firefox"]);
		expect(onKinds(screenLightOffByDefault)).toEqual(["iphone-webkit", "windows-chromium"]);
		expect(onKinds((c, b) => displaySmoothByDefault(deviceKindName(c, b)))).toEqual(["android-chromium", "windows-chromium"]);
		expect(onKinds((c) => !landmarkEveryOtherByDefault(c))).toEqual(["mac-chromium", "mac-firefox", "mac-safari"]);
		expect(onKinds(withholdingByDefault)).toEqual(["android-firefox", "ipad-webkit", "mac-chromium", "mac-firefox", "other"]);
		expect(onKinds(trackerFirstNumberByDefault)).toEqual(["android-chromium", "mac-chromium", "windows-chromium"]);
	});
	// A count that only grows has a ceiling: eight per-kind switches; a ninth fails until raised here on purpose. Raised from
	// seven to eight on purpose 2026-11-28: trackerFirstNumberByDefault (PATCH, named debt, expires with 1.1.0), Windows
	// Chromium only.
	it("the table holds at most eight per-kind switches", () => {
		expect(PER_KIND_SWITCHES.length).toBeLessThanOrEqual(8);
		expect(PER_KIND_SWITCHES.length).toBeGreaterThanOrEqual(8);
	});
});

const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const IPAD = "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const faceMesh = { detectForVideo: () => ({ faceLandmarks: [] }) } as any;
const make = (o: Record<string, unknown>) => createRppgSession({ video: document.createElement("video"), faceMesh, autoStart: false, ...o });

describe("createRppgSession applies the table", () => {
	it("a Windows Chromium device gets the tracker and localSpread, and screenLight off", async () => {
		const s = await make({ device: { userAgent: WIN, maxTouchPoints: 0, brands: null, braveApi: false } });
		const r = s.getBuildSwitches().pulseCheckRules!;
		expect([r.tracker, r.localSpread, r.screenLight, r.clearWindows]).toEqual([true, true, false, true]);
		expect(s.getKindDefaults()?.kind).toBe("windows-chromium");
		expect(s.getKindDefaults()?.display).toEqual({ ...DISPLAY_SMOOTH, followTracker: true });
	});
	it("an Android Chromium device keeps the streak rules; the reading comes from navigator when no device is given", async () => {
		const a = (await make({ device: { userAgent: ANDROID } })).getBuildSwitches().pulseCheckRules!;
		expect([a.tracker, a.localSpread, a.screenLight]).toEqual([false, false, true]);
		const j = await make({});
		expect(j.getKindDefaults()?.kind).toBe(deviceKindName(resolveDeviceKind().deviceClass, resolveDeviceKind().browser));
	});
	it("an iPad gets the withholding rules, blinkGate only with the face mesh", async () => {
		const withMesh = (await make({ device: { userAgent: IPAD } })).getBuildSwitches().pulseCheckRules!;
		expect([withMesh.blinkGate, withMesh.roomLight, withMesh.lightTaint, withMesh.slowDouble, withMesh.heldFrames]).toEqual([true, true, true, true, true]);
		const noMesh = (await make({ device: { userAgent: IPAD }, faceMesh: "off" })).getBuildSwitches().pulseCheckRules!;
		expect([noMesh.blinkGate, noMesh.roomLight, noMesh.lightTaint, noMesh.slowDouble, noMesh.heldFrames]).toEqual([false, true, true, true, true]);
		const android = (await make({ device: { userAgent: ANDROID } })).getBuildSwitches().pulseCheckRules!;
		expect([android.blinkGate, android.roomLight, android.lightTaint, android.slowDouble, android.heldFrames]).toEqual([false, false, false, false, false]);
	});
	it("with pulseCheck: false there is no check and so no rules, whatever the table", async () => {
		const s = await make({ device: { userAgent: WIN }, pulseCheck: false });
		expect(s.getBuildSwitches().pulseCheckRules).toBeNull();
	});
});
