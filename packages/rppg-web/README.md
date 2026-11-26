# @elata-biosciences/rppg-web

Elata's rPPG web SDK (MIT licence): contactless heart rate from a webcam or phone camera, in the browser. No server, no wearable.

## Quickstart (humans and AI agents start here)

1. Install the package and the face finder it needs: `npm install @elata-biosciences/rppg-web` and `npm install -D @mediapipe/tasks-vision@0.10.18`.
2. Copy the face finder files into your public folder (needs the network once, it downloads the face finder model; nothing is fetched when the page runs): `npx elata-rppg-assets public` (put it in `"prebuild"` too). Skip this and the face finder never loads, `session.faceTrackingMode` reads `video_frame`, the pulse check never shows a rate, and the page sits on "Measuring" with no error on screen.
3. Start a session and draw what `PulseDisplay` says (Vite 7 or later shown; on Vite 6 or earlier add the `build.target` line under Vite Config below; other bundlers: same section):

```ts
import rppgWasmJsUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm.js?url";
import rppgWasmBinaryUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm_bg.wasm?url";
import { createRppgSession, kindReadingDisplayOptions, PulseDisplay } from "@elata-biosciences/rppg-web";

const video = document.querySelector("video")!; // muted, playsInline
video.srcObject = await navigator.mediaDevices.getUserMedia({ video: true });
await video.play();
const session = await createRppgSession({
  video,
  wasmJsUrl: rppgWasmJsUrl,
  wasmBinaryUrl: rppgWasmBinaryUrl,
  onError: (e) => console.error(e.code, e.message),
});
const kd = session.getKindDefaults();
const display = new PulseDisplay(kd ? { ...kd.display, levelCuts: kd.levelCuts } : kindReadingDisplayOptions());
const timer = setInterval(() => {
  const now = Date.now();
  const m = session.getMetrics();
  const rd = m.reading ?? null;
  display.push(now, rd?.bpm ?? null, rd?.tier ?? null, rd?.bpm ?? null, rd?.source ?? null);
  const v = display.view(now, m.faceInView);
  document.getElementById("hr")!.textContent =
    v.kind === "measuring"
      ? v.reason === "noFace"
        ? `No face in view${v.held ? `. Your last reading: ${Math.round(v.held.bpm)} bpm${v.held.showAge ? ` (${v.held.ageText})` : ""}` : ""}`
        : "Measuring"
      : `${Math.round(v.bpm)} bpm${v.showAge ? ` (${v.ageText})` : ""}`; // an age only on a number over 60 s old
}, 250);
export async function stop() {
  clearInterval(timer);
  await session.stop();
}
```

The page needs only `<video muted playsinline width="640" height="480"></video>` and `<p id="hr"></p>`. Working means `session.backendMode === "wasm"`, `session.faceTrackingMode === "face_mesh"` and the screen reads "Measuring" until a still, lit face has been in view for about 30 s (often sooner; a number never needs more than 30 s of face time, and a face that leaves the frame stops the clock). React StrictMode runs an effect twice in development: stop the session in the cleanup and ignore a start that finished after the cleanup.

Do not:
- show `getMetrics().reading.bpm` yourself. Push it through `PulseDisplay` as above, which decides what the person sees and when.
- give a page element the id `dbg` (or any id that is also a global the face finder reads): the browser makes it a global and the face finder fails with `dbg is not a function` (`face_mesh_init_failed`), after which the page stays on "Measuring".
- judge success by `bpm != null`. Check `backendMode`, `faceTrackingMode` and `session.getState()` (an object: `status` is `running`, `degraded` or `failed`, with `phase`, `terminal` and the reason; log it with `JSON.stringify`); a `degraded` state names the cause in `onError`.
- set `faceMesh: "off"` with the pulse check on.
- send camera frames or readings to a server. The package sends nothing off the device; it only loads its own files (engine, face finder) from your origin.

## What a reading means

A session shows a rate only while the
camera shows a real pulse on a face (the pulse check), so on the kinds where the pulse check runs (see the per-kind table) a face with no pulse, a photo or an empty frame is held back from a rate. The display's first
number is the one exception: at about 30 s of face time (never before 25 s) it shows the best estimate it has, so a photo can show a number then. This needs the app to pass `best` to `display.push` (the host does; see the sample below).

## Install

```bash
npm install @elata-biosciences/rppg-web
```

The package is ESM only: use `import`, not `require`.

Serve `pkg/rppg_wasm.js` and `pkg/rppg_wasm_bg.wasm` and pass `wasmJsUrl` and `wasmBinaryUrl` when the app is deployed
under a sub-path (see Vite Config below).

## Entry points and status

| Entry point | What it holds | Stability |
| --- | --- | --- |
| `@elata-biosciences/rppg-web` | The public API: every name the root exports. | Covered: a breaking change to it needs a major release. |
| `@elata-biosciences/rppg-web/guide` | `PulseGuide`, the one instruction to show the person. | Covered. |
| `@elata-biosciences/rppg-web/camera` | Camera helpers (`keepScreenOn`, `watchCameraReturn`, `hdFallback`, the grey-camera switch). | Covered. |
| `@elata-biosciences/rppg-web/client` | `connect`: an app asks a host for metrics and receives readings. No engine, camera code or face finder. | Covered. |
| `@elata-biosciences/rppg-web/host` | `createRppgHost`: the camera, engine and display behind the client, and the recording writer and reader (`serializePulseCheckRecording`, `parsePulseCheckRecording`). | Not covered: it may change in a minor release. |

Added to the root over the engine API: `PulseDisplay`, `PULSE_DISPLAY_RECOMMENDED` and the types `PulseDisplayView`,
`ReadingLevel`, `PulseReading` and `PulseCheckState` (what to put on screen); `kindDisplayOptions`,
`kindReadingDisplayOptions` and the types `KindDefaults` and `KindDisplayOptions` (the per-kind display settings);
`clearLastReading` and the types `LastRateStore` and `LastReading` (the kept last reading); `DEFAULT_LANDMARKER_ASSET_BASE`,
`GOOGLE_HOSTED_LANDMARKER` and the type `LandmarkerAssets` (where the face landmarker loads from); and
`PUBLISHED_FRAMING_THRESHOLDS` (the earlier framing hint). The background and passive reading: `BACKGROUND_HOLD_MS`, `BACKGROUND_MAX_BURST_MS` and the types `BackgroundBurst`, `PassiveOptions` and `PassiveReading`.

## Client and host

An app asks for metrics through the client; the host owns the camera, the engine and the pulse check, and draws the
camera preview and the guidance line in `mount`. Inline, both run in the app's page:

```ts
import rppgWasmJsUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm.js?url"; // Vite; the same two files as the Quickstart
import rppgWasmBinaryUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm_bg.wasm?url";
import { createRppgHost } from "@elata-biosciences/rppg-web/host";
import { connect } from "@elata-biosciences/rppg-web/client";

const host = createRppgHost({
  mount: document.getElementById("camera")!,
  assets: { wasmJsUrl: rppgWasmJsUrl, wasmBinaryUrl: rppgWasmBinaryUrl }, // without these the host loads /pkg/... and a build under another path gets no reading
});
const elata = await connect({ inline: host });
elata.capabilities; // { protocol: 1, kind, metrics: { heart_rate: "on", hrv: "off", eeg: "off" } }
await elata.start(); // opens the camera; rejects with code denied, no_camera, not_supported or failed
const off = elata.subscribe("heart_rate", (r) => console.log(r.value, r.state, r.ageMs));
// later
off();
await elata.stop(); // the camera closes when the last client stops
```

A reading is `{ metric, value, unit, state, ageMs, level, guidance?, faceMs? }`: `value` is the number to show or null, `state`
and `ageMs` say whether it is live or held and how old it is, and `guidance` is the `./guide` advice code when the person
must act. `level` (low, medium, high or null) is for the app's own logic; the host never draws it. Every message carries
`protocol: 1` and only numbers, strings and plain objects; a message in another protocol is refused. In an app frame,
`connect({ appId, want: ["heart_rate"] })` takes the port the shell hands it with `host.serve(iframe, { appId })`.

`faceMs` (optional) is the face-in-view time in milliseconds the host has counted since the camera opened; it never
decreases while the camera is open, so an app can draw a bar toward the first number from it:

```ts
elata.subscribe("heart_rate", (r) => {
	if (r.value == null && r.faceMs != null) drawBar(Math.min(1, r.faceMs / 30000));
});
```

## The pulse check

`pulseCheck` is on unless set to `false`. With it, `getMetrics().bpm` is the rate the check shows: a rate proven by a
streak of windows that agree on one pulse across the forehead and both cheeks, then held while the newest windows still
carry it. `pulseCheck: false` gives the engine's own rate, unchecked, as before this release.

The check runs eleven rules whose defaults are set per device kind (below). They are not session options: a session reads
its device kind and runs that kind's rules.

| Rule | What it does | Default |
| --- | --- | --- |
| `screenLight` | A window in which one light steps on all three face regions alike (a screen showing video) is not counted toward the proof. | On, except Windows Chromium and iPhone WebKit. |
| `clearWindows` | A building number counts only windows that clearly pick one rate. | On, except Mac Safari and Windows Firefox. |
| `coherentStart` | A new number shows only when most window rates of the last 30 s lie near it: a pulse stays put while noise wanders. | On, except Mac Safari and Windows Firefox. |
| `steadyLight` | A building number waits while the light on the face stepped several times in its window. | On, except Mac Safari and Windows Firefox. |
| `tracker` | One tracker over heart-rate bins, read from every face patch, decides whether a number shows and what it is. | Off, except Windows Chromium and iPhone WebKit. |
| `localSpread` | Each second of the line is scaled by its own spread, so a moment of head movement does not set the noise floor of the whole window. | Off, except Windows Chromium and iPhone WebKit. |
| `blinkGate` | No rate until the eyes have blinked once since the face appeared: a photo does not blink. Needs the face mesh. | On for iPad WebKit, Android Firefox, Mac Chromium, Mac Firefox and every other system; off for Windows Chromium and Firefox, iPhone WebKit, Android Chromium and Mac Safari. |
| `roomLight` | A rate the room in the frame's upper corners carries (a lamp) is withheld. | On for iPad WebKit, Android Firefox, Mac Chromium, Mac Firefox and every other system; off for Windows Chromium and Firefox, iPhone WebKit, Android Chromium and Mac Safari. |
| `lightTaint` | A window whose rate the wall beside the face carries is not counted toward the proof. | On for iPad WebKit, Android Firefox, Mac Chromium, Mac Firefox and every other system; off for Windows Chromium and Firefox, iPhone WebKit, Android Chromium and Mac Safari. |
| `slowDouble` | A line at twice a slow heart's rate (30 to 47 bpm) is withheld instead of shown as the double. | On for iPad WebKit, Android Firefox, Mac Chromium, Mac Firefox and every other system; off for Windows Chromium and Firefox, iPhone WebKit, Android Chromium and Mac Safari. |
| `heldFrames` | A window of a picture that holds still between updates (a frozen or low-bitrate stream) is not counted. | On for iPad WebKit, Android Firefox, Mac Chromium, Mac Firefox and every other system; off for Windows Chromium and Firefox, iPhone WebKit, Android Chromium and Mac Safari. |

## Per device kind

A session reads its device kind, the operating system plus the browser engine (Windows Chromium, iPhone WebKit, Mac
Safari, ...), from the browser, or from the `device` option. `session.getKindDefaults()` says which kind, rules and
display were used. The display for the kind is `kindReadingDisplayOptions(kind)` (`kindDisplayOptions(kind)` without the level cuts): `PULSE_DISPLAY_RECOMMENDED` with its 5 s
median everywhere, and a 3 s smoother with a 2 bpm band in place of the median on Windows Chromium and Android Chromium.
On every Mac the face finder runs on every frame; elsewhere the frames between finder runs reuse its landmarks.

```ts
import { createRppgSession, kindReadingDisplayOptions, PulseDisplay } from "@elata-biosciences/rppg-web";

const session = await createRppgSession({ video });
const kd = session.getKindDefaults();
const display = new PulseDisplay(kd ? { ...kd.display, levelCuts: kd.levelCuts } : kindReadingDisplayOptions());
```

## Guidance, camera helpers and the last reading

```ts
import { createRppgSession, kindReadingDisplayOptions, PulseDisplay } from "@elata-biosciences/rppg-web";
import { PulseGuide } from "@elata-biosciences/rppg-web/guide";
import { keepScreenOn, watchCameraReturn } from "@elata-biosciences/rppg-web/camera";

const session = await createRppgSession({ video, pulseCheckResume: previous?.getPulseCheckResume() });
const kd = session.getKindDefaults();
const display = new PulseDisplay(kd ? { ...kd.display, levelCuts: kd.levelCuts } : kindReadingDisplayOptions());
const last = session.getLastReading(); // the person's last reading on this device (null when it is over 24 h old)
if (last) display.setLast({ bpm: last.bpm, atMs: last.atEpochMs }); // shown with its age until a new number
const guide = new PulseGuide();
const release = keepScreenOn(navigator, document, () => {});
const stop = watchCameraReturn(() => stream.getVideoTracks()[0], restartCamera);

setInterval(() => {
  const now = Date.now();
  const m = session.getMetrics();
  const rd = m.reading ?? null;
  display.push(now, rd?.bpm ?? null, rd?.tier ?? null, rd?.bpm ?? null, rd?.source ?? null); // `best` (4th) turns on the first number at about 30 s of face time
  const view = display.view(now, m.faceInView);
  const { text } = guide.next(now, session.getGuideInput(now), view.kind === "live");
  render(view, text); // text is null unless the person must do something: add light, center the face, hold still
}, 250);
```

- `PulseGuide` gives one instruction, held before it changes, shown only when the person must act and never over a
  live number. `session.getGuideInput()` gathers what it needs.
- `keepScreenOn`, the grey-camera switch (`isGreyFrame`, `otherCamera`), `hdFallback` and `watchCameraReturn`: keep a
  phone awake while reading, move off an infrared camera, drop from HD when the device cannot keep up, and restart a
  camera the browser stopped while the page was hidden.
- `pulseCheckResume` hands a rate across a camera restart. It only gates: the number shown is always the face's own
  reading.

### What the session stores on the device

With `rememberRate` (on unless `false`) the session keeps the person's proven rate of each recent session (up to 400 sessions; a rate older than a year is never used, though it stays stored until newer sessions push it out; each entry is a rate and the times it was taken, and nothing else),
in `localStorage` on this device. It is never sent anywhere. The next session starts from it, so the first number comes
sooner when the heart is near it, and `getLastReading()` gives it for the display. Pass `rememberRate: { store }` to
keep it in the app's own storage (any object with `getItem` and `setItem`, and `removeItem` if it has one), or
`rememberRate: false` to keep nothing. `clearLastReading(store?)` deletes the kept reading, for a "forget my data"
control; it returns false when there was no storage to clear. A private window or blocked storage only means no prior.

## What to put on screen

`PulseDisplay` turns the shown numbers into what the screen shows, so every app shows the same thing. Push the
reading as the Quickstart does (`display.push(now, rd?.bpm ?? null, rd?.tier ?? null, rd?.bpm ?? null, rd?.source ?? null)` with `rd = session.getMetrics().reading`; this is what the host does). The short form, `display.push(now, session.getMetrics().bpm)`, shows only numbers the pulse check has proven and never the first number at about 30 s. `view(now, faceInView)` gives `measuring`, `live` (the median of the recent numbers, smoothed and changing at most every few seconds with `kindDisplayOptions`), `recent` (no new number for over 5 s, up to 10 s for a bare `PulseDisplay` and up to 30 s with `kindDisplayOptions`: show it greyed) or `last` (older: show it with its
age, `agoS`). It changes no reading. `display.faceTimeMs()` is the face-in-view time the display has counted, in
milliseconds (the same clock as `faceMs` on `./client`): an app that wants a bar toward the first number draws it from
that, or from nothing, as it likes.

## Recording what the check was fed, and replaying it

`recordPulseCheckInputs: true` keeps what the check was fed, bounded. The format is JSON with
`format: "rppg-web/pulse-check-inputs"`. Write and read it with `serializePulseCheckRecording` and
`parsePulseCheckRecording`, imported from `@elata-biosciences/rppg-web/host` (plain `JSON.stringify` loses `NaN` and
`-0`); a parse refuses another format or version. The format carries its own `version` and is not covered by the stability
promise.

## The engine and the session

TypeScript wrapper for the Elata rPPG pipeline.

### What This Package Is

This package provides:

- `createRppgSession()` as the recommended browser integration entrypoint
- `RppgProcessor` for lower-level sample ingestion and metrics work
- packaged browser WASM backend loading from `/pkg`
- advanced helpers such as `DemoRunner` and frame sources

## When To Use It

**Abstraction level: managed session.** This package owns the camera capture
loop, WASM loading, face ROI, diagnostics, and lifecycle for you: you call
`createRppgSession()` and poll `getMetrics()`.

