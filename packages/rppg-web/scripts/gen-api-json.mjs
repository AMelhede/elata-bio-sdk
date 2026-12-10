#!/usr/bin/env node
// Writes api.json: for each job a developer has (the jobs the README covers), the entry point to import from, the
// export names it needs and a minimal snippet. The list below is hand-written; before writing, every export name,
// every member (`Export.member`) and every name a snippet imports is checked against the built dist's type
// declarations, and the script fails if any is missing. `--check` writes nothing and also fails when api.json on disk
// differs from what this list generates.
//
//   node scripts/gen-api-json.mjs          check, then write api.json
//   node scripts/gen-api-json.mjs --check  check, and compare with the api.json on disk
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const ts = require("typescript");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const ROOT = pkg.name;
const WASM_URLS = [
	`import rppgWasmJsUrl from "${ROOT}/pkg/rppg_wasm.js?url";`,
	`import rppgWasmBinaryUrl from "${ROOT}/pkg/rppg_wasm_bg.wasm?url";`,
];

/** The hand-written source list. `entry` is the subpath under the package name ("." is the root). */
const JOBS = [
	{
		job: "Start a heart rate session on a video element in my own page",
		entry: ".",
		exports: ["createRppgSession", "RppgSession", "CreateRppgSessionOptions"],
		members: ["RppgSession.getMetrics", "RppgSession.stop", "CreateRppgSessionOptions.wasmJsUrl", "CreateRppgSessionOptions.wasmBinaryUrl", "CreateRppgSessionOptions.onError", "CreateRppgSessionOptions.smallFaceZoom"],
		snippet: [
			...WASM_URLS,
			`import { createRppgSession } from "${ROOT}";`,
			"",
			"const video = document.querySelector(\"video\")!; // muted, playsInline",
			"video.srcObject = await navigator.mediaDevices.getUserMedia({ video: true });",
			"await video.play();",
			"const session = await createRppgSession({",
			"  video,",
			"  wasmJsUrl: rppgWasmJsUrl,",
			"  wasmBinaryUrl: rppgWasmBinaryUrl,",
			"  onError: (e) => console.error(e.code, e.message),",
			"});",
			"// later: await session.stop();",
		],
		notes: "Vite 7 or later. Run `npx elata-rppg-assets public` first, or the face finder never loads and no rate shows. Without wasmJsUrl and wasmBinaryUrl the session fetches /pkg/rppg_wasm.js and /pkg/rppg_wasm_bg.wasm. smallFaceZoom (on unless false) looks for a small face in half-frame windows after 2 s with none, around the library's own face finder only; a faceMesh object the app passes is zoomed only with smallFaceZoom: true.",
		example: "examples/plain-esm",
	},
	{
		job: "Draw the heart rate number the person sees",
		entry: ".",
		exports: ["PulseDisplay", "kindReadingDisplayOptions", "PulseDisplayView"],
		members: ["RppgSession.getKindDefaults", "PulseDisplay.push", "PulseDisplay.view", "Metrics.trackerBpm"],
		snippet: [
			`import { kindReadingDisplayOptions, PulseDisplay } from "${ROOT}";`,
			"",
			"const kd = session.getKindDefaults();",
			"const display = new PulseDisplay(kd ? { ...kd.display, levelCuts: kd.levelCuts } : kindReadingDisplayOptions());",
			"setInterval(() => {",
			"  const now = Date.now();",
			"  const m = session.getMetrics();",
			"  const rd = m.reading ?? null;",
			"  display.push(now, rd?.bpm ?? null, rd?.tier ?? null, rd?.bpm ?? null, rd?.source ?? null, m.trackerBpm);",
			"  const v = display.view(now, m.faceInView); // kind: measuring, live, recent (show greyed) or last",
			"  el.textContent = v.kind === \"measuring\" ? \"Measuring\" : `${Math.round(v.bpm)} bpm${v.showAge ? ` (${v.ageText})` : \"\"}`;",
			"}, 250);",
		],
		notes: "Never show getMetrics().reading.bpm directly; push it through PulseDisplay. Pass the fourth argument (best) or the first number at about 30 s of face time never shows. Pass the sixth (tracker, Metrics.trackerBpm as it is) or the first-number hold of rule trackerFirstNumber (Windows, Android and Mac Chromium) never runs. A measuring view with reason \"noFace\" reads \"No face in view\", with the last reading when `held` is set.",
		example: "examples/vite-react",
	},
	{
		job: "Show the pulse check's rate with the device kind's display settings",
		entry: ".",
		exports: ["KindDefaults", "KindDisplayOptions", "kindDisplayOptions", "kindReadingDisplayOptions", "PULSE_DISPLAY_RECOMMENDED", "PulseCheckState", "PulseReading"],
		members: ["RppgSession.getKindDefaults", "RppgSession.getBuildSwitches", "CreateRppgSessionOptions.pulseCheck", "KindDefaults.kind", "KindDefaults.rules", "KindDefaults.levelCuts"],
		snippet: [
			`import { kindReadingDisplayOptions, PulseDisplay } from "${ROOT}";`,
			"",
			"const kd = session.getKindDefaults(); // the device kind, its pulse check rules and its display",
			"console.info(kd?.kind, kd?.rules);",
			"const display = new PulseDisplay(kd ? { ...kd.display, levelCuts: kd.levelCuts } : kindReadingDisplayOptions());",
		],
		notes: "The pulse check is on unless `pulseCheck: false`; its rules are set per device kind, not by the app. Do not set `faceMesh: \"off\"` with the pulse check on.",
	},
	{
		job: "Show the one instruction the person must act on (light, framing, hold still)",
		entry: "./guide",
		exports: ["PulseGuide", "ADVICE_TEXT", "Advice"],
		members: ["PulseGuide.next", "RppgSession.getGuideInput"],
		snippet: [
			`import { PulseGuide } from "${ROOT}/guide";`,
			"",
			"const guide = new PulseGuide();",
			"// each read, after display.view(now, m.faceInView):",
			"const { text } = guide.next(now, session.getGuideInput(now), view.kind === \"live\");",
			"line.textContent = text ?? \"\"; // null unless the person must act",
		],
	},
	{
		job: "Handle errors and check that the session works",
		entry: ".",
		exports: ["RppgSessionError", "RppgSessionErrorCode", "RppgSessionState", "normalizeRppgError"],
		members: ["RppgSession.getState", "RppgSession.backendMode", "RppgSession.faceTrackingMode", "RppgSession.lastError", "RppgSession.getDiagnostics"],
		snippet: [
			`import { normalizeRppgError } from "${ROOT}";`,
			"",
			"// working: backendMode \"wasm\", faceTrackingMode \"face_mesh\", getState().status \"running\"",
			"console.info(session.backendMode, session.faceTrackingMode, JSON.stringify(session.getState()));",
			"const err = normalizeRppgError(session.lastError, session.getDiagnostics());",
			"if (err) console.warn(err.code, err.message, err.guidance);",
		],
		notes: "Do not judge success by bpm != null. onError codes: backend_init_failed, face_mesh_init_failed, capture_error, processor_error. getState().status is running, degraded or failed.",
	},
	{
		job: "Keep and clear the person's last reading",
		entry: ".",
		exports: ["clearLastReading", "LastReading", "LastRateStore"],
		members: ["RppgSession.getLastReading", "PulseDisplay.setLast", "CreateRppgSessionOptions.rememberRate"],
		snippet: [
			`import { clearLastReading } from "${ROOT}";`,
			"",
			"const last = session.getLastReading(); // null when over 24 h old",
			"if (last) display.setLast({ bpm: last.bpm, atMs: last.atEpochMs });",
			"// a \"forget my data\" control:",
			"clearLastReading();",
		],
		notes: "rememberRate is on unless false; it stores rates in localStorage on the device and never sends them.",
	},
	{
		job: "Keep the camera usable on phones and after the page was hidden",
		entry: "./camera",
		exports: ["keepScreenOn", "watchCameraReturn", "hdFallback", "isGreyFrame", "otherCamera"],
		snippet: [
			`import { keepScreenOn, watchCameraReturn } from "${ROOT}/camera";`,
			"",
			"const release = keepScreenOn(navigator, document, () => {});",
			"const stopWatching = watchCameraReturn(() => stream.getVideoTracks()[0], restartCamera);",
		],
	},
	{
		job: "Record what the pulse check was fed, and write and read the recording",
		entry: "./host",
		exports: ["serializePulseCheckRecording", "parsePulseCheckRecording", "PulseCheckRecording"],
		members: ["CreateRppgSessionOptions.recordPulseCheckInputs", "RppgSession.getPulseCheckRecording"],
		snippet: [
			`import { createRppgSession } from "${ROOT}";`,
			`import { parsePulseCheckRecording, serializePulseCheckRecording } from "${ROOT}/host";`,
			"",
			"const session = await createRppgSession({ video, wasmJsUrl, wasmBinaryUrl, recordPulseCheckInputs: true });",
			"// later:",
			"const recording = session.getPulseCheckRecording();",
			"const text = recording ? serializePulseCheckRecording(recording) : null; // keeps NaN and -0",
			"const back = text ? parsePulseCheckRecording(text) : null; // refuses another format or version",
		],
		notes: "./host is outside the stability promise and may change in a minor release. No entry point exports an offline replay of a recording.",
	},
	{
		job: "Run the camera and engine in a host and read heart rate from an app through a client",
		entry: "./host",
		alsoEntry: "./client",
		exports: ["createRppgHost", "RppgHostOptions", "RppgHost"],
		alsoExports: ["connect", "RppgClient", "RppgClientError", "Reading"],
		members: ["RppgHostOptions.assets", "RppgHost.serve", "RppgClient.start", "RppgClient.subscribe", "RppgClient.stop"],
		snippet: [
			...WASM_URLS,
			`import { createRppgHost } from "${ROOT}/host";`,
			`import { connect } from "${ROOT}/client";`,
			"",
			"const host = createRppgHost({",
			"  mount: document.getElementById(\"camera\")!,",
			"  assets: { wasmJsUrl: rppgWasmJsUrl, wasmBinaryUrl: rppgWasmBinaryUrl },",
			"});",
			"const elata = await connect({ inline: host });",
			"await elata.start(); // rejects with code denied, no_camera, not_supported or failed",
			"const off = elata.subscribe(\"heart_rate\", (r) => console.log(r.value, r.state, r.ageMs));",
			"// later: off(); await elata.stop();",
		],
		notes: "./client is covered by the stability promise; ./host is not. In an app frame, connect({ appId, want: [\"heart_rate\"] }) takes the port the shell hands it with host.serve(iframe, { appId }).",
		example: "examples/client-host",
	},
];

