# @elata-biosciences/rppg-web

Heart rate from a webcam or phone camera, measured in the browser on the device (remote photoplethysmography, rPPG; MIT licence).

## Quickstart

"Measuring" on screen for up to 30 s of face time before the first number is normal, not a fault.

These three steps put a number on screen in a Vite 7 or later app. On Vite 6 or earlier add the `build.target` line under Vite Config below, which also covers other bundlers.

1. Install the package and its face finder, and copy the face finder files into your public folder:

```bash
npm install @elata-biosciences/rppg-web
npm install -D @mediapipe/tasks-vision@0.10.18
npx elata-rppg-assets public
```

`@mediapipe/tasks-vision` is an optional peer in `package.json`, so installing the package does not add it, but the face finder needs it: install it as above and run `npx elata-rppg-assets public` (put that in `"prebuild"` too). The command needs the network once to download the face finder model; the running page fetches nothing from other hosts. Skip it and the face finder never loads, `session.faceTrackingMode` reads `video_frame`, the pulse check never shows a rate, the page sits on "Measuring", and `onError` receives `no_face_finder_assets` once, its message naming `npx elata-rppg-assets public`.

If `npm install` stops with `ERESOLVE` naming `@mediapipe/tasks-vision`, the package asks for exactly 0.10.18 (the version its face finder files and the pinned model were made with), so install that exact version as above; a newer range in your own `package.json` conflicts with it. Do not force it with `--legacy-peer-deps` to a different version.

2. Put a video and a text line in `index.html`:

```html
<video muted playsinline width="640" height="480"></video>
<p id="hr"></p>
<script type="module" src="/src/main.ts"></script>
```

