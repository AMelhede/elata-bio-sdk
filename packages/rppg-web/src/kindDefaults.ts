/**
 * The gated setting per device kind: the pulse check's rules and the display each kind gets by default, so every app
 * runs what the received recordings of that kind were scored on, with no rules of its own (test.69).
 *
 * A device kind is the operating system plus the browser engine (Windows Chromium, iPhone WebKit, Mac Safari, ...). A
 * switch reaches only the kinds it was tested on; every other kind keeps the last setting proven on it. Each switch on
 * for a kind carries the count of received sessions of that exact kind that ran it (KIND_EVIDENCE), or a named reason
 * (UNPROVEN_ON); __tests__/kindDefaults.test.ts fails when a kind is on with neither. The table was the testbed page's
 * own per-kind code (its page of 2026-11-14) and moved here unchanged, so the page and the library cannot drift
 * (testbed DECISIONS.md#kind-table-in-library).
 *
 * createRppgSession applies it by default: the kind's rules sit under the app's own `pulseCheckRules` (an app's
 * explicit rule wins), and `kindDefaults: false` turns the table off (the plain library defaults, for A/B runs and the
 * `pulseCheck: false` comparisons). The display is the app's: `new PulseDisplay(kindDisplayOptions())`.
 *
 * Self-contained on purpose: it imports only PulseDisplay's constants, so a replay tool can read the table from a
 * packed build without running a session.
 */
import { type LevelCuts, PULSE_DISPLAY_BAND_BPM, PULSE_DISPLAY_MEDIAN_MS, PULSE_DISPLAY_RECOMMENDED, UNTESTED_LEVEL_CUTS } from "./pulseDisplay";
import type { PulseCheckRules } from "./pulseCheck";
import type { ToolboxFilter } from "./pulseCheckCore";

export type DeviceClass = "windows" | "android" | "iphone" | "mac" | "ipad" | "other";

/** The operating system from the user agent and touch points (an iPad asking for the desktop site reads as a Mac with touch). */
export function deviceClass(userAgent: string, maxTouchPoints: number): DeviceClass {
	const ua = userAgent ?? "";
	if (/\biPhone\b/.test(ua)) return "iphone";
	if (/\biPad\b/.test(ua) || (/\bMacintosh\b/.test(ua) && maxTouchPoints > 1)) return "ipad";
	if (/\bAndroid\b/.test(ua)) return "android";
	if (/\bWindows\b/.test(ua)) return "windows";
	if (/\bMacintosh\b/.test(ua)) return "mac";
	return "other";
}

export type BrowserName =
	| "brave"
	| "edge"
	| "opera"
	| "samsung"
	| "chrome"
	| "chromium"
	| "firefox"
	| "safari"
	| "chrome-ios"
	| "firefox-ios"
	| "ios-in-app"
	| "android-webview"
	| "unknown";

/**
 * The browser, named from what a page can read: the brand list (navigator.userAgentData.brands, Chromium browsers),
 * navigator.brave (that browser only) and the user agent. That browser sends Chrome's user agent, so the agent alone
 * cannot tell them apart. An iPhone app's built-in browser drops "Safari/" from the agent or sends its real build; Android's adds "; wv)".
 */
