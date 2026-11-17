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
import { type LevelCuts } from "./pulseDisplay.js";
import type { PulseCheckRules } from "./pulseCheck.js";
import type { ToolboxFilter } from "./pulseCheckCore.js";
export type DeviceClass = "windows" | "android" | "iphone" | "mac" | "ipad" | "other";
/** The operating system from the user agent and touch points (an iPad asking for the desktop site reads as a Mac with touch). */
export declare function deviceClass(userAgent: string, maxTouchPoints: number): DeviceClass;
export type BrowserName = "brave" | "edge" | "opera" | "samsung" | "chrome" | "chromium" | "firefox" | "safari" | "chrome-ios" | "firefox-ios" | "ios-in-app" | "android-webview" | "unknown";
/**
 * The browser, named from what a page can read: the brand list (navigator.userAgentData.brands, Chromium browsers),
 * navigator.brave (that browser only) and the user agent. That browser sends Chrome's user agent, so the agent alone
 * cannot tell them apart. An iPhone app's built-in browser drops "Safari/" from the agent or sends its real build; Android's adds "; wv)".
 */
export declare function browserName(ua: string, brands: readonly {
    brand: string;
}[] | null | undefined, braveApi: boolean): BrowserName;
/** The browser engine behind a browser name: every iOS browser is WebKit; an unknown name stays unknown. */
export type Engine = "chromium" | "firefox" | "webkit" | "unknown";
export declare function engineOf(cls: DeviceClass, browser?: string): Engine;
/** The device kind, system plus engine, in the names KIND_EVIDENCE uses ("other" for every other system). */
export declare function deviceKindName(cls: DeviceClass, browser?: string): string;
/** What the device kind is read from; every field left out is read from `navigator` where there is one. */
export interface DeviceKindInput {
    userAgent?: string;
    maxTouchPoints?: number;
    /** navigator.userAgentData.brands (Chromium browsers). */
    brands?: readonly {
        brand: string;
    }[] | null;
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
/** The device kind of this browser (or of the device described): the same reading the testbed page records per file. */
export declare function resolveDeviceKind(input?: DeviceKindInput): DeviceKind;
/**
 * Rule tracker (the one-model pulse tracker in place of the streak rules): Windows Chromium and iPhone WebKit, the kinds
 * whose received sessions proved it on the displayed number (testbed DECISIONS.md#tracker-per-kind). Android Chromium
 * lost references with it, both Mac kinds lost, Windows Firefox rests on one session, iPad has no file.
 */
export declare function trackerByDefault(cls: DeviceClass, browser?: string): boolean;
/**
 * Rule localSpread (the line over its own spread in the 1.5 s around it): Windows Chromium and iPhone WebKit
 * (testbed DECISIONS.md#local-spread, #local-spread-iphone). Mac Chromium showed no gain and a later first number.
 */
export declare function localSpreadByDefault(cls: DeviceClass, browser?: string): boolean;
/**
 * The agreeing rules of the streak path (clearWindows, coherentStart, steadyLight) off on Mac Safari and Windows
 * Firefox only (testbed DECISIONS.md#agreeing-off-by-kind). Not on Android nor Mac Chromium; the tracker kinds do not
 * run these rules.
 */
export declare function agreeingOffByDefault(cls: DeviceClass, browser?: string): boolean;
/**
 * Rule fpsCeiling (a line above 0.33 of the window's own frame rate is a fold of a faster rate): Android Chromium,
 * where cameras under 9 fps were received (testbed DECISIONS.md#fps-ceiling-android). It changes nothing at 9.1 fps and up.
 */
export declare function fpsCeilingByDefault(cls: DeviceClass, browser?: string): boolean;
/**
 * The off set (2026-11-17): blinkGate, screenLight, roomLight, lightTaint, slowDouble, heldFrames and fpsCeiling off on
 * Windows Chromium and iPhone WebKit, the two kinds whose received sessions were replayed with the set off. Every other
 * kind keeps the 0.15.0 rules.
 */
export declare function auditOffByDefault(cls: DeviceClass, browser?: string): boolean;
/**
 * Switch toolboxFilter per device kind (PATCH, named debt, expires 2026-12-10; evidence repo lane/toolbox/engine): rPPG-Toolbox's
 * POS post-filter (pulseCheckCore pulseDetrend). Off on every kind: no kind has a decided engine replay yet. A kind
 * is set here only from its decide.mjs per-kind verdict on received files with references (testbed DECISIONS.md); a replay
 * sets it with the rule override (decide.mjs --rules '{"toolboxFilter":"replace"}').
 */
export declare const TOOLBOX_FILTER_BY_KIND: Readonly<Record<string, ToolboxFilter>>;
export declare function toolboxFilterByDefault(cls: DeviceClass, browser?: string): ToolboxFilter;
/** The rules the AUDIT off set turns off. */
export declare const AUDIT_RULES_OFF: Readonly<{
    readonly blinkGate: false;
    readonly screenLight: false;
    readonly roomLight: false;
    readonly lightTaint: false;
    readonly slowDouble: false;
    readonly heldFrames: false;
    readonly fpsCeiling: false;
}>;
/** The rules the agreeing switch turns off. */
export declare const AGREEING_RULES_OFF: Readonly<{
    readonly clearWindows: false;
    readonly coherentStart: false;
    readonly steadyLight: false;
}>;
/**
 * The rules a session with the face mesh starts from (it gives the blink scores and the forehead's patches): moreReadings
 * with blinkGate. Without the mesh blinkGate would withhold every rate, so both stay off (testbed DECISIONS.md#library-defaults).
 */
export declare const MESH_RULE_DEFAULTS: Readonly<{
    readonly moreReadings: true;
    readonly blinkGate: true;
}>;
/**
 * The pulse check's rules for a device kind, each named: tracker and the face patches (allPatches) together, localSpread,
 * fpsCeiling, and the agreeing rules where the kind turns them off. Every rule not named keeps its library default.
 */
export declare function kindPulseCheckRules(device: Pick<DeviceKind, "deviceClass" | "browser">): PulseCheckRules;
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
export declare const DISPLAY_TODAY: Readonly<KindDisplayOptions>;
/**
 * The smoothed display: one smoother of 3 s and a 2 bpm band in place of the 5 s median, the refresh and follow. On for
 * Windows Chromium and Android Chromium, where received sessions showed fewer changes a minute with every reference in
 * the bar unchanged; iPhone, Mac Chromium and Windows Firefox showed more changes and keep DISPLAY_TODAY
 * (testbed DECISIONS.md#display-smooth).
 */
export declare const DISPLAY_SMOOTH: Readonly<KindDisplayOptions>;
/** Every device kind's display; a kind not listed gets DISPLAY_TODAY. */
export declare const DISPLAY_BY_KIND: Readonly<Record<string, Readonly<KindDisplayOptions>>>;
/** Whether a kind's display is the smoothed one. */
export declare function displaySmoothByDefault(kind: string): boolean;
/** One kind's level fit (pulseReading.ts calibrateLevels, level v2): the cuts, the proven and window references and right ones, and the file dates. */
export type KindLevelFit = LevelCuts & {
    untested: boolean;
    proven: {
        n: number;
        right: number;
    };
    window: {
        n: number;
        right: number;
    };
    files: string;
};
export declare const LEVELS_BY_KIND: Readonly<Record<string, Readonly<KindLevelFit>>>;
/** The cuts alone per kind (the name before level v2). */
export declare const LEVEL_CUTS_BY_KIND: Readonly<Record<string, Readonly<LevelCuts>>>;
/** A kind's level cuts: its fit (LEVELS_BY_KIND), or UNTESTED_LEVEL_CUTS for a kind the table does not know. */
export declare function kindLevelCuts(kind: string): LevelCuts;
/** The display for a device kind (a name, or the kind of this browser): `new PulseDisplay(kindDisplayOptions())`. */
export declare function kindDisplayOptions(kind?: string | DeviceKind): KindDisplayOptions;
/**
 * The display for an app that shows the reading (Metrics.reading with its tier): kindDisplayOptions plus the kind's level
 * cuts (LEVELS_BY_KIND, or UNTESTED_LEVEL_CUTS for a kind the table does not know): `new PulseDisplay(kindReadingDisplayOptions())`.
 * The cuts stay out of kindDisplayOptions, which is the page's display row for row (the parity fixture).
 */
export declare function kindReadingDisplayOptions(kind?: string | DeviceKind): KindDisplayOptions;
/** A device kind with the rules and display it gets. */
export interface KindDefaults extends DeviceKind {
    rules: PulseCheckRules;
    display: KindDisplayOptions;
    /** The reading's level cuts for the kind (kindLevelCuts): pass `{ ...display, levelCuts }` to a display that shows the reading. */
    levelCuts: LevelCuts;
}
/** The kind of this browser (or of the device described), its rules and its display. */
export declare function kindDefaults(input?: DeviceKindInput | DeviceKind): KindDefaults;
/** The per-kind switches of this table. */
export type KindSwitch = "trackerByDefault" | "localSpreadByDefault" | "agreeingOffByDefault" | "fpsCeilingByDefault" | "displaySmoothByDefault" | "auditOffByDefault";
/**
 * Received sessions per device kind that ran each switch at the setting the function returns true for, from every
 * received recording replayed per kind (the counts the testbed page held on 2026-11-14).
 * Kinds: windows-chromium (Chrome, Edge and other Chromium browsers), windows-firefox, android-chromium (Chrome, Samsung, ...),
 * android-firefox, iphone-webkit (every iOS browser), ipad-webkit, mac-chromium, mac-safari, mac-firefox, other.
 * __tests__/kindDefaults.test.ts fails when a function is on for a kind with no run listed here that is not named in
 * UNPROVEN_ON: a change that touches a kind with no received run on that exact kind ships off for it.
 */
export declare const KIND_EVIDENCE: Readonly<Record<KindSwitch, Readonly<Record<string, number>>>>;
/**
 * Kinds a switch is on for with no run at that setting, each with its reason, so none can hide. The test fails if a
 * listed kind gains a run (then it moves into KIND_EVIDENCE) or stops being on. None today.
 */
export declare const UNPROVEN_ON: Readonly<Record<KindSwitch, Readonly<Record<string, string>>>>;
//# sourceMappingURL=kindDefaults.d.ts.map