# Privacy

`@elata-biosciences/rppg-web` measures heart rate from camera frames inside the page, on the device. This page says
what the package reads, loads, stores and sends, and how to check each claim yourself in the browser.

## What leaves the device

Nothing. The package sends no camera frame, image, face landmark, signal or reading anywhere. It has no analytics,
no telemetry, no error reporting, no beacons, no WebSocket, no WebRTC and no service worker. Readings go only to the
callbacks your app passes in; what your app does with them is up to your app.

## What the browser loads

By default every file comes from your own origin:

| File | Where it loads from | Put there by |
| --- | --- | --- |
| The engine (`rppg_wasm_bg.wasm`, about 151 KB) | Your bundle's assets | Your bundler |
| The face finder (`vision_bundle.mjs`, `wasm/vision_wasm_internal.*`, `face_landmarker.task`) | `/elata-rppg/landmarker/` | `npx elata-rppg-assets public`, at build time |
| The no-WebGL face finder (only in a browser with no WebGL, only if you install `onnxruntime-web`) | `/elata-rppg/nowebgl/` | The same command |

Two choices change this, and both are yours:

- `landmarkerAssets: GOOGLE_HOSTED_LANDMARKER` loads the face finder from `cdn.jsdelivr.net` and
  `storage.googleapis.com` instead. Those hosts then see each visitor's IP address, browser and the time of the
  visit (no camera data). Leave it out to keep every request on your origin.
- `npx elata-rppg-assets` downloads the two model files once, at build time, on your build machine, from
  `storage.googleapis.com` and `media.githubusercontent.com`, and refuses any file whose sha256 differs from the
  pinned one. Visitors never contact those hosts.

## What is stored

One `localStorage` key on your origin, `elata-rppg:last-rate`. It holds the person's proven heart rate of each recent
session and when it was taken, for up to 400 sessions, for example
`{"bpm":70.1,"atEpochMs":1795852754715,"recent":[{"s":1795852731184,"bpm":70.1,"at":1795852754715}]}`.
Nothing else: no image, no face data, no identifier. The next session uses it to show a first number sooner;
a rate older than a year is not used.

- `rememberRate: false` stores nothing.
- `rememberRate: { store }` keeps it in a store you provide instead (your own storage, your own retention).
- `clearLastReading()` deletes it. Wire it to your app's "delete my data".

No cookies, `sessionStorage`, IndexedDB or Cache Storage are used.

A heart rate can count as health data under laws such as the GDPR. If your app keeps it, or passes readings on,
say so in your privacy notice and ask for consent where the law needs it. `rememberRate: false` keeps the package
itself from storing anything.

## The camera

The browser asks the person before any camera opens. If your app opens the camera (the Quickstart does), your app
must close it: `session.dispose()` stops the measuring, not the camera. Stop every track of the stream and clear
`video.srcObject`, as the Quickstart's `stop()` does. With `createRppgHost`, the host opens the camera and closes it
when the last client calls `stop()`.

## Workers and isolation

No worker runs by default. `backgroundFrames: true` starts one worker from a `blob:` URL created on your origin, to
keep reading frames while the tab is hidden. No `SharedArrayBuffer` is used, so the package needs no cross-origin
isolation headers.

## Check it yourself (Chrome or Edge; Firefox and Safari have the same panels)

1. Open your page, then DevTools (F12, or Cmd+Option+I on a Mac). On the **Network** tab tick **Preserve log** and
   **Disable cache**, then reload and allow the camera. Wait until a number shows.
2. In the Network filter box type `-domain:` followed by your own host, for example `-domain:localhost`. The list
   should be empty. Every request the package made is on your origin; with `GOOGLE_HOSTED_LANDMARKER` you see only
   `cdn.jsdelivr.net` and `storage.googleapis.com`, and only the face finder files.
3. Still on Network, filter by **WS** and by **Fetch/XHR**: no WebSocket, and no request carries frames or readings.
4. On the **Application** tab (Firefox: **Storage**; Safari: **Storage**) open **Local storage** for your origin:
   the one key `elata-rppg:last-rate` (none with `rememberRate: false`). **Cookies**, **Session storage**,
   **IndexedDB**, **Cache storage** and **Service workers** hold nothing from the package.
5. Call your stop code. The browser's camera indicator goes off, and in the Console
   `document.querySelector("video").srcObject` is `null`.
6. For a guarantee rather than a check, serve the page with `Content-Security-Policy: default-src 'self';
   script-src 'self' 'wasm-unsafe-eval'` (add `worker-src 'self' blob:` with `backgroundFrames`). The browser then
   blocks any request to another origin, whatever any script tries.