Use `@elata-biosciences/rppg-web` when you want:

- browser-side rPPG processing with a managed camera session
- packaged WASM backend loading without wiring the low-level runtime yourself
- built-in diagnostics, graceful degradation, and lifecycle management

## Install

```bash
pnpm add @elata-biosciences/rppg-web
npm install @elata-biosciences/rppg-web
```

**Using a local `file:` path** (monorepo or local dev)? You must build the
WASM backend before running `pnpm install` in your app: `file:` installs copy
whatever is on disk at the time. Run `build:wasm` first:

```bash
pnpm --dir packages/rppg-web run build:wasm  # requires Rust + wasm-bindgen
cd your-app && pnpm install
```

The published npm package includes pre-built `pkg/` assets: this step is only
needed when working from the repo source.

## Requirements

- Node.js `>= 20` for builds, tests, and demos
- modern browser with WebAssembly support for the default backend
- TypeScript 5.7 or newer when you use the type declarations (checked with 5.9 under `node16` and `bundler` resolution); the WASM declarations carry their own `esnext.disposable` reference, so `skipLibCheck: false` works with any `lib`
- optional MediaPipe FaceMesh for face-ROI demo helpers

**Building the WASM backend from source** (not needed when installing from npm):
- Rust toolchain (`rustup`, `cargo`)
- `wasm-bindgen-cli` (`cargo install wasm-bindgen-cli`)
- Run `pnpm --dir packages/rppg-web run build:wasm` to compile and place assets in `pkg/`

## Vite Config

### WASM asset placement

The default session loader fetches WASM files from `/pkg/rppg_wasm.js` and
`/pkg/rppg_wasm_bg.wasm`. In a Vite app, place those files under `public/pkg/`
so they are served at that path:

```
your-app/
  public/
    pkg/
      rppg_wasm.js
      rppg_wasm_bg.wasm
```

The built assets live in `node_modules/@elata-biosciences/rppg-web/pkg/` after
an npm install. Copy or symlink that directory into your app's `public/` folder,
or use the import-based options below to let Vite manage the asset URLs instead.


### Dynamic import restriction

Vite 7 blocks `import(url)` for files served from `/public`, which is where
most projects place the `pkg/` WASM assets. **If you skip this step, the WASM
engine does not start:** `backendMode` is `"unavailable"`, and in this build
`onError` receives `backend_init_failed` with each URL it tried and the error
that URL failed with. The same happens in a production build deployed under a
sub-path (`/app/`, a GitHub Pages project site), because the default loader asks
for the root-absolute `/pkg/rppg_wasm.js`; Options A and B below work there too.
Two approaches to fix it:

**Option A: vite-plugin-wasm (recommended)**

```bash
npm install -D vite-plugin-wasm
```

```ts
// vite.config.ts
import { defineConfig } from "vite";
import wasm from "vite-plugin-wasm";

export default defineConfig({
  plugins: [wasm()],
  // Vite 6 and earlier: their default build target has no top-level await, which the
  // example below uses. Vite 7 and later need no target.
  build: { target: "es2022" },
});
```

Do not add `vite-plugin-top-level-await`: with `@swc/core` 1.16.0 or later its
production build fails ("missing field `type`") on this package, which uses
dynamic `import()`, and with Vite 8 it does not load at all.

Then import the WASM JS bundle statically and pass it as `wasmImporter`:

```ts
import * as rppgWasm from "@elata-biosciences/rppg-web/pkg/rppg_wasm.js";
import { createRppgSession } from "@elata-biosciences/rppg-web";

const session = await createRppgSession({
  video: videoEl,
  wasmImporter: () => Promise.resolve(rppgWasm),
});
```

**Option B: explicit URL imports (no extra plugins)**

```ts
import rppgWasmJsUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm.js?url";
import rppgWasmBinaryUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm_bg.wasm?url";
import { createRppgSession } from "@elata-biosciences/rppg-web";

const session = await createRppgSession({
  video: videoEl,
  wasmJsUrl: rppgWasmJsUrl,
  wasmBinaryUrl: rppgWasmBinaryUrl,
});
```

Option B works because Vite resolves `?url` imports to fingerprinted asset
URLs at build time, bypassing the public directory restriction entirely.

## Usage

Minimal camera → BPM loop:

```ts
import { createRppgSession } from "@elata-biosciences/rppg-web";

// 1. Acquire camera and attach to a video element
const stream = await navigator.mediaDevices.getUserMedia({ video: true });
const video = document.createElement("video");
video.srcObject = stream;
await video.play();

// 2. Start an rPPG session
const session = await createRppgSession({
  video,
  backend: "auto",
  faceMesh: "auto",
});

// 3. Poll for BPM
const interval = setInterval(() => {
  const metrics = session.getMetrics();
  if (metrics?.bpm != null) {
    console.log("BPM:", metrics.bpm.toFixed(1));
  }
}, 1000);

// 4. Cleanup when the page goes away
window.addEventListener("pagehide", () => {
  clearInterval(interval);
  void session.stop();
});
```

Expect 20 to 40 seconds of a still, lit face before the first BPM: the pulse
check shows a rate only once the face regions agree on it.