3. Start a session in `src/main.ts` and draw what `PulseDisplay` says:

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
  display.push(now, rd?.bpm ?? null, rd?.tier ?? null, rd?.bpm ?? null, rd?.source ?? null, m.trackerBpm);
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
  await session.dispose();
  for (const t of (video.srcObject as MediaStream).getTracks()) t.stop(); // the app opened the camera, so the app closes it
  video.srcObject = null;
}
```

`display.push(now, bpm, tier, best, source, tracker)` takes the time, the rate to show, its tier (how well the check has proven it), the best estimate there is, where the number came from, and the pulse tracker's rate. The session's `reading` is that best estimate with its tier, so the Quickstart passes `rd?.bpm` twice: as the rate, which goes on screen unless its tier is low, and as `best`, which the display keeps and falls back on for its first number at about 30 s and after a long gap (passing `best`, null included, turns that on). Pass `m.trackerBpm` as `tracker` as it is: on the device kinds with rule `trackerFirstNumber` (Windows Chromium, Android Chromium and Mac Chromium) it is the pulse tracker's rate until the first proven reading, and the number on screen follows it, held until it differs by more than 5 bpm; elsewhere, and once a reading is proven, it is absent and changes nothing. Pass it exactly as `m.trackerBpm`, never `m.trackerBpm ?? null`: any value other than `undefined`, `null` included, turns the follow on for every device kind, not only the three above, so on a kind without the rule leave the argument `undefined` or omit it (in a probe, `null` changed 6 of 71 views on iphone-webkit and mac-safari). The 5 bpm comparison is made after rounding to a whole number: held 70 and followed 75.4 (rounds to 75) holds; a difference of 5 holds and 6 switches. An app that leaves it out never gets that first-number behaviour.

When it works, `session.backendMode === "wasm"`, `session.faceTrackingMode === "face_mesh"`, and the screen reads "Measuring" until a still, lit face has been in view for about 30 s, often sooner. A number never needs more than 30 s of face time, and a face that leaves the frame stops that clock. React StrictMode runs an effect twice in development: stop the session in the cleanup and ignore a start that finished after the cleanup.

The browser console shows the face finder's own MediaPipe log lines on a healthy run: info lines, warnings, "GPU stall due to ReadPixels", and "INFO: Created TensorFlow Lite XNNPACK delegate for CPU." logged at error level. They are harmless; the package reports its own errors through `onError`.

## What a reading means

A session shows a rate from the pulse check only while a window's line stands above its noise and the three face regions agree on it. The check does not detect a photo or a screen replay of a face, so a face with no pulse can still get a number. The display's first number is the one exception: at about 30 s of face time (never before 25 s) it shows the best estimate it has, so a photo can show a number then. This needs the app to pass `best`, the fourth argument, to `display.push`, as the Quickstart and the host do. A rate the pulse check has proven does not wait for that clock: it shows as soon as it is proven, which can be sooner (17 s after the first camera frame in a test with a steady 72 bpm face video).

In `face_mesh` mode, after 1 s with no face `getMetrics()` reports no reading (`bpm: null`, reason `no_face`), and the window restarts when the face returns.

## Accuracy and limits

- The number is an estimate of heart rate from a camera. This package is not a medical device and is not for diagnosis,
  treatment or any medical decision.
- Accuracy depends on the light on the face, movement, the camera and its frame rate. A number can be wrong, and a
  number shown at the lowest level (`level: "low"`, tier 0) is the least sure.
- Below 6 camera frames a second the pulse check cannot confirm a rate. A number is still shown by the first-number
  rules (by 30 s of face time), and it can be wrong. In a replay of real recordings at old-device frame rates, 721 of
  1222 forced first numbers were within 5 bpm of a reference. Across all replays of real faces, 195 of 5363 comparisons
  with a reference showed about double or half the true rate.
- A starved camera (on, but under 2 analysed frames a second over the last 5 s): if no number is on screen yet, this
  session has no reading of tier 1 or more made while frames came at 6 a second or more (at most 5 minutes old), and no
  stored or earlier reading exists, the screen shows 72 bpm (source `"prior"`, tier 0) after about 20 s of face time
  (sooner when the session already holds an estimate), so a first number is on screen within 30 s. In that state a rate picked from the frames themselves was right 6 to 24%
  of lab seconds (14.6% by chance; an earlier version showed 42, right 0 of 7827), while 72 was right 40.7% of lab
  seconds. As a check on real people, 72 was within 5 bpm of 86 of 294 references (29.3%) in the received
  recordings that carry one: 23.8 to 26.9% on Windows Chromium, Android Chromium and iPhone WebKit, higher on Mac
  (Safari 15 of 18, Chromium 8 of 14), and 0 of 1 on Android Firefox and on Windows Firefox, where one reference each
  is too few to judge.

## Do not

- show `getMetrics().reading.bpm` yourself. Push it through `PulseDisplay` as above, which decides what the person sees and when.
- give a page element the id `dbg` (or any id that is also a global the face finder reads): the browser makes it a global and the face finder fails with `dbg is not a function` (`face_mesh_init_failed`), after which the page stays on "Measuring".
- judge success by `bpm != null`. Check `backendMode`, `faceTrackingMode` and `session.getState()` (an object: `status` is `running`, `degraded` or `failed`, with `phase`, `terminal` and the reason; log it with `JSON.stringify`); a `degraded` state names the cause in `onError`.
- set `faceMesh: "off"` with the pulse check on: with no face regions to check, it shows no rate. Turn both off together (`pulseCheck: false`).
- send camera frames or readings to a server. The package sends nothing off the device; it loads only its own files (engine, face finder) from your origin.

## Privacy and security

- On the device: every camera frame, face landmark, rate and reading is computed in the page (WebAssembly and the face
  finder) and is never sent anywhere. The package makes no request of its own except to load its engine and face finder
  files, from your origin by default (`/elata-rppg/landmarker/`, the two `pkg/` files). It sets no cookie, opens no
  socket, beacon or worker for telemetry, and registers no service worker.
- Opt-in only: `landmarkerAssets: GOOGLE_HOSTED_LANDMARKER` loads the face finder code from cdn.jsdelivr.net and its
  model from storage.googleapis.com, as versions before 1.0 did. Those hosts then see the visitor's IP address and time.
- Stored: one `localStorage` key, `elata-rppg:last-rate` (rates and their times, see "What the session stores on the
  device"). `rememberRate: false` stores nothing; `clearLastReading()` deletes it.
- The camera: the app opens it, so the app closes it (the Quickstart `stop()`); `createRppgHost` closes its own camera
  when the last client stops.
- Content Security Policy: the smallest policy that runs is `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'`.
  Without `'wasm-unsafe-eval'` neither WebAssembly module compiles and `onError` reports `backend_init_failed` and
  `face_mesh_init_failed`. With `backgroundFrames: true` add `worker-src 'self' blob:` (a frame-reading worker made from a
  Blob). No cross-origin isolation (COOP, COEP) is needed: nothing uses SharedArrayBuffer.
- To check it yourself: open DevTools, Network, tick "Preserve log", reload, allow the camera and wait for a number:
  every request is to your own origin. Application, Storage shows the one key.
