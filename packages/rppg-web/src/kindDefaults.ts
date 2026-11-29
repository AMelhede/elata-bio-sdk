/**
 * The setting per device kind: the pulse check's rules and the display each kind gets, so every app runs the same
 * setting on the same kind with no rules of its own.
 *
 * A device kind is the operating system plus the browser engine (Windows Chromium, iPhone WebKit, Mac Safari, ...). A
 * rule reaches only the kinds it was tested on; every other kind keeps the setting already tested on it.
 *
 * createRppgSession applies it: the session reads the kind from `navigator` (or from its `device` option) and runs
 * that kind's rules. The display is the app's: `new PulseDisplay(kindDisplayOptions())`.
 *
 * Self-contained on purpose: it imports only PulseDisplay's constants, so a replay tool can read the table from a
 * packed build without running a session.
 */
import { type LevelCuts, PULSE_DISPLAY_BAND_BPM, PULSE_DISPLAY_MEDIAN_MS, PULSE_DISPLAY_RECOMMENDED, UNTESTED_LEVEL_CUTS } from "./pulseDisplay";
import type { ResolvedPulseCheckRules } from "./pulseCheck";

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

/** The device kind, system plus engine ("other" for every other system). */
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

/** The device kind of this browser (or of the device described). */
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
 * Rule tracker (the one-model pulse tracker in place of the streak rules, reading the face patches): Windows Chromium
 * and iPhone WebKit. Every other kind keeps the streak rules.
 */
export function trackerByDefault(cls: DeviceClass, browser?: string): boolean {
	if (cls === "windows") return browser !== "firefox";
	return cls === "iphone";
}

/** Rule localSpread (the line over its own spread in the 1.5 s around it): Windows Chromium and iPhone WebKit. */
export function localSpreadByDefault(cls: DeviceClass, browser?: string): boolean {
	if (cls === "windows") return browser !== "firefox";
	return cls === "iphone";
}

/**
 * The agreeing rules of the streak path (clearWindows, coherentStart, steadyLight) off on Mac Safari and Windows
 * Firefox only. The tracker kinds do not run these rules.
 */
export function agreeingOffByDefault(cls: DeviceClass, browser?: string): boolean {
	const k = deviceKindName(cls, browser);
	return k === "mac-safari" || k === "windows-firefox";
}

/** Rule screenLight (a rate the screen's own light explains is not shown) off on Windows Chromium and iPhone WebKit. */
export function screenLightOffByDefault(cls: DeviceClass, browser?: string): boolean {
	const k = deviceKindName(cls, browser);
	return k === "windows-chromium" || k === "iphone-webkit";
}

/**
 * The withholding rules (blinkGate, roomLight, lightTaint, slowDouble, heldFrames): on for iPad WebKit, Android Firefox, Mac Chromium,
 * Mac Firefox and every other system, off for the kinds the session's defaults were tested off on (Windows Chromium and
 * Firefox, iPhone WebKit, Android Chromium and Mac Safari). blinkGate also needs the face mesh: the session
 * turns it on only with it (it reads the blink scores).
 */
export function withholdingByDefault(cls: DeviceClass, browser?: string): boolean {
	const k = deviceKindName(cls, browser);
	return !WITHHOLDING_OFF_KINDS.includes(k);
}

/** The kinds that run without the withholding rules (withholdingByDefault). */
export const WITHHOLDING_OFF_KINDS: readonly string[] = Object.freeze([
	"windows-chromium",
	"windows-firefox",
	"iphone-webkit",
	"android-chromium",
	"mac-safari",
]);

/**
 * Rule trackerFirstNumber per device kind (PATCH, named debt, expires with 1.1.0; idea next-forced-follow, arm T0): until a
 * session's first proven reading, an unproven reading carries the pulse tracker's rate, and the display (kindDisplayOptions
 * followTracker) shows the newest tracker rate at every view while a number is on screen. Proposed on for Windows Chromium,
 * Android Chromium and Mac Chromium, where the received sessions' stored views had more forced seconds within 5 bpm or 10%
 * of the session's own later proven numbers (Windows 80 to 184 of 360, Android 43 to 54 of 75, Mac Chromium 0 to 23 of 34,
 * one person; REPICK-FINAL.md). Off on iPhone WebKit (one typed reference lost, no gain) and on every kind with no
 * received forced second (Mac Safari, the Firefox kinds, iPad, other), which keep their last proven setting.
 */
export const TRACKER_FIRST_NUMBER_KINDS: readonly string[] = Object.freeze(["windows-chromium", "android-chromium", "mac-chromium"]);
export function trackerFirstNumberByDefault(cls: DeviceClass, browser?: string): boolean {
	return TRACKER_FIRST_NUMBER_KINDS.includes(deviceKindName(cls, browser));
}

/** Landmark reuse between face finder runs (MediaPipeFaceFrameSource.landmarkEveryOther): off on every Mac. */
export function landmarkEveryOtherByDefault(cls: DeviceClass): boolean {
	return cls !== "mac";
}

/** The rules the agreeing switch turns off. */
export const AGREEING_RULES_OFF = Object.freeze({ clearWindows: false, coherentStart: false, steadyLight: false } as const);