> **If BPM is always null:** check `session.backendMode` before assuming bad
> signal. If it is `"unavailable"`, the WASM assets did not load. `onError`
> receives `backend_init_failed` with each URL that was tried and why it
> failed, `session.lastError` holds it, and `session.getState()` reads `degraded`. The
> pulse check does not need the WASM, so with it on its rate can still come;
> with `pulseCheck: false` the engine falls back to its JavaScript estimators,
> which still give a rate but are not the build's measured path. See the
> [Vite Config](#vite-config) section above.

If you need a single boolean for UI gating (e.g. "show the BPM display"),
use `createRppgAppAdapter().canPublish` instead of polling `getMetrics()`
directly: it handles the backend check, confidence threshold, and warmup
window in one place.

With diagnostics:

```ts
const session = await createRppgSession({
  video: videoEl,
  sampleRate: 30,
  backend: "auto",
  faceMesh: "auto",
  onDiagnostics: (diagnostics) => {
    console.log(diagnostics.state.status, diagnostics.faceTrackingMode);
    console.log(diagnostics.framesSeen, diagnostics.totalSamplesReceived);
    console.log(diagnostics.issues, diagnostics.processorFailure);
  },
  onError: (error) => {
    console.error(error.code, error.message);
  },
});

console.log(session.getMetrics());
```

`createRppgSession()` owns the packaged WASM init, FaceMesh loading, frame
capture loop, ROI handling, diagnostics emission, and cleanup. If WASM is not
available and you use `backend: "auto"`, the session falls back to an
`unavailable` backend mode and reports that state through diagnostics instead of
failing silently.

## Which API To Use

| API | Use when |
|-----|----------|
| `createRppgSession()` | Starting point for most browser apps: handles WASM init, frame capture, ROI, diagnostics, and cleanup. |
| `createManagedRppgSession()` | Same as above, plus automatic restart after terminal processor failures. |
| `createRppgAppAdapter()` | You want a single app-facing snapshot (status, BPM, `canPublish`, trace) to drive UI state: use this instead of calling `getMetrics()` yourself and writing the gating logic. |
| `createRppgAppMonitor()` | You want the SDK to own the update loop entirely: it polls on an interval and pushes snapshots to a subscriber, so you don't write any `setInterval` + `getMetrics()` code at all. |
| `RppgProcessor` / `DemoRunner` | You need custom capture orchestration or rendering that the session helpers don't cover. |

If you're unsure, start with `createRppgSession()` and a `setInterval` +
`getMetrics()` poll. Reach for the adapter/monitor when you want the SDK to
own that loop.

## Recommended Vs Advanced

Recommended:

- Use `createRppgSession()` for browser apps that need camera capture, packaged WASM loading, ROI handling, diagnostics, and cleanup.
- Use `createManagedRppgSession()` when you also want automatic restart after terminal processor failures.
- Use `RppgProcessor` only when you intentionally want low-level sample ingestion and already own the surrounding orchestration.

Advanced:

- Drop to `RppgProcessor`, `DemoRunner`, frame sources, or generated WASM bindings only when you need custom orchestration that the session helper does not cover.
- If you are debugging the SDK itself, compare against `createRppgSession()` first so you know whether the problem is in your app wiring or lower-level runtime behavior.

`loadWasmBackend()` looks for packaged WASM bundles at common paths such as
`/pkg/rppg_wasm.js` and `/rppg_wasm.js`.

If you want to inject your own backend, it must expose
`newPipeline(sampleRate, windowSec)` and return an object with `push_sample`
and `get_metrics` or camelCase equivalents.

## Key Exports

- `createRppgSession`
- `createManagedRppgSession`
- `RppgSession`
- `RppgProcessor`
- `DemoRunner`
- `MediaPipeFrameSource`
- `MediaPipeFaceFrameSource`
- `loadWasmBackend`
- `computeWaveformPeriodicityProfile`
- `computeTraceWaveformDebug`
- `normalizeRppgError`
- `createRppgAppAdapter`
- `createRppgAppMonitor`
- `ensureVideoPlaying`
- `replayBayesSession`
- `CaptureConfidenceScorer`

The framing hint (`createRppgAppAdapter`) asks a person to move closer only under 0.12 of the frame, judged against the
frame's longer side. `createRppgAppAdapter({ gating: { framingThresholds: PUBLISHED_FRAMING_THRESHOLDS } })` restores the
earlier thresholds.

## Capture Confidence (motion + lighting)

rPPG is fragile under motion and bad lighting, and the classic failure is a
calibration bar that silently freezes. `CaptureConfidenceScorer` turns that into
honest UX: a 0..1 confidence in the **capture environment**, separate from the
pulse-domain `confidence`/`signal_quality`, plus the limiting factor
(`"motion"` vs `"lighting"`) and actionable reason codes, so you can gate
calibration and tell the user exactly what to fix.

```ts
import { CaptureConfidenceScorer } from "@elata-biosciences/rppg-web";

const capture = new CaptureConfidenceScorer();
// Per processed frame (everything optional: it degrades to what you have):
const c = capture.push({ landmarks, faceBox, motion, clipRatio, skinRatio, meanLuma });
// c.score, c.motion, c.lighting, c.limiting, c.reasons, c.ready
```

Or let `RppgProcessor` carry it for you: call `proc.pushCaptureFrame(sample)` each
frame and read the `capture_confidence` / `capture_motion` / `capture_lighting` /
`capture_limiting` fields from `getMetrics()`. `BaselineCalibrator.push(bpm, hrv,
quality, capture)` then gates intake on it: progress *pauses* (never retreats)
with `calibrator.stallReason` naming the fix instead of leaving a frozen %.

The motion half ports the open features (TI / FMX / FMY / FSM) from
Arevalillo-Herráez et al., _Motion-Based Confidence Score…_, J. Med. Syst. (2026)
50:82, combined by a transparent noisy-OR weighted by the paper's published
correlations. The lighting term is our extension (the paper is motion-only). The
paper's trained classifier is intentionally **not** reproduced here.

## Session Diagnostics

```ts
import {
  createRppgSession,
  type RppgSessionDiagnostics,
} from "@elata-biosciences/rppg-web";

const session = await createRppgSession({
  video: videoEl,
  onDiagnostics: (diagnostics: RppgSessionDiagnostics) => {
    console.log(diagnostics.roiSource, diagnostics.processorMethod);
    console.log(diagnostics.lastSampleAgeMs, diagnostics.issues);
  },
});

console.log(session.lastError);
```

Every session diagnostics payload includes:

- `framesSeen`, `droppedFrames`, and `lastDropReason`
- `roiSource` and `processorMethod`
- `totalSamplesReceived`, `windowSampleCount`, and `lastSampleAgeMs`
- processor issue codes such as `no_samples_yet`, `insufficient_window`, and `low_skin_ratio`
- session-level issues such as `backend_unavailable`
- `state` with `running`, `degraded`, or terminal `failed` status
- `processorFailure` when a fatal backend exception poisons the WASM pipeline
- `lastError` when capture, FaceMesh, or processor work fails

**Warmup indicator:** During the ~10 second warmup window, `diagnostics.issues`
contains `insufficient_window`. Once that clears, the processor has enough
samples for a BPM estimate. `diagnostics.windowSampleCount` gives the raw
sample count if you want to show a progress indicator.

**FaceMesh fallback:** `faceMesh: "auto"` falls back to `video_frame` mode if
MediaPipe fails to load. Check `diagnostics.faceTrackingMode` to see which
mode is active: `"face_mesh"` or `"video_frame"`.

**Face landmarker files (same origin by default):** the landmarker's files load
from the page's own origin, `/elata-rppg/landmarker/` (`DEFAULT_LANDMARKER_ASSET_BASE`):
`vision_bundle.mjs`, `vision_bundle.cjs` and `wasm/` from `@mediapipe/tasks-vision`
0.10.18, and `face_landmarker.task`. Serve them there, or pass
`landmarkerAssets: { assetBase: "/your/folder" }` to `createRppgSession`. No request goes to a third-party host unless you opt in with
`landmarkerAssets: GOOGLE_HOSTED_LANDMARKER` (jsDelivr and Google Cloud Storage).
If the files are missing the session falls back to `video_frame` mode.

**Serving those files automatically:** `npm i -D @mediapipe/tasks-vision@0.10.18`, then run
`npx elata-rppg-assets public` in your build (e.g. `"prebuild": "elata-rppg-assets public"`).
It copies the bundle and WASM from `node_modules` into `public/elata-rppg/landmarker/` and
downloads `face_landmarker.task` from Google's model URL, checked against a pinned sha256 (it
fails on a mismatch); this package ships no model weights. Re-runs make no request once the file is in place.