- The full statements ship in the package: [PRIVACY.md](./PRIVACY.md) (what is read, loaded, stored and sent, and how to check it in DevTools) and [SECURITY.md](./SECURITY.md) (threat model, supported versions, how to report a vulnerability: security@elata.bio, never a public issue).

## Install

```bash
npm install @elata-biosciences/rppg-web
pnpm add @elata-biosciences/rppg-web
```

The package is ESM only: `require()` is refused, and CommonJS code loads it with `await import("@elata-biosciences/rppg-web")`. It needs a browser with WebAssembly and `getUserMedia`, and Node.js 20 or later for builds. The type declarations need TypeScript 5.7 or newer (checked with 5.9 under `node16` and `bundler` resolution); the WASM declarations carry their own `esnext.disposable` reference, so `skipLibCheck: false` works with any `lib`.

The npm package ships `dist/` and the built WASM in `pkg/`. From a clone of the repository (`src/` and `demo/` are not in the package), run `pnpm --dir packages/rppg-web run build:wasm` (Rust and `wasm-bindgen-cli`) and `pnpm --dir packages/rppg-web build` first; an app that installs it through a `file:` path copies only what is on disk at install time.

## Entry points and status

| Entry point | What it holds | Stability |
| --- | --- | --- |
| `@elata-biosciences/rppg-web` | The public API: every name the root exports. | Covered: a breaking change to it needs a major release. |
| `@elata-biosciences/rppg-web/guide` | `PulseGuide`, the one instruction to show the person. | Covered. |
| `@elata-biosciences/rppg-web/camera` | Camera helpers (`keepScreenOn`, `watchCameraReturn`, `hdFallback`, the grey-camera switch). | Covered. |
| `@elata-biosciences/rppg-web/client` | `connect`: an app asks a host for metrics and receives readings. No engine, camera code or face finder. | Covered. |
| `@elata-biosciences/rppg-web/host` | `createRppgHost`: the camera, engine and display behind the client, and the recording writer and reader (`serializePulseCheckRecording`, `parsePulseCheckRecording`). | Not covered: it may change in a minor release. |

Added to the root over the engine API: `PulseDisplay`, `PULSE_DISPLAY_RECOMMENDED` and the types `PulseDisplayView`, `CameraState` (the third argument of `view`),
`ReadingLevel`, `PulseReading` and `PulseCheckState` (what to put on screen); `kindDisplayOptions`,
`kindReadingDisplayOptions` and the types `KindDefaults` and `KindDisplayOptions` (the per-kind display settings);
`clearLastReading` and the types `LastRateStore` and `LastReading` (the kept last reading); `DEFAULT_LANDMARKER_ASSET_BASE`,
`GOOGLE_HOSTED_LANDMARKER` and the type `LandmarkerAssets` (where the face landmarker loads from); and
`PUBLISHED_FRAMING_THRESHOLDS` (the earlier framing hint). The background and passive reading: `BACKGROUND_HOLD_MS`, `BACKGROUND_MAX_BURST_MS` and the types `BackgroundBurst`, `PassiveOptions` and `PassiveReading`.

## Client and host

An app asks for metrics through the client. The host owns the camera, the engine and the pulse check, and draws the
camera preview and the guidance line in `mount`. Inline, both run in the app's page:

```ts
import rppgWasmJsUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm.js?url"; // Vite; the same two files as the Quickstart
import rppgWasmBinaryUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm_bg.wasm?url";
import { createRppgHost } from "@elata-biosciences/rppg-web/host";
import { connect } from "@elata-biosciences/rppg-web/client";

const host = createRppgHost({
  mount: document.getElementById("camera")!,
  assets: { wasmJsUrl: rppgWasmJsUrl, wasmBinaryUrl: rppgWasmBinaryUrl }, // without these the host loads /pkg/...; under another path start() rejects with code failed
});
const elata = await connect({ inline: host });
elata.capabilities; // { protocol: 1, kind, metrics: { heart_rate: "on", hrv: "off", eeg: "off" } }
await elata.start(); // opens the camera; rejects with code denied, no_camera, not_supported or failed (also when the engine did not load; message names the URLs)
const off = elata.subscribe("heart_rate", (r) => console.log(r.value, r.state, r.ageMs));
// later
off();
await elata.stop(); // the camera closes when the last client stops
```

