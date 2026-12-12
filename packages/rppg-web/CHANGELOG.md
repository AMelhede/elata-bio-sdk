# Changelog

All notable changes to `@elata-biosciences/rppg-web` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## 1.0.0 - 2026-12-12

The base for every comparison below is 1.0.0-beta.2.

### Breaking

Each item breaks code written against 1.0.0-beta.2. Where TypeScript shows an error it is named; where plain JavaScript keeps
running it is said what changes.

- `PulseDisplay.view(now, face, reason?)`: the third argument was `"noFrames"` in beta.2 and is now a camera state
  (`"alive"`, `"slow"`, `"starved"` or `"off"`). In beta.2 `view(now, face, "noFrames")` gave the paused view. In 1.0.0
  TypeScript reports an error; plain JavaScript treats `"noFrames"` as a live camera and returns `measuring` with reason
  `noFace`, with no error. Pass `"off"` where you passed `"noFrames"`.
- `MediaPipeFaceFrameSource.backgroundFrames` and `.landmarkEveryOther` are no longer in the type declarations (they are
  internal). TypeScript reports that the property does not exist. The session sets them itself.
- `MultiRoiRppgFuser` no longer takes a fourth constructor argument. In beta.2, `new MultiRoiRppgFuser(a, b, c, "chrom")`
  chose the projection; in 1.0.0 the fuser always uses POS, TypeScript reports "Expected 0-3 arguments", and plain
  JavaScript ignores the fourth argument. The type `FusionProjection` is gone.
- `PulseCheckState` no longer has `roomMatch`, `heldFrames`, `roomLine` or `waitingForBlink`. `ReadingFlag` no longer has
  `roomMatch`, `heldFrames` or `waitingForBlink`, and `PulseCheckCause` no longer has `waitingForBlink`. TypeScript
  reports a missing property or a comparison with no overlap; remove the checks.
- `RppgSessionErrorCode` and `RppgNormalizedErrorCode` have a new value, `"no_face_finder_assets"`. A session reports it
  when the face landmarker files are not served and the pulse check is on. A `switch` over the codes with a `never`
  default stops compiling until the case is handled.

### Behaviour changes

No type changes; code that compiled against beta.2 behaves differently.

- `host.serve(iframe, options)` used to post the port to any origin (`"*"`). It now posts to the origin of `iframe.src`,
  and throws `RppgClientError` with code `failed` for a frame with no http or https `src` (`srcdoc`, `about:blank`,
  `blob:`). Pass `targetOrigin` for such frames.
- The host builds its session with the WASM backend only. If the WASM engine fails to load, `start()` rejects with code
  `failed` and a `message`; in beta.2 the session carried on with the JavaScript fallback.
- `getMetrics()` reports `no_frames` only with evidence: the camera track ended or is muted, the page is hidden, or no
  frame has ever arrived. A camera that is on but delivers frames seconds apart is a slow device, not `no_frames`.
- `writeLastReading` now deletes a stored rate older than the personal-rate age limit (`PERSONAL_RATE_MAX_AGE_MS`) when it
  writes.
- `PulseDisplay.push`: on a device kind without the `trackerFirstNumber` rule, leave the sixth argument `undefined` or
  omit it. `null` turns the follow on for every kind (in the review's probe, 6 of 71 views differ on iphone-webkit and
  mac-safari: 72 where `undefined` shows 66), so do not write `m.trackerBpm ?? null`; pass `m.trackerBpm` as it is.
- The follow holds a number until the followed rate differs from it by more than 5 bpm, compared after rounding to a whole
  number: held 70, followed 75.4 rounds to 75 and holds.
- WASM start-up calls the engine's `init` with the object form `{ module_or_path }`. The bundled `pkg/` glue supports it; a
  custom `wasmJsUrl` that points at older wasm-bindgen glue does not.

### Changed

- Windows Chromium, Android Chromium and Mac Chromium: until a session's first proven reading, a number on screen is the
  pulse tracker's rate at that moment, updated at every view (an unproven reading carries the tracker's rate, and a
  display handed that rate shows the newest one). When a number shows, its tier, level, state and source are unchanged,
  and so is every other device kind. Rule `trackerFirstNumber`, set per device kind.