**Browsers with no WebGL (no extra request elsewhere):** the landmarker needs WebGL. With `faceMesh: "auto"` the
session asks for a WebGL context first; when there is none (hardware acceleration off, a blocklisted GPU, some
virtual machines) it loads a WebGL-free face box finder instead, from the page's own origin, `/elata-rppg/nowebgl/`
(pass `noWebglAssets: { assetBase: "/your/folder" }` to `createRppgSession`, or `assets.nowebgl` to
`createRppgHost`). With WebGL nothing changes and that folder is never requested. To serve it, also
`npm i -D onnxruntime-web@1.31.1` before `elata-rppg-assets`: it then copies `ort.wasm.min.mjs`,
`ort-wasm-simd-threaded.mjs` and `ort-wasm-simd-threaded.wasm` from it and downloads `ultraface-rfb-320.onnx`
(UltraFace RFB-320, MIT, from the ONNX model zoo, pinned sha256): about 16 MB, 5 MB gzipped, fetched only by a
browser with no WebGL. Without onnxruntime-web the command skips that folder. On the box finder blinks are not
checked (a box has no eyes). If the box finder cannot load, `getGuideInput()` carries `noFaceFinder: true` and the
guide's advice is `no_face_finder` ("Use a different browser to get a reading"), the reading's `guidance` too.

**Model licence:** `face_landmarker.task` is Google's MediaPipe Face Landmarker (BlazeFace detector, Face Mesh V2 landmarks, blendshape head), licensed Apache 2.0 per Google's bundled model cards. Model card and files: <https://huggingface.co/litert-community/MediaPipe-FaceLandmarker> (byte-identical to Google's `storage.googleapis.com/mediapipe-models` file). It runs on the device and sends nothing.

**Multi-ROI fusion (on by default):** in `face_mesh` mode the session runs CHROM +
bandpass independently on the forehead and both cheeks and blends them by in-band
spectral SNR, so glare/hair/glasses-glint or partial occlusion on one region no
longer poisons the pulse. It falls back automatically to the single aggregated-ROI
path in `video_frame` mode or when the skin mask is off. Disable with
`multiRoiFusion: false`. Runner diagnostics expose `lastFusionWeights` (per-region,
SNR-driven), `lastFusedSnr`, and `lastProcessorMethod: "fused"`. The fuser takes one step
per camera frame, as published.

### Versioned ROI profiles

ROI geometry and pixel selection are separate, versioned contracts. Normal
applications should omit both options and retain the existing SDK behavior.
Replay studies and learned models can select a frozen profile explicitly:

```ts
import {
  RGB_WEIGHTED_V1_PIXEL_SAMPLER,
  MCD_PROXY_INPUT_V1_PROFILE,
  createRppgSession,
} from "@elata-biosciences/rppg-web";

const session = await createRppgSession({
  video: videoEl,
  faceMesh: "auto",
  roiGeometryProfile: MCD_PROXY_INPUT_V1_PROFILE,
  roiPixelSampler: RGB_WEIGHTED_V1_PIXEL_SAMPLER,
});
```

The built-in profiles have deliberately narrow meanings:

| Profile | Contract |
|---------|----------|
| `ELATA_FACE_YCBCR_V1_PROFILE` | Current SDK forehead/cheek geometry; default. |
| `MCD_PROXY_INPUT_V1_PROFILE` | Frozen five-ROI geometry used by the waveform proxy model. |
| `FOREHEAD_RECT_V1_PROFILE` | Landmark-anchored forehead rectangle for the reference app live-pipeline replay and ablation. |
| `ELATA_YCBCR_V1_PIXEL_SAMPLER` | SDK YCbCr skin predicate and fallback semantics. |
| `RGB_WEIGHTED_V1_PIXEL_SAMPLER` | the reference app normalized-RGB skin predicate with center weighting. |

Geometry and sampling profiles are independent because the waveform model's input
geometry and the the reference app live forehead ROI are not the same algorithm. Keep
the model's expected profile ID with its artifact metadata. `sampleRppgRoi()`
emits the versioned `elata.rppg.roi-sample/v1` boundary with RGB, raw skin
fraction, compatibility skin fraction, clipping, luminance statistics, and both
profile IDs.

### Experimental Bayesian ambiguity penalty

The default tracker remains unchanged. To reduce confidence when estimators
strongly disagree, pass a validated, versioned configuration:

```ts
const session = await createRppgSession({
  video,
  bpmTrackerConfig: {
    schema: "elata.rppg.bpm-tracker-config/v1",
    id: "ambiguity-v1",
    ambiguityPenalty: { enabled: true, spreadStartBpm: 18, spreadRangeBpm: 90, maxPenalty: 0.28 },
  },
});
```

Metrics expose `bayes_ambiguity` and `bayes_tracker_config_id`. Invalid or
out-of-range configurations are rejected during session creation.

Advanced integrations may pass a `bpmEvidenceQualityProvider`. Its per-source
multipliers and ambiguity penalty are bounded by the SDK; missing, non-finite,
or thrown results become neutral. Keep learned trust artifacts outside this
package and provide them through this interface.

### Experimental waveform reconstruction

Learned reconstruction is an optional diagnostic plugin and never replaces the
deterministic BPM path:

```ts
const session = await createRppgSession({
  video,
  faceMesh: "auto",
  roiGeometryProfile: MCD_PROXY_INPUT_V1_PROFILE,
  roiPixelSampler: RGB_WEIGHTED_V1_PIXEL_SAMPLER,
  experimental: {
    waveformReconstructor,
    inferenceIntervalMs: 1000,
    useReconstructedBpmEvidence: false,
  },
});
```

The SDK builds the frozen five-ROI, 15-channel window, runs inference outside
the frame callback, contains model failures, and exposes
`getModelDiagnostics()` and `getLatestWaveformReconstruction()`. `stop()`
aborts in-flight model work and releases its runtime; a later `start()`
reinitializes it. `dispose()` is terminal and idempotent. Diagnostics distinguish
insufficient/alignment/profile/channel input failures from model initialization,
inference, and output failures. A profile mismatch prevents window construction
rather than silently changing model preprocessing.

### Experimental morphology and physiology interpretation

`extractWaveformMorphology()` converts a filtered or reconstructed waveform
into source-labelled cycle features. Physiological trend proxies appear only
under `experimentalProxies` after reliability gates pass.

`normalizePhysiologyFeatures()` computes baseline-relative HR, HRV, and
respiration features without assigning labels. Pass those features to
`createPhysiologyInterpreter()` only if generic `baseline`, `activated`, or
`recovering` states are useful to your app. Its `activationScore` is
physiology-derived evidence, not facial affect, emotional valence, stress, or a
clinical measurement; use the affect helpers (`AffectTracker`, `fuseAffect`, `affectStress`, `classifyAffectLabel`,
exported from the root) separately when face-derived affect is actually intended.

Intentional `faceMesh: "off"` sessions use `video_frame` mode without being
reported as a FaceMesh failure. With the pulse check on (the default) they show
no heart rate, since there are no face regions to check: set `pulseCheck: false`
as well if you turn the face finder off. If a fatal processor exception occurs,
`session.state` switches to terminal `failed`, later metrics reads return safe
null/zero values, and the runner stops instead of continuing to reuse the same
backend instance.

If your app needs explicit asset control, `createRppgSession()` also accepts:

- `wasmJsUrl`
- `wasmBinaryUrl`
- `wasmImporter`
- `ensureVideoPlayback`
- `videoPlaybackTimeoutMs`

Those options let apps bypass guessed `/pkg/*` paths when bundler or deploy
layout needs explicit wiring.

## Managed Session

If your app wants a supervised lifecycle with retry-on-processor-failure, use
`createManagedRppgSession()`:

```ts
import { createManagedRppgSession } from "@elata-biosciences/rppg-web";

const managed = await createManagedRppgSession({
  video: videoEl,
  faceMesh: "auto",
  maxRetries: 3,
  retryDelayMs: 1500,
  onStateChange: (state) => {
    console.log(state.status, state.retryCount, state.lastError?.code);
  },
});

console.log(managed.state.status);
console.log(managed.getMetrics());
```

The managed wrapper sits above `RppgSession`; it does not replace the lower
level API when you want full lifecycle ownership.

## Public Trace Snapshot

If you want recent waveform/debug samples without reading internal processor
fields, use `getTraceSnapshot()`:

```ts
const trace = session.getTraceSnapshot(300);

console.log(trace.sampleRate, trace.windowSec);
console.log(trace.points);
console.log(trace.backendFailure);
```

`getTraceSnapshot()` is the supported way to read recent intensity/sample data
for debug panels or regression tooling.

If you also want peak/threshold-style waveform debug without reading processor
internals, use `computeTraceWaveformDebug()`:

```ts
import { computeTraceWaveformDebug } from "@elata-biosciences/rppg-web";

const waveform = computeTraceWaveformDebug(session.getTraceSnapshot(300));

console.log(waveform.peaks);
console.log(waveform.threshold);
```

## Error Normalization

Use `normalizeRppgError()` to convert raw session errors or degraded
diagnostics into stable app-facing categories and recovery guidance:

```ts
import { normalizeRppgError } from "@elata-biosciences/rppg-web";

const normalized = normalizeRppgError(session.lastError, session.getDiagnostics());

console.log(normalized?.code);
console.log(normalized?.message);
console.log(normalized?.guidance);
```

The helper covers cases such as:

- `wasm_init_failed`
- `face_tracking_init_failed`
- `camera_not_playing`
- `capture_failed`
- `canvas_unavailable`
- `processor_failed`
- `backend_unavailable`

## App Adapter

If you want a single app-facing snapshot for UI state, publish gating, trace
data, and stable messages, use `createRppgAppAdapter()`:

```ts
import {
  createManagedRppgSession,
  createRppgAppAdapter,
} from "@elata-biosciences/rppg-web";

const managed = await createManagedRppgSession({
  video: videoEl,
  faceMesh: "auto",
});

const adapter = createRppgAppAdapter();
const app = adapter.getSnapshot(managed);

console.log(app.status);
console.log(app.canPublish);
console.log(app.publishBpm);
console.log(app.message);
console.log(app.trace.points);
```

This is the recommended reference-adapter path before building a custom
`useRppg`-style state layer in your app.

If you want the SDK to own the polling/subscription loop too, use
`createRppgAppMonitor()`:

```ts
import {
  createManagedRppgSession,
  createRppgAppMonitor,
} from "@elata-biosciences/rppg-web";

const managed = await createManagedRppgSession({ video: videoEl, faceMesh: "auto" });
const monitor = createRppgAppMonitor(managed, { intervalMs: 500 });

const unsubscribe = monitor.subscribe((snapshot) => {
  console.log(snapshot.status, snapshot.publishBpm);
});

monitor.start();
```

## Video Playback Helper

If your app needs to coordinate autoplay/readiness explicitly before starting a
session, use `ensureVideoPlaying()`:

```ts
import { ensureVideoPlaying } from "@elata-biosciences/rppg-web";

await ensureVideoPlaying(videoEl, { timeoutMs: 5000 });
```

`createRppgSession()` uses the same helper internally by default.

## Low-Level Integration

If you need custom capture orchestration, the lower-level APIs are still
available:

- `loadWasmBackend()` for manual backend loading
- `RppgProcessor` for direct sample ingestion
- `DemoRunner`, `MediaPipeFrameSource`, and `MediaPipeFaceFrameSource` for advanced browser control

For most browser apps, prefer `createRppgSession()` and only drop lower if you
need custom lifecycle or rendering behavior.

## Version Compatibility

`@elata-biosciences/rppg-web` and `@elata-biosciences/eeg-web` are separate
packages with their own versions. Use the published version of each; their
release notes say which versions work together.

## Build And Dev Notes

**Using from source?** Run `pnpm --dir packages/rppg-web build` before
importing the package. The published npm release ships a pre-built `dist/`, but
a fresh clone does not. The `prepare` script handles this automatically after
`pnpm install`.

To also build the WASM assets (required for the `pkg/` directory and any
integration that loads WASM), run `pnpm --dir packages/rppg-web run build:wasm`
first. This requires Rust and `wasm-bindgen`.

**Using via `file:` path (monorepo or local integration)?** Run `build:wasm`
*before* running `pnpm install` in the consumer app. `file:` installs copy
whatever is on disk at install time: if `pkg/` doesn't exist yet, it won't
be included. The sequence is:

```bash
pnpm --dir packages/rppg-web run build:wasm  # builds pkg/ at package root
cd your-app && pnpm install                   # now pkg/ is copied in
```

From the repo root:

```bash
pnpm --dir packages/rppg-web run build:demo
pnpm --dir packages/rppg-web build
pnpm --dir packages/rppg-web test
```

To run the in-package demo:

```bash
pnpm --dir packages/rppg-web run start-demo
```

Useful explicit commands:

```bash
pnpm --dir packages/rppg-web run build:wasm
pnpm --dir packages/rppg-web run bundle:demo
pnpm --dir packages/rppg-web run start-demo:quick
```

Demo entry points after `start-demo` / `start-demo:quick`:

- `/index.html`: live camera demo with tracker and replay debug panels
- `/replay.html`: import a copied replay JSON blob or a raw replay session and inspect the summary offline

## Replay Workflow

The live demo can copy a replay JSON payload from its debug panel. That payload
is already a serialized `ReplayBayesSessionResult`, so it can be:

- pasted into the `/replay.html` page in the in-package demo
- stored with bug reports for tracker regressions
- compared across SDK versions to spot replay output changes

If you have a raw session payload shaped like `ReplayDebugSession`, the replay
page can also run `replayBayesSession()` on it and render the result.

## Package Layout

- `src/*.ts`: source edited in the repository (not in the package)
- `dist/*.js`: emitted runtime files
- `dist/*.d.ts`: emitted type declarations
- `pkg/*`: packaged WASM runtime assets
- `demo/*`: demo-only files in the repository (not in the package)

## Troubleshooting

- If `session.backendMode` is `unavailable`, make sure your app is serving the packaged `pkg/rppg_wasm.js` and `.wasm` assets.
- If you see "backend pipeline has no push_sample API", make sure you are using `createRppgSession()` or a backend created through the normalized wrappers rather than constructing generated bindings directly.
- If you hit `wasmrppgpipeline_new`, make sure the underlying WASM module was initialized before creating low-level pipelines and prefer the package helpers over raw generated constructors.
- If camera access fails, verify that the page has permission to use `getUserMedia` and that the browser supports the required APIs.

## Release Notes

For release flow, dist-tags, and recovery guidance, see
[docs/releasing.md](https://github.com/Elata-Biosciences/elata-bio-sdk/blob/main/docs/releasing.md).