A reading is `{ metric, value, unit, state, ageMs, level, guidance?, faceMs? }`. `value` is the number to show or null;
`state` and `ageMs` say whether it is live or held and how old it is; `guidance` is the `./guide` advice code when the
person must act. `level` (low, medium, high or null) is for the app's own logic, and the host never draws it. Every
message carries `protocol: 1` and only numbers, strings and plain objects; a message in another protocol is refused. In
an app frame, `connect({ appId, want: ["heart_rate"] })` takes the port the shell hands it with `host.serve(iframe, { appId })`.
The port goes only to the origin of the frame's `src` (pass `targetOrigin` for a `srcdoc` frame), so a frame that has
navigated elsewhere receives no readings.

`faceMs` is the face-in-view time in milliseconds the host has counted since the camera opened. It never decreases
while the camera is open, so an app can draw a bar toward the first number from it:

```ts
elata.subscribe("heart_rate", (r) => {
	if (r.value == null && r.faceMs != null) drawBar(Math.min(1, r.faceMs / 30000));
});
```

## The pulse check

`pulseCheck` is on unless set to `false`. With it, `getMetrics().bpm` is the rate the check shows: a rate proven by a
streak of windows that agree on one pulse across the forehead and both cheeks, then held while the newest windows still
carry it. `pulseCheck: false` gives the engine's own rate, unchecked.

The check runs seven rules. They are not session options: a session reads its device kind and runs that kind's
defaults.

| Rule | What it does | Default |
| --- | --- | --- |
| `screenLight` | A window in which one light steps on all three face regions alike (a screen showing video) is not counted toward the proof. | On, except Windows Chromium and iPhone WebKit. |
| `clearWindows` | A building number counts only windows that clearly pick one rate. | On, except Mac Safari and Windows Firefox. |
| `coherentStart` | A new number shows only when most window rates of the last 30 s lie near it. | On, except Mac Safari and Windows Firefox. |
| `steadyLight` | A building number waits while the light on the face stepped several times in its window. | On, except Mac Safari and Windows Firefox. |
| `tracker` | One tracker over heart-rate bins, read from every face patch, decides whether a number shows and what it is. | Off, except Windows Chromium and iPhone WebKit. |
| `localSpread` | Each second of the line is scaled by its own spread, so a moment of head movement does not set the noise floor of the whole window. | Off, except Windows Chromium and iPhone WebKit. |
| `trackerFirstNumber` | Until the first proven reading, a number on screen is the pulse tracker's rate (`Metrics.trackerBpm`, handed to `PulseDisplay.push` as `tracker`), held until the tracker differs from it by more than 5 bpm (compared after rounding to a whole number). It never changes a tier, a source, or when a number shows. | Off, except Windows Chromium, Android Chromium and Mac Chromium. |

## Per device kind

