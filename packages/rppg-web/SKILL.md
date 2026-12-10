---
name: rppg-web
description: Add a contactless heart rate from a webcam or phone camera to a browser app with @elata-biosciences/rppg-web. Use when an app needs a heart rate, pulse or vital sign from a camera, with no wearable and no server.
---

# Heart rate from a camera with @elata-biosciences/rppg-web

Use this package when a web app needs a heart rate from the device's camera, measured in the browser on the device.
It needs a browser with WebAssembly and `getUserMedia`, a secure context (https or localhost) and Node.js 20 or later
for the build. It is ESM only. The README is the full reference; `api.json` maps each job to its entry point, exports
and a snippet; `llms.txt` is the short context file.

## Quickstart

1. Install the package and its face finder, and copy the face finder files into your public folder (put the last line in `"prebuild"` too; it needs the network once):
   ```bash
   npm install @elata-biosciences/rppg-web
   npm install -D @mediapipe/tasks-vision@0.10.18
   npx elata-rppg-assets public
   ```
2. Without that last command the face finder never loads, `faceTrackingMode` reads `video_frame`, the page stays on
   "Measuring", and `onError` fires once with code `no_face_finder_assets`, its message naming this command.
3. Import the engine as `?url` (Vite 7 or later; Vite 6 or earlier also needs `build.target: "es2022"`) and start a
   session on a playing, muted video:
   `createRppgSession({ video, wasmJsUrl, wasmBinaryUrl, onError })` with
   `import wasmJsUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm.js?url"` and
   `import wasmBinaryUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm_bg.wasm?url"`.
4. Build the display from the device kind:
   `const kd = session.getKindDefaults(); new PulseDisplay(kd ? { ...kd.display, levelCuts: kd.levelCuts } : kindReadingDisplayOptions())`.
   Every 250 ms push `rd?.bpm ?? null, rd?.tier ?? null, rd?.bpm ?? null, rd?.source ?? null, m.trackerBpm` with
   `m = session.getMetrics()` and `rd = m.reading` (the sixth argument, `tracker`, is `m.trackerBpm` as it is: it gives
   the first-number hold on Windows, Android and Mac Chromium, and is absent elsewhere), then draw `display.view(now, m.faceInView)`: `measuring` ("Measuring", or
   "No face in view" when `reason === "noFace"`, with the last reading when `held` is set), `live`, `recent` (greyed)
   or `last`. Write `ageText` only when `showAge` is true.
5. Stop in the cleanup with `await session.dispose()`, then `for (const t of video.srcObject.getTracks()) t.stop()`: the app
   opened the camera, so only the app can close it, and `session.stop()` alone leaves the camera light on. React StrictMode runs effects twice in development: ignore a
   start that finished after its cleanup.

For an app that asks a host for readings, use `createRppgHost({ mount, assets: { wasmJsUrl, wasmBinaryUrl } })` from
`./host` and `connect({ inline: host })` from `./client`; when the host's engine does not load, `start()` rejects with
code `failed` and a message naming the URLs tried. The one on-screen instruction is `PulseGuide` from `./guide`.

## Do not

- Show `getMetrics().reading.bpm` yourself. Push it through `PulseDisplay`, which decides what the person sees.
- Give a page element the id `dbg`: the browser makes it a global and the face finder fails with
  `dbg is not a function` (`face_mesh_init_failed`).
- Judge success by `bpm != null`. Check `backendMode`, `faceTrackingMode` and `getState()`.
- Set `faceMesh: "off"` with the pulse check on. Turn both off together (`pulseCheck: false`).
- Set `smallFaceZoom: true` with your own `faceMesh` object unless it answers for the picture it is handed in the same
  call. The small-face zoom (on unless `false`) runs around the library's own face finder only.
- Send camera frames or readings to a server. The package sends nothing off the device.
- Add `vite-plugin-top-level-await`, or load the engine from `/public` with `import(url)` under Vite 7.

## Verify that it works

Run the page (`npx vite` serves on localhost, a secure context), allow the camera, and read in the console or a log:

- `session.backendMode` is `"wasm"`. `"unavailable"` means the engine did not load: `onError` received
  `backend_init_failed` with each URL tried, also in `session.lastError`.
- `session.faceTrackingMode` is `"face_mesh"`. `"video_frame"` means the face finder files are missing (step 2);
  `onError` then received `no_face_finder_assets`.
- `JSON.stringify(session.getState())` has `status` `"running"`. `"degraded"` or `"failed"` names the reason;
  `onError` names the cause of a degraded state.
- `display.view(Date.now(), session.getMetrics().faceInView).kind` is `"measuring"` until a still, lit face has been
  in view for about 30 s (often sooner, never more than 30 s of face time), then `"live"` with `bpm` set. A face that
  leaves the frame stops that clock.
- The browser console shows the face finder's own MediaPipe log lines on a healthy run (info lines, warnings, one logged at
  error level): they are harmless. "Measuring" for up to 30 s of face time before the first number is normal.

A camera with no face in it, such as a headless browser's fake camera, checks the wiring only: the first three lines
hold and the view stays `measuring`. Working examples (plain ESM, React, client and host) are in the repository under
`packages/rppg-web/examples`.