/** The .d.ts file an entry point's types resolve to, from package.json exports. */
function typesOf(entry) {
	const e = pkg.exports[entry];
	if (!e || typeof e !== "object" || !e.types) throw new Error(`package.json exports has no types for ${entry}`);
	return join(root, e.types);
}

const programs = new Map();
/** The exported symbols of an entry point's built declarations, by name. */
function exportsOf(entry) {
	if (programs.has(entry)) return programs.get(entry);
	const file = typesOf(entry);
	const program = ts.createProgram([file], {
		module: ts.ModuleKind.ESNext,
		target: ts.ScriptTarget.ES2022,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		noEmit: true,
		skipLibCheck: true,
	});
	const checker = program.getTypeChecker();
	const source = program.getSourceFile(file);
	if (!source) throw new Error(`cannot read ${file}: build the package first`);
	const names = new Map(checker.getExportsOfModule(checker.getSymbolAtLocation(source)).map((s) => [s.getName(), s]));
	const out = { checker, names };
	programs.set(entry, out);
	return out;
}

/** Whether `Export.member` is a property or method of that export's type. */
function hasMember(entries, ref) {
	const [name, member] = ref.split(".");
	for (const entry of entries) {
		const { checker, names } = exportsOf(entry);
		let sym = names.get(name);
		if (!sym) continue;
		if (sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
		const type = checker.getDeclaredTypeOfSymbol(sym);
		const nonNull = checker.getNonNullableType(type);
		if (checker.getPropertyOfType(nonNull, member)) return true;
		if (nonNull.isUnion() && nonNull.types.some((t) => checker.getPropertyOfType(t, member))) return true;
	}
	return false;
}

const subpath = (entry) => (entry === "." ? ROOT : `${ROOT}/${entry.slice(2)}`);

const problems = [];
for (const j of JOBS) {
	const entries = [j.entry, ...(j.alsoEntry ? [j.alsoEntry] : [])];
	const named = [...j.exports.map((n) => [j.entry, n]), ...(j.alsoExports ?? []).map((n) => [j.alsoEntry, n])];
	for (const [entry, n] of named) {
		if (!exportsOf(entry).names.has(n)) problems.push(`${j.job}: ${subpath(entry)} has no export ${n}`);
	}
	for (const ref of j.members ?? []) {
		if (!hasMember([...entries, "."], ref)) problems.push(`${j.job}: no member ${ref}`);
	}
	for (const m of j.snippet.join("\n").matchAll(/import\s*\{([^}]*)\}\s*from\s*"([^"]+)"/g)) {
		const spec = m[2];
		const entry = spec === ROOT ? "." : `./${spec.slice(ROOT.length + 1)}`;
		if (!pkg.exports[entry]) {
			problems.push(`${j.job}: snippet imports ${spec}, which package.json does not export`);
			continue;
		}
		for (const raw of m[1].split(",")) {
			const n = raw.trim().replace(/^type\s+/, "");
			if (n && !exportsOf(entry).names.has(n)) problems.push(`${j.job}: snippet imports ${n} from ${spec}, which it does not export`);
		}
	}
}