/**
 * The pulse check's rules for a device kind, every one named: tracker, localSpread, screenLight, the agreeing rules
 * (clearWindows, coherentStart, steadyLight) and the withholding rules (blinkGate, roomLight, lightTaint, slowDouble,
 * heldFrames).
 */
export function kindPulseCheckRules(device: Pick<DeviceKind, "deviceClass" | "browser">): ResolvedPulseCheckRules {
	const { deviceClass: c, browser: b } = device;
	const agreeing = !agreeingOffByDefault(c, b);
	const withholding = withholdingByDefault(c, b);
	return {
		screenLight: !screenLightOffByDefault(c, b),
		clearWindows: agreeing,
		coherentStart: agreeing,
		steadyLight: agreeing,
		tracker: trackerByDefault(c, b),
		localSpread: localSpreadByDefault(c, b),
		blinkGate: withholding,
		roomLight: withholding,
		lightTaint: withholding,
		slowDouble: withholding,
		heldFrames: withholding,
		// Named only where a kind turns it on, so every other kind's rules are unchanged, key for key.
		...(trackerFirstNumberByDefault(c, b) ? { trackerFirstNumber: true } : {}),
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
	/**
	 * Rule trackerFirstNumber's display half (PulseDisplay followTracker): true exactly where trackerFirstNumberByDefault is,
	 * and absent, key and all, on every other kind, so their display options are unchanged key for key.
	 */
	followTracker?: boolean;
	/** The reading's level cuts for the kind (LEVEL_CUTS_BY_KIND): kindReadingDisplayOptions adds them; kindDisplayOptions leaves them out. */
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
 * Windows Chromium and Android Chromium; every other kind keeps DISPLAY_TODAY.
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

/**
 * The reading's level cuts per device kind (pulseReading.ts calibrateLevels). A kind not yet tested on its own gets
 * UNTESTED_LEVEL_CUTS (no high). Every kind the table knows is listed; an unknown kind gets the untested cuts.
 */
export const LEVEL_CUTS_BY_KIND: Readonly<Record<string, Readonly<LevelCuts>>> = Object.freeze({
	"windows-chromium": { high: 4, medium: 4 },
	"windows-firefox": { high: null, medium: 4 },
	"android-chromium": { high: null, medium: 4 },
	"android-firefox": UNTESTED_LEVEL_CUTS,
	"iphone-webkit": { high: 4, medium: 4 },
	"ipad-webkit": UNTESTED_LEVEL_CUTS,
	"mac-chromium": { high: 4, medium: 4 },
	"mac-safari": { high: null, medium: 4 },
	"mac-firefox": UNTESTED_LEVEL_CUTS,
	other: UNTESTED_LEVEL_CUTS,
});

/** A kind's level cuts (LEVEL_CUTS_BY_KIND), or UNTESTED_LEVEL_CUTS for a kind the table does not know. */
export function kindLevelCuts(kind: string): LevelCuts {
	const c = LEVEL_CUTS_BY_KIND[kind];
	return c ? { high: c.high, medium: c.medium } : { ...UNTESTED_LEVEL_CUTS };
}

/** The display for a device kind (a name, or the kind of this browser): `new PulseDisplay(kindDisplayOptions())`. */
export function kindDisplayOptions(kind: string | DeviceKind = resolveDeviceKind()): KindDisplayOptions {
	const k = typeof kind === "string" ? kind : kind.kind;
	return { ...(DISPLAY_BY_KIND[k] ?? DISPLAY_TODAY), ...(TRACKER_FIRST_NUMBER_KINDS.includes(k) ? { followTracker: true } : {}) };
}

/**
 * The display for an app that shows the reading (Metrics.reading with its tier): kindDisplayOptions plus the kind's level
 * cuts (LEVEL_CUTS_BY_KIND, or UNTESTED_LEVEL_CUTS for a kind the table does not know): `new PulseDisplay(kindReadingDisplayOptions())`.
 * The cuts stay out of kindDisplayOptions, which is the display alone.
 */
export function kindReadingDisplayOptions(kind: string | DeviceKind = resolveDeviceKind()): KindDisplayOptions {
	const k = typeof kind === "string" ? kind : kind.kind;
	return { ...kindDisplayOptions(k), levelCuts: kindLevelCuts(k) };
}

/** A device kind with the rules and display it gets. */
export interface KindDefaults extends DeviceKind {
	rules: ResolvedPulseCheckRules;
	display: KindDisplayOptions;
	/** Whether the face frame source reuses landmarks between finder runs (landmarkEveryOtherByDefault). */
	landmarkEveryOther: boolean;
	/** The reading's level cuts for the kind (kindLevelCuts): pass `{ ...display, levelCuts }` to a display that shows the reading. */
	levelCuts: LevelCuts;
}

/** The kind of this browser (or of the device described), its rules and its display. */
export function kindDefaults(input: DeviceKindInput | DeviceKind = {}): KindDefaults {
	const d = "kind" in input && "deviceClass" in input ? (input as DeviceKind) : resolveDeviceKind(input as DeviceKindInput);
	return { ...d, rules: kindPulseCheckRules(d), landmarkEveryOther: landmarkEveryOtherByDefault(d.deviceClass), display: kindDisplayOptions(d.kind), levelCuts: kindLevelCuts(d.kind) };
}