The device kind is the operating system plus the browser engine (Windows Chromium, iPhone WebKit, Mac Safari, and so
on), read from the browser or from the `device` option. `session.getKindDefaults()` returns the kind, its rules and its
display. `kindReadingDisplayOptions(kind)` is that display (`kindDisplayOptions(kind)` leaves out the level cuts):
`PULSE_DISPLAY_RECOMMENDED` with a 5 s median, except Windows Chromium and Android Chromium, which use a 3 s smoother
with a 2 bpm band. On every Mac the face finder runs on every frame; elsewhere the frames between finder runs reuse its
landmarks.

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
  display.push(now, rd?.bpm ?? null, rd?.tier ?? null, rd?.bpm ?? null, rd?.source ?? null, m.trackerBpm);
  const view = display.view(now, m.faceInView);
  const { text } = guide.next(now, session.getGuideInput(now), view.kind === "live");
  render(view, text); // text is null unless the person must act: add light, center the face, hold still
}, 250);
```

`PulseGuide` gives one instruction, held before it changes, shown only when the person must act and never over a live
number. `keepScreenOn` keeps a phone awake while reading; `isGreyFrame` and `otherCamera` move off an infrared camera;
`hdFallback` drops from HD when the device cannot keep up; `watchCameraReturn` restarts a camera the browser stopped
while the page was hidden. `pulseCheckResume` hands a rate across a camera restart; it only gates, and the number shown
is always the face's own reading.

### What the session stores on the device

With `rememberRate` (on unless `false`) the session keeps the person's proven rate of each recent session (up to 400 sessions; a rate older than a year is never used and is deleted at the next session's write; each entry is a rate and the times it was taken, and nothing else),
in `localStorage` on this device. It is never sent anywhere. The next session starts from it, so the first number comes
sooner when the heart is near it, and `getLastReading()` gives it for the display. Pass `rememberRate: { store }` to
keep it in the app's own storage (any object with `getItem` and `setItem`, and `removeItem` if it has one), or
`rememberRate: false` to keep nothing. `clearLastReading(store?)` deletes the kept reading for a "forget my data"
control and returns false when there was no storage to clear. In a private window or with blocked storage the session
starts with no prior.

## What to put on screen

Push the reading as the Quickstart does. The short form, `display.push(now, session.getMetrics().bpm)`, shows only numbers the pulse check has proven and never the first number at about 30 s. `view(now, faceInView)` returns one of four kinds: `measuring`; `live` (the median of the recent numbers, smoothed and changing at most every few seconds with `kindDisplayOptions`); `recent` (no new number for over 5 s, up to 10 s for a bare `PulseDisplay` and up to 30 s with `kindDisplayOptions`: show it greyed); or `last` (older: show it with its
age, `agoS`). `showAge` is true only on a number over 60 s old, with the label in `ageText`. The display changes no
reading. `display.faceTimeMs()` is the face-in-view time it has counted, in milliseconds, on the same clock as `faceMs`
on `./client`.

## Recording what the check was fed

`recordPulseCheckInputs: true` keeps what the check was fed, bounded, as JSON with
`format: "rppg-web/pulse-check-inputs"`. Write and read it with `serializePulseCheckRecording` and
`parsePulseCheckRecording` from `@elata-biosciences/rppg-web/host` (plain `JSON.stringify` loses `NaN` and `-0`). A
parse refuses another format or version. The format carries its own `version` and is outside the stability promise.

## The engine and the session

By default `createRppgSession()` fetches the engine from `/pkg/rppg_wasm.js` and `/pkg/rppg_wasm_bg.wasm`.

### Vite Config

Vite 7 blocks `import(url)` for files served from `/public`. A build deployed under a sub-path (`/app/`, a GitHub Pages
project site) also misses the root-absolute `/pkg/` URLs. In either case `backendMode` is `"unavailable"`, `onError`
receives `backend_init_failed` with each URL tried and the error it failed with (also in `session.lastError`), and
`getState()` reads `degraded`. With `pulseCheck: false` the engine then falls back to its JavaScript estimators, which
are off the measured path.

Option A is the Quickstart's form: `?url` imports, which Vite resolves to fingerprinted asset URLs at build time.

Option B, `vite-plugin-wasm` (`npm install -D vite-plugin-wasm`) and a static import passed as `wasmImporter`:

```ts
// vite.config.ts
import { defineConfig } from "vite";
import wasm from "vite-plugin-wasm";

export default defineConfig({
  plugins: [wasm()],
  build: { target: "es2022" }, // Vite 6 and earlier only: their default target has no top-level await
});
```

```ts
import * as rppgWasm from "@elata-biosciences/rppg-web/pkg/rppg_wasm.js";
import { createRppgSession } from "@elata-biosciences/rppg-web";