let checked = 0;
for (const j of JOBS) checked += j.exports.length + (j.alsoExports?.length ?? 0) + (j.members?.length ?? 0);
if (problems.length) {
	for (const p of problems) console.error(`MISSING ${p}`);
	console.error(`api.json check: FAIL (${problems.length} of ${checked} names)`);
	process.exit(1);
}

const api = {
	package: ROOT,
	about: "Jobs a developer has with this package: the entry point to import from, the exports it needs and a minimal snippet. Generated by scripts/gen-api-json.mjs; every name is checked against the built dist. The README is the full reference.",
	setup: [
		`npm install ${ROOT}`,
		"npm install -D @mediapipe/tasks-vision@0.10.18",
		"npx elata-rppg-assets public",
	],
	entryPoints: Object.fromEntries(
		Object.keys(pkg.exports)
			.filter((k) => k.startsWith(".") && !k.includes("*") && k !== "./package.json")
			.map((k) => [subpath(k), { stable: k !== "./host" }]),
	),
	jobs: JOBS.map((j) => ({
		job: j.job,
		import: subpath(j.entry),
		exports: j.exports,
		...(j.alsoEntry ? { alsoImport: subpath(j.alsoEntry), alsoExports: j.alsoExports } : {}),
		...(j.members ? { members: j.members } : {}),
		snippet: j.snippet.join("\n"),
		...(j.notes ? { notes: j.notes } : {}),
		...(j.example ? { example: j.example } : {}),
	})),
};
const text = `${JSON.stringify(api, null, "\t")}\n`;
const out = join(root, "api.json");

if (process.argv.includes("--check")) {
	let disk = "";
	try {
		disk = readFileSync(out, "utf8");
	} catch {}
	if (disk !== text) {
		console.error("api.json check: FAIL (api.json on disk differs from the source list; run node scripts/gen-api-json.mjs)");
		process.exit(1);
	}
	console.log(`api.json check: PASS (${JOBS.length} jobs, ${checked} names found in dist, api.json up to date)`);
} else {
	writeFileSync(out, text);
	console.log(`api.json written: ${JOBS.length} jobs, ${checked} names found in dist`);
}