- On those three kinds, before the first proven reading the shown number stays as it is until the tracker's rate differs
  from it by more than 5 bpm, then it takes the tracker's rate (one view is enough). A face or frame loss, and the first
  proven reading, end the hold; nothing after the first proven reading changes. No new option.
- The five withholding rules (`blinkGate`, `roomLight`, `lightTaint`, `slowDouble`, `heldFrames`) are gone on every kind,
  and so are the options `backgroundWorkerRead`, `fusionProjection` and the session's `requireFace`: the worker read is
  always on with `backgroundFrames`, the fuser always projects with POS, and a session turns `requireFace` on exactly with
  the face mesh and no explicit `roi`. A face with no pulse, such as a photo, can show a number on every kind.
- The first number is on screen by 30 s from the camera's first frame. The face finder's start-up "no face" answers
  count as face time (up to 2 s after the first call), and the forced first number is aimed 1 s before the 30 s mark.
- The 30 s and 60 s clocks run on wall time while the camera is on and the last analysed frame found a face, so a slow
  device that analyses frames seconds apart still gets a number by 30 s and a new one every 60 s.
- Browsers without `requestVideoFrameCallback` (Safari before 15.4, Firefox before 132, KaiOS) read the camera once per
  frame period: the timer now sleeps what is left of the period after a read's own work, not a whole period after it. A
  7.5 fps camera with about 30 ms of work per read was read 5.3 to 6.0 times a second, too few for the pulse check to
  prove a rate; in automated browser tests it is now read about 6.25 to 6.96 times a second, above the 6 the pulse check
  needs (6.97 to 6.98 where the browser has `requestVideoFrameCallback`). Where the browser does not count a camera
  stream's frames (real Firefox did not in a test) and the session's `sampleRate` is above the camera's real rate, the
  same frame can be read more than once.
- On a starved device (the camera on, under 2 analysed frames a second over the last 5 s) the screen shows, rather than
  nothing: the newest reading of tier 1 or more that this session made while frames came at 6 a second or more (at most
  5 minutes old), else the stored or earlier reading, else a prior of 72 (source `"prior"`). These numbers can be wrong
  and carry tier 0.
- A stored number under 60 s old shows as current with no age label. The age label starts at 60 s for every number.
- Small-face zoom, on by default on every kind: after 2 s in which the face finder finds no face in the whole frame,
  every other finder call looks in one half-frame window (the centre, then the four quadrants), so a face too small for
  the finder (about 40 px wide in a 640 px frame, far from a low-resolution camera) is found. A window that finds a face
  follows it and its landmarks are mapped back to the whole frame; a face that grows, reaches the window's edge or is lost
  sends the finder back to the whole frame. One finder call per frame as before. A face the finder finds in the whole
  frame never sees a window, at any call rate. It runs only around the library's own face landmarker: never with the
  WebGL-free box finder (it answers with an earlier frame's picture, so a window could not be told from the whole
  frame), and around a `faceMesh` object an app passes in only with `smallFaceZoom: true`.
- The option `experimental.useReconstructedBpmEvidence` is gone. It only accepted `false` and nothing read it; a
  reconstructed waveform still cannot feed BPM. Remove the key from `experimental` if you set it.

### Added

- `Metrics.trackerBpm` (with rule `trackerFirstNumber` on) and a sixth `PulseDisplay.push` argument, `tracker`: hand it
  `Metrics.trackerBpm` as it is (left out where the kind does not follow the tracker). The library's own host does.
- README, llms.txt, SKILL.md and api.json document `Metrics.trackerBpm`, the sixth `PulseDisplay.push` argument `tracker`
  and rule `trackerFirstNumber`. The Quickstart passes `m.trackerBpm`, so an app copied from it gets the first-number
  hold on Windows Chromium, Android Chromium and Mac Chromium.
- Session option `smallFaceZoom` (on unless `false`) and `MediaPipeFaceFrameSource.smallFaceZoom`: `false` sends every
  frame to the face finder whole, as before the small-face zoom. `MediaPipeFaceFrameSource.zoomedCalls` counts the finder
  calls answered from a window (0: the zoom never engaged).