const session = await createRppgSession({
  video: videoEl,
  wasmImporter: () => Promise.resolve(rppgWasm),
});
```

Do not add `vite-plugin-top-level-await`: with `@swc/core` 1.16.0 or later its production build fails ("missing field
`type`") on this package, and with Vite 8 it does not load at all.

Other bundlers: serve `pkg/rppg_wasm.js` and `pkg/rppg_wasm_bg.wasm` from
`node_modules/@elata-biosciences/rppg-web/pkg/` and pass their URLs as `wasmJsUrl` and `wasmBinaryUrl`, or copy that
folder to `public/pkg/` for an app served from the root.

### Face finder files

The face landmarker loads from the page's own origin, `/elata-rppg/landmarker/` (`DEFAULT_LANDMARKER_ASSET_BASE`):
`vision_bundle.mjs`, `vision_bundle.cjs` and `wasm/` from `@mediapipe/tasks-vision` 0.10.18, and `face_landmarker.task`.
`npx elata-rppg-assets public` copies the bundle and WASM from `node_modules` into `public/elata-rppg/landmarker/` and
downloads `face_landmarker.task` from Google's model URL, checked against a pinned sha256 (it fails on a mismatch); this
package ships no model weights, and a re-run makes no request once the file is in place. To serve the files elsewhere,
pass `landmarkerAssets: { assetBase: "/your/folder" }`. `landmarkerAssets: GOOGLE_HOSTED_LANDMARKER` loads them from
jsDelivr and Google Cloud Storage instead. If the files are missing, `faceMesh: "auto"` falls back to `video_frame`
mode; with the pulse check on, `onError` then receives `no_face_finder_assets` once (normalised to the same code),
its message naming `npx elata-rppg-assets public`. With `pulseCheck: false` the error stays `face_mesh_init_failed`.

The landmarker needs WebGL. With no WebGL context (hardware acceleration off, a blocklisted GPU, some virtual machines),
`faceMesh: "auto"` loads a WebGL-free face box finder from `/elata-rppg/nowebgl/` (`noWebglAssets: { assetBase }` on
the session, `assets.nowebgl` on `createRppgHost`); with WebGL that folder is never requested. To fill it, also
`npm i -D onnxruntime-web@1.31.1` before `elata-rppg-assets`, which then copies the onnxruntime files and downloads
`ultraface-rfb-320.onnx` (UltraFace RFB-320, MIT, pinned sha256; 16 MB, 5 MB gzipped). Without onnxruntime-web the
command skips that folder. The box finder gives no landmarks, so the recorded blink score and head position are absent. If it cannot load, `getGuideInput()` carries `noFaceFinder: true` and the advice, and the
reading's `guidance`, is `no_face_finder` ("Use a different browser to get a reading").

Small-face zoom (`smallFaceZoom`, on unless `false`): after 2 s in which the face finder finds no face in the whole frame,
every other finder call looks in a half-frame window (the centre, then the four quadrants), so a face too small for the
finder (about 40 px wide in a 640 px frame, far from a low-resolution camera) is found. A face found in the whole frame
never sees a window. It runs only around the library's own face landmarker: never with the WebGL-free box finder, which
answers with an earlier frame's picture; a `faceMesh` object your app passes in is zoomed only with
`smallFaceZoom: true`, and only if it answers for the picture it is handed in the same call.
`MediaPipeFaceFrameSource.zoomedCalls` counts the finder calls answered from a window.

`face_landmarker.task` is Google's MediaPipe Face Landmarker, Apache 2.0 per Google's model cards:
<https://huggingface.co/litert-community/MediaPipe-FaceLandmarker> (byte-identical to Google's
`storage.googleapis.com/mediapipe-models` file). It runs on the device and sends nothing.

### Other session APIs

| API | Use |
| --- | --- |
| `createManagedRppgSession({ ...options, maxRetries, retryDelayMs, onStateChange })` | A session that restarts after a terminal processor failure. |
| `createRppgAppAdapter()` | `getSnapshot(session)` returns `status`, `canPublish`, `publishBpm`, `message` and `trace`. Its framing hint asks the person to move closer only while the face is under 0.12 of the frame's longer side; `gating: { framingThresholds: PUBLISHED_FRAMING_THRESHOLDS }` restores the earlier thresholds. |
| `createRppgAppMonitor(session, { intervalMs })` | Polls the adapter and calls `subscribe` listeners; `start()` begins. |
| `onDiagnostics` option, `session.getDiagnostics()` | `state`, `backendMode`, `faceTrackingMode`, `issues` (`no_samples_yet`, `insufficient_window`, `low_skin_ratio`, `backend_unavailable`), `processorFailure`, `lastError`. |
| `normalizeRppgError(session.lastError, session.getDiagnostics())` | A stable `code`, `message` and `guidance` for errors such as `wasm_init_failed`, `face_tracking_init_failed`, `no_face_finder_assets`, `camera_not_playing` and `processor_failed`. |
| `session.getTraceSnapshot(n)`, `computeTraceWaveformDebug(trace)` | Recent samples and peaks for a debug panel. |
| `CaptureConfidenceScorer` | A 0 to 1 score of motion and lighting with the limiting factor and reason codes. |
| `RppgProcessor`, `DemoRunner`, `MediaPipeFaceFrameSource`, `loadWasmBackend()` | Custom capture loops. A custom backend exposes `newPipeline(sampleRate, windowSec)` returning `push_sample` and `get_metrics`. |

The session also takes research options that apps normally omit, and omitted they change nothing described here:
`roiGeometryProfile`, `roiPixelSampler`, `multiRoiFusion`, `bpmTrackerConfig`, `bpmEvidenceQualityProvider` and
`experimental.waveformReconstructor`. A fatal processor exception sets `session.state` to terminal `failed`; later
metrics reads return null or zero values.

Errors seen when wiring the engine by hand: "backend pipeline has no push_sample API" means generated bindings were
used directly (use `createRppgSession()` or a backend from `loadWasmBackend()`); `wasmrppgpipeline_new` means the WASM module was not
initialised before a pipeline was made.

`@elata-biosciences/rppg-web` and `@elata-biosciences/eeg-web` are versioned separately; their release notes say which
versions work together.