export function browserName(
	ua: string,
	brands: readonly { brand: string }[] | null | undefined,
	braveApi: boolean,
): BrowserName {
	const b = (brands ?? []).map((x) => x.brand);
	if (braveApi || b.some((x) => x.toLowerCase() === "brave")) return "brave";
	if (/\b(iPhone|iPad|iPod)\b/.test(ua)) {
		if (/CriOS\//.test(ua)) return "chrome-ios";
		if (/FxiOS\//.test(ua)) return "firefox-ios";
		// Safari freezes its build at Mobile/15E148 (WebKit bug 184159); an app's built-in browser sends the real build.
		if (!/Safari\//.test(ua)) return "ios-in-app";
		const build = /Mobile\/(\w+)/.exec(ua)?.[1];
		return build && build !== "15E148" ? "ios-in-app" : "safari";
	}
	if (/; wv\)/.test(ua)) return "android-webview";
	if (b.includes("Microsoft Edge") || /Edg\//.test(ua)) return "edge";
	if (b.includes("Opera") || /OPR\//.test(ua)) return "opera";
	if (/SamsungBrowser\//.test(ua)) return "samsung";
	if (b.includes("Google Chrome")) return "chrome";
	if (/Firefox\//.test(ua)) return "firefox";
	if (/Chrome\//.test(ua)) return "chromium";
	if (/Safari\//.test(ua)) return "safari";
	return "unknown";
}

/** The browser engine behind a browser name: every iOS browser is WebKit; an unknown name stays unknown. */
export type Engine = "chromium" | "firefox" | "webkit" | "unknown";
export function engineOf(cls: DeviceClass, browser?: string): Engine {
	if (cls === "iphone" || cls === "ipad") return "webkit";
	if (browser === "firefox" || browser === "firefox-ios") return "firefox";
	if (browser === "safari" || browser === "chrome-ios" || browser === "ios-in-app") return "webkit";
	if (browser == null || browser === "unknown") return "unknown";
	return "chromium";
}

/** The device kind, system plus engine, in the names KIND_EVIDENCE uses ("other" for every other system). */
export function deviceKindName(cls: DeviceClass, browser?: string): string {
	if (cls === "other") return "other";
	const e = engineOf(cls, browser);
	return `${cls}-${cls === "mac" && e === "webkit" ? "safari" : e}`;
}

/** What the device kind is read from; every field left out is read from `navigator` where there is one. */
export interface DeviceKindInput {
	userAgent?: string;
	maxTouchPoints?: number;
	/** navigator.userAgentData.brands (Chromium browsers). */
	brands?: readonly { brand: string }[] | null;
	/** Whether navigator.brave exists. */
	braveApi?: boolean;
	/** A browser name already read (browserName()), e.g. from a recording; then brands and braveApi are not read. */
	browser?: string;
}

export interface DeviceKind {
	deviceClass: DeviceClass;
	/** browserName() of the device, or the name given. */
	browser: string;
	/** deviceKindName(): "windows-chromium", "iphone-webkit", "mac-safari", ..., "other". */
	kind: string;
}

type NavigatorLike = {
	userAgent?: string;
	maxTouchPoints?: number;
	userAgentData?: { brands?: readonly { brand: string }[] };
	brave?: unknown;
};

/** The device kind of this browser (or of the device described): the same reading the testbed page records per file. */
export function resolveDeviceKind(input: DeviceKindInput = {}): DeviceKind {
	const nav: NavigatorLike =
		typeof navigator === "undefined" ? {} : (navigator as unknown as NavigatorLike);
	const ua = input.userAgent ?? nav.userAgent ?? "";
	const cls = deviceClass(ua, input.maxTouchPoints ?? nav.maxTouchPoints ?? 0);
	const browser =
		input.browser ??
		browserName(
			ua,
			input.brands !== undefined ? input.brands : (nav.userAgentData?.brands ?? null),
			input.braveApi ?? "brave" in nav,
		);
	return { deviceClass: cls, browser, kind: deviceKindName(cls, browser) };
}

/**
 * Rule tracker (the one-model pulse tracker in place of the streak rules): Windows Chromium and iPhone WebKit, the kinds
 * whose received sessions proved it on the displayed number (testbed DECISIONS.md#tracker-per-kind). Android Chromium
 * lost references with it, both Mac kinds lost, Windows Firefox rests on one session, iPad has no file.
 */
export function trackerByDefault(cls: DeviceClass, browser?: string): boolean {
	if (cls === "windows") return browser !== "firefox";
	return cls === "iphone";
}

/**
 * Rule localSpread (the line over its own spread in the 1.5 s around it): Windows Chromium and iPhone WebKit
 * (testbed DECISIONS.md#local-spread, #local-spread-iphone). Mac Chromium showed no gain and a later first number.
 */
export function localSpreadByDefault(cls: DeviceClass, browser?: string): boolean {
	if (cls === "windows") return browser !== "firefox";
	return cls === "iphone";
}

/**
 * The agreeing rules of the streak path (clearWindows, coherentStart, steadyLight) off on Mac Safari and Windows
 * Firefox only (testbed DECISIONS.md#agreeing-off-by-kind). Not on Android nor Mac Chromium; the tracker kinds do not
 * run these rules.
 */
export function agreeingOffByDefault(cls: DeviceClass, browser?: string): boolean {
	const k = deviceKindName(cls, browser);
	return k === "mac-safari" || k === "windows-firefox";
}

/**
 * Rule fpsCeiling (a line above 0.33 of the window's own frame rate is a fold of a faster rate): Android Chromium,
 * where cameras under 9 fps were received (testbed DECISIONS.md#fps-ceiling-android). It changes nothing at 9.1 fps and up.
 */
export function fpsCeilingByDefault(cls: DeviceClass, browser?: string): boolean {
	return cls === "android" && browser !== "firefox";
}

/**
 * The off set (2026-11-17): blinkGate, screenLight, roomLight, lightTaint, slowDouble, heldFrames and fpsCeiling off on
 * Windows Chromium and iPhone WebKit, the two kinds whose received sessions were replayed with the set off. Every other
 * kind keeps the 0.15.0 rules.
 */
export function auditOffByDefault(cls: DeviceClass, browser?: string): boolean {
	const k = deviceKindName(cls, browser);
	return k === "windows-chromium" || k === "iphone-webkit";
}

/**
 * Switch toolboxFilter per device kind (PATCH, named debt, expires 2026-12-10; evidence repo lane/toolbox/engine): rPPG-Toolbox's
 * POS post-filter (pulseCheckCore pulseDetrend). Off on every kind: no kind has a decided engine replay yet. A kind
 * is set here only from its decide.mjs per-kind verdict on received files with references (testbed DECISIONS.md); a replay
 * sets it with the rule override (decide.mjs --rules '{"toolboxFilter":"replace"}').
 */
export const TOOLBOX_FILTER_BY_KIND: Readonly<Record<string, ToolboxFilter>> = Object.freeze({});
export function toolboxFilterByDefault(cls: DeviceClass, browser?: string): ToolboxFilter {
	return TOOLBOX_FILTER_BY_KIND[deviceKindName(cls, browser)] ?? "off";
}

/** The rules the AUDIT off set turns off. */
export const AUDIT_RULES_OFF = Object.freeze({
	blinkGate: false,
	screenLight: false,
	roomLight: false,
	lightTaint: false,
	slowDouble: false,
	heldFrames: false,
	fpsCeiling: false,
} as const);

/** The rules the agreeing switch turns off. */
export const AGREEING_RULES_OFF = Object.freeze({ clearWindows: false, coherentStart: false, steadyLight: false } as const);

/**
 * The rules a session with the face mesh starts from (it gives the blink scores and the forehead's patches): moreReadings
 * with blinkGate. Without the mesh blinkGate would withhold every rate, so both stay off (testbed DECISIONS.md#library-defaults).
 */
export const MESH_RULE_DEFAULTS = Object.freeze({ moreReadings: true, blinkGate: true } as const);

/**
 * The pulse check's rules for a device kind, each named: tracker and the face patches (allPatches) together, localSpread,
 * fpsCeiling, and the agreeing rules where the kind turns them off. Every rule not named keeps its library default.
 */
export function kindPulseCheckRules(device: Pick<DeviceKind, "deviceClass" | "browser">): PulseCheckRules {
	const { deviceClass: c, browser: b } = device;
	const tracker = trackerByDefault(c, b);
	return {
		tracker,
		// The face patches only with the tracker: the kinds that keep the streak rules keep the estimator they ran on.
		allPatches: tracker,
		localSpread: localSpreadByDefault(c, b),
		fpsCeiling: fpsCeilingByDefault(c, b),
		...(agreeingOffByDefault(c, b) ? AGREEING_RULES_OFF : {}),
		...(auditOffByDefault(c, b) ? AUDIT_RULES_OFF : {}),
		// Named only where a kind turns it on, so every kind left off keeps the rule set the page's table was checked on.
		...(toolboxFilterByDefault(c, b) !== "off" ? { toolboxFilter: toolboxFilterByDefault(c, b) } : {}),
	};
}

/** The display options per kind: PulseDisplay's constructor options, every key named. */
export interface KindDisplayOptions {
	recentMs: number;
	follow: number;
	showEveryMs: number;
	medianMs: number;
	hystBpm: number;
	smoothS: number;
	bandBpm: number;
	/** The reading's level cuts for the kind (LEVELS_BY_KIND): kindReadingDisplayOptions adds them; kindDisplayOptions leaves them out. */
	levelCuts?: Readonly<LevelCuts>;
}

/** The recommended display (PULSE_DISPLAY_RECOMMENDED: 60% follow, 5 s refresh, 30 s recent) with the 5 s median and no hold. */
export const DISPLAY_TODAY: Readonly<KindDisplayOptions> = Object.freeze({
	...PULSE_DISPLAY_RECOMMENDED,
	medianMs: PULSE_DISPLAY_MEDIAN_MS,
	hystBpm: 0,
	smoothS: 0,
	bandBpm: PULSE_DISPLAY_BAND_BPM,
});

/**
 * The smoothed display: one smoother of 3 s and a 2 bpm band in place of the 5 s median, the refresh and follow. On for
 * Windows Chromium and Android Chromium, where received sessions showed fewer changes a minute with every reference in
 * the bar unchanged; iPhone, Mac Chromium and Windows Firefox showed more changes and keep DISPLAY_TODAY
 * (testbed DECISIONS.md#display-smooth).
 */
export const DISPLAY_SMOOTH: Readonly<KindDisplayOptions> = Object.freeze({ ...DISPLAY_TODAY, smoothS: 3, bandBpm: 2 });

/** Every device kind's display; a kind not listed gets DISPLAY_TODAY. */
export const DISPLAY_BY_KIND: Readonly<Record<string, Readonly<KindDisplayOptions>>> = Object.freeze({
	"windows-chromium": DISPLAY_SMOOTH,
	"windows-firefox": DISPLAY_TODAY,
	"android-chromium": DISPLAY_SMOOTH,
	"android-firefox": DISPLAY_TODAY,
	"iphone-webkit": DISPLAY_TODAY,
	"ipad-webkit": DISPLAY_TODAY,
	"mac-chromium": DISPLAY_TODAY,
	"mac-safari": DISPLAY_TODAY,
	"mac-firefox": DISPLAY_TODAY,
	other: DISPLAY_TODAY,
});

/** Whether a kind's display is the smoothed one. */
export function displaySmoothByDefault(kind: string): boolean {
	return (DISPLAY_BY_KIND[kind] ?? DISPLAY_TODAY).smoothS > 0;
}

/** One kind's level fit (pulseReading.ts calibrateLevels, level v2): the cuts, the proven and window references and right ones, and the file dates. */
export type KindLevelFit = LevelCuts & { untested: boolean; proven: { n: number; right: number }; window: { n: number; right: number }; files: string };

/**
 * The reading's level per device kind (SPEC-READING-2 section 2), fit on received references by the meter band (LEVEL_RIGHT):
 * each kind's cuts with its references and the dates of the files behind them. A kind with fewer than 5 proven references of
 * its own is untested (UNTESTED_LEVEL_CUTS: no high). Every kind the table knows is listed; an unknown kind gets the untested cuts.
 */
const UNTESTED_FIT: KindLevelFit = Object.freeze({ ...UNTESTED_LEVEL_CUTS, untested: true, proven: { n: 0, right: 0 }, window: { n: 0, right: 0 }, files: "none" });
export const LEVELS_BY_KIND: Readonly<Record<string, Readonly<KindLevelFit>>> = Object.freeze({
	"windows-chromium": { high: 4, medium: 4, untested: false, proven: { n: 135, right: 131 }, window: { n: 23, right: 11 }, files: "2026-10-22 to 2026-11-12" },
	"windows-firefox": { high: null, medium: 4, untested: true, proven: { n: 1, right: 1 }, window: { n: 0, right: 0 }, files: "2026-11-03 to 2026-11-03" },
	"android-chromium": { high: null, medium: 4, untested: false, proven: { n: 24, right: 21 }, window: { n: 13, right: 5 }, files: "2026-10-29 to 2026-11-10" },
	"android-firefox": UNTESTED_FIT,
	"iphone-webkit": { high: 4, medium: 4, untested: false, proven: { n: 17, right: 17 }, window: { n: 1, right: 0 }, files: "2026-10-31 to 2026-11-03" },
	"ipad-webkit": UNTESTED_FIT,
	"mac-chromium": { high: 4, medium: 4, untested: false, proven: { n: 8, right: 8 }, window: { n: 6, right: 4 }, files: "2026-10-24 to 2026-11-04" },
	"mac-safari": { high: null, medium: 4, untested: true, proven: { n: 1, right: 0 }, window: { n: 12, right: 4 }, files: "2026-11-04 to 2026-11-04" },
	"mac-firefox": UNTESTED_FIT,
	other: UNTESTED_FIT,
});
/** The cuts alone per kind (the name before level v2). */
export const LEVEL_CUTS_BY_KIND: Readonly<Record<string, Readonly<LevelCuts>>> = LEVELS_BY_KIND;

/** A kind's level cuts: its fit (LEVELS_BY_KIND), or UNTESTED_LEVEL_CUTS for a kind the table does not know. */
export function kindLevelCuts(kind: string): LevelCuts {
	const c = LEVELS_BY_KIND[kind];
	return c ? { high: c.high, medium: c.medium } : { ...UNTESTED_LEVEL_CUTS };
}

/** The display for a device kind (a name, or the kind of this browser): `new PulseDisplay(kindDisplayOptions())`. */
export function kindDisplayOptions(kind: string | DeviceKind = resolveDeviceKind()): KindDisplayOptions {
	const k = typeof kind === "string" ? kind : kind.kind;
	return { ...(DISPLAY_BY_KIND[k] ?? DISPLAY_TODAY) };
}

/**
 * The display for an app that shows the reading (Metrics.reading with its tier): kindDisplayOptions plus the kind's level
 * cuts (LEVELS_BY_KIND, or UNTESTED_LEVEL_CUTS for a kind the table does not know): `new PulseDisplay(kindReadingDisplayOptions())`.
 * The cuts stay out of kindDisplayOptions, which is the page's display row for row (the parity fixture).
 */
export function kindReadingDisplayOptions(kind: string | DeviceKind = resolveDeviceKind()): KindDisplayOptions {
	const k = typeof kind === "string" ? kind : kind.kind;
	return { ...kindDisplayOptions(k), levelCuts: kindLevelCuts(k) };
}

/** A device kind with the rules and display it gets. */
export interface KindDefaults extends DeviceKind {
	rules: PulseCheckRules;
	display: KindDisplayOptions;
	/** The reading's level cuts for the kind (kindLevelCuts): pass `{ ...display, levelCuts }` to a display that shows the reading. */
	levelCuts: LevelCuts;
}

/** The kind of this browser (or of the device described), its rules and its display. */
export function kindDefaults(input: DeviceKindInput | DeviceKind = {}): KindDefaults {
	const d = "kind" in input && "deviceClass" in input ? (input as DeviceKind) : resolveDeviceKind(input as DeviceKindInput);
	return { ...d, rules: kindPulseCheckRules(d), display: kindDisplayOptions(d.kind), levelCuts: kindLevelCuts(d.kind) };
}

/** The per-kind switches of this table. */
export type KindSwitch =
	| "trackerByDefault"
	| "localSpreadByDefault"
	| "agreeingOffByDefault"
	| "fpsCeilingByDefault"
	| "displaySmoothByDefault"
	| "auditOffByDefault";

/**
 * Received sessions per device kind that ran each switch at the setting the function returns true for, from every
 * received recording replayed per kind (the counts the testbed page held on 2026-11-14).
 * Kinds: windows-chromium (Chrome, Edge and other Chromium browsers), windows-firefox, android-chromium (Chrome, Samsung, ...),
 * android-firefox, iphone-webkit (every iOS browser), ipad-webkit, mac-chromium, mac-safari, mac-firefox, other.
 * __tests__/kindDefaults.test.ts fails when a function is on for a kind with no run listed here that is not named in
 * UNPROVEN_ON: a change that touches a kind with no received run on that exact kind ships off for it.
 */
export const KIND_EVIDENCE: Readonly<Record<KindSwitch, Readonly<Record<string, number>>>> = Object.freeze({
	// Every received session replayed at the setting (2026-11-08).
	trackerByDefault: { "windows-chromium": 86, "iphone-webkit": 8 },
	// Every received session replayed with the rule on (2026-11-11; iPhone 2026-11-14).
	localSpreadByDefault: { "windows-chromium": 82, "iphone-webkit": 9 },
	// Every received session replayed with the three rules off (2026-11-12).
	agreeingOffByDefault: { "mac-safari": 8, "windows-firefox": 1 },
	// Every android-chromium session replayed with the ceiling on: identical; 7 ran under 9.1 fps, the only ones it can touch.
	fpsCeilingByDefault: { "android-chromium": 53 },
	// Every received session replayed per read with it (2026-11-12): the sessions with a reference per kind.
	displaySmoothByDefault: { "windows-chromium": 54, "android-chromium": 22 },
	// Every received session replayed with the off set (2026-11-17).
	auditOffByDefault: { "windows-chromium": 84, "iphone-webkit": 9 },
});

/**
 * Kinds a switch is on for with no run at that setting, each with its reason, so none can hide. The test fails if a
 * listed kind gains a run (then it moves into KIND_EVIDENCE) or stops being on. None today.
 */
export const UNPROVEN_ON: Readonly<Record<KindSwitch, Readonly<Record<string, string>>>> = Object.freeze({
	trackerByDefault: {},
	localSpreadByDefault: {},
	agreeingOffByDefault: {},
	fpsCeilingByDefault: {},
	displaySmoothByDefault: {},
	auditOffByDefault: {},
});