- `HostSession` (the `./host` entry) takes two optional methods, `cameraState` and `framesFrozenMs`; the host passes
  them to `PulseDisplay.view` when the session has them. An `RppgSession` has both.
- The type declarations of `DemoRunner` list a new private member, `arrivals` (the arrival times of analysed frames,
  used for the camera state). It is internal; do not read it.
- This changelog ships in the package.
- README section "Accuracy and limits".

### Known issues

Measured against 1.0.0-beta.2 in automated browser tests, with the numbers from the test runs. None of these were seen on
real recordings, where the first-number hold cut Windows number changes from 197 to 49 and raised the Android score.

- A far, strongly denoised, low-light 30 fps clip with no readable pulse: the hold keeps a wrong number on screen for about
  7 more seconds in 100.
- With strong added noise, Windows Chromium scores slightly lower and Android Chromium's mean error rises from about 5.1
  to 6.9 bpm.
- Old browser engines at 7.5 frames a second (Safari 14) read with a larger mean error (12.8 to 14.8 bpm), and the old
  WebView and Samsung Internet 14 to 15 group scores lower in those tests. Both come from the rest of this release, not
  from the hold.
- Small-face zoom: no real-device run on any kind yet. In automated browser tests with a face about 40 px wide in a
  640 px frame, a first number now comes by about 30 s on the four kinds tested (none came before), but those numbers are
  rough: in the median run on Mac Chromium, iPhone WebKit and Windows Chromium about 60 to 70% of them are within 5 bpm
  or 10%, with a mean error of about 5 to 6.5 bpm. The lab recordings and received files cannot show the change (they
  replay face regions, not camera pixels).
- Small-face zoom: a face about 40 px wide that sits across the line between two quadrants, outside the centre window,
  is still not found (about 14% of positions in a 640 px frame), as before this release.
- Not tested on a real device: the starved-device numbers (held, stored, prior of 72) on Mac Chromium, Android Gecko and
  Mac WebKit.

## Releases between 0.3.0 and 1.0.0

This file has no entries for them. The package.json version was set to 0.14.0 on 2026-08-30 with no changelog entry.
1.0.0-beta.1 and 1.0.0-beta.2 were published as beta releases: see their release notes. A 1.0.1 was prepared on
2026-12-07 and then renumbered to 1.0.0; no release of 1.0.1 exists.

## 0.3.0

### Minor Changes

- Improve HRV accuracy with sub-sample peak interpolation. `detectPeaks` now
  refines each peak to sub-sample precision via parabolic interpolation
  (`refinePeakByInterpolation`), removing the sample-grid quantization that
  previously swamped beat-to-beat RMSSD. `rmssdFromPeaks` additionally rejects
  physiologically implausible and ectopic NN intervals, and a new
  `cleanNnIntervalsMs` helper exposes the artifact-rejected NN series so SDNN and
  mean NN use the same cleaned data. `ppg-web` consumes the cleaned intervals for
  its time-domain HRV metrics.

### Patch Changes

- d1615d6: Ship `llms.txt` in each published package for AI/tooling context, include the
  scaffolder README in the npm tarball, and add concise TSDoc on primary entry
  points so declarations surface in IDEs and `.d.ts` consumers.
- 7fed52d: Normalize `initEegWasm()` inputs onto the non-deprecated wasm-bindgen init
  shape, add a smoke test for the low-level rPPG pipeline wrapper, align the
  scaffolded rPPG demo with `createRppgSession()`, harden the browser rPPG runner
  to fail closed after fatal backend errors instead of reusing a broken WASM
  pipeline, and clarify that browser apps should prefer the session wrapper over
  raw generated WASM exports.

## [0.1.1] - 2024-01-01

### Added

- Initial public release of the rPPG TypeScript wrapper.
- `RppgProcessor` with WASM backend delegation.
- `MuseCalibrationModel` and `MuseFusionCalibrator` for BPM estimation.
- `museStyleFilter` bandpass filter.
- `DemoRunner` for quick prototyping.
- `MediaPipeFrameSource` and `MediaPipeFaceFrameSource` for face ROI capture.
- `loadFaceMesh` helper for MediaPipe initialization.
- `averageGreenInROI` pixel-level utility.
