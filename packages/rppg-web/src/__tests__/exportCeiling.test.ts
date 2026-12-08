// The public API is the root's exports: the engine API plus the names the README lists as added to it. Every name here is covered by the stability promise. A new name raises these counts here on purpose, with its README line.
export {};
declare const require: (id: string) => any;
declare const __dirname: string;
const ts = require("typescript") as typeof import("typescript");
const path = require("path") as { join: (...p: string[]) => string };
const fs = require("fs") as { readFileSync: (p: string, enc: string) => string };

const ENGINE_API = 248;
const ADDED_TO_ROOT = [
	"BACKGROUND_HOLD_MS",
	"BACKGROUND_MAX_BURST_MS",
	"BackgroundBurst",
	"DEFAULT_LANDMARKER_ASSET_BASE",
	"GOOGLE_HOSTED_LANDMARKER",
	"KindDefaults",
	"KindDisplayOptions",
	"LandmarkerAssets",
	"LastRateStore",
	"LastReading",
	"PassiveOptions",
	"PassiveReading",
	"PUBLISHED_FRAMING_THRESHOLDS",
	"PULSE_DISPLAY_RECOMMENDED",
	"PulseCheckState",
	"PulseDisplay",
	"PulseDisplayView",
	"CameraState",
	"PulseReading",
	"ReadingLevel",
	"clearLastReading",
	"kindDisplayOptions",
	"kindReadingDisplayOptions",
];

// The client and host entries, each its own ceiling. The client's names are covered by the stability promise; the host's are not.
const CLIENT_ENTRY = [
	"Capabilities",
	"ConnectOptions",
	"InlineHost",
	"MetricName",
	"MetricStatus",
	"PORT_HANDSHAKE",
	"PROTOCOL",
	"Reading",
	"ReadingLevel",
	"ReadingState",
	"RppgClient",
	"RppgClientError",
	"RppgErrorCode",
	"connect",
];
const HOST_ENTRY = [
	"HostSession",
	"InlineHost",
	"PROTOCOL",
	"Pipe",
	"PulseCheckRecording",
	"RppgHost",
	"RppgHostOptions",
	"cameraErrorCode",
	"createRppgHost",
	"parsePulseCheckRecording",
	"readingOf",
	"serializePulseCheckRecording",
];

function exportedNames(file: string): string[] {
	const program = ts.createProgram([file], {
		module: ts.ModuleKind.ESNext,
		target: ts.ScriptTarget.ES2020,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		noEmit: true,
		skipLibCheck: true,
	});
	const checker = program.getTypeChecker();
	const symbol = checker.getSymbolAtLocation(program.getSourceFile(file)!)!;
	return checker.getExportsOfModule(symbol).map((s) => s.getName());
}

describe("export ceiling", () => {
	const src = path.join(__dirname, "..");
	it("the root holds the engine API plus the added names, each named in the README", () => {
		const names = exportedNames(path.join(src, "index.ts"));
		for (const n of ADDED_TO_ROOT) expect(names).toContain(n);
		expect(names.length).toBe(ENGINE_API + ADDED_TO_ROOT.length);
		const readme = fs.readFileSync(path.join(src, "..", "README.md"), "utf8");
		for (const n of ADDED_TO_ROOT) expect(readme).toContain("`" + n + "`");
	});
	it("the client and host entries hold exactly their listed names", () => {
		expect(exportedNames(path.join(src, "client.ts")).sort()).toEqual([...CLIENT_ENTRY].sort());
		expect(exportedNames(path.join(src, "host.ts")).sort()).toEqual([...HOST_ENTRY].sort());
	});
});
