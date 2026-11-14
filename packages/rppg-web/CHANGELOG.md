# Changelog

## [0.15.0] - 2026-11-14

Compared with 0.14.0. Breaking items change readings by default for an app upgrading from 0.14.0; each is named.

### Added

- `pulseCheck`, on by default: a heart rate is reported only while a real pulse is proven (forehead and cheeks agree on one rate, clearly above the noise). Pass `pulseCheck: false` for the 0.14.0 behaviour. Rules on by default: `screenLight`, `restBand`, `coherentFusion`, `clearWindows`, `shortStreak`, `steadyLight`, `roomLight`, `followRecent`, `coherentStart`, `oneRegion`, `headMotion`, `driftLine`, `slowDouble`, `lightTaint`, `quickerProof`, `keptFollow`, `movingFollow`, `bridgeGap`, `heldFrames`, `allPatches`.
- Rules off in the bare rule set, for apps to turn on (`kindDefaults` turns `tracker`, `localSpread` and `fpsCeiling` on for the kinds where recordings show a gain): `skinFallback`, `fpsCeiling`, `tracker`, `localSpread`, `smallBlinks`; `moreReadings` and `blinkGate` are off in the bare rule set and on in a session with the face mesh (the default, `faceMesh: "auto"`), where an app's own settings win; also `slowSwitch`, session option `passive`, `pulseCheckResume`.
- `kindDefaults`, on by default: `createRppgSession` runs the gated rules and the display of the device kind it detects (OS plus browser engine; Windows Chromium, Android Chromium, iPhone, Mac Safari, Windows Firefox, others keep the plain set), under the app's own settings, which win. `session.getKindDefaults()?.display` gives the kind's display for `PulseDisplay`. Pass `kindDefaults: false` for the plain defaults. Kinds with no received recording keep the plain set.
- `rememberRate` and `getLastReading()`: the last proven rate is kept on the device and starts the next session.
- `light`: the library says how much light the screen should put on the face.
- `PulseGuide`, `PulseDisplay` (a number every 5 s with its age) and camera helpers.
- `preloadRppg()`: the face finder and WASM start loading before the first frame.
- Recordings for offline tests, off by default (`RecordingPulseCheck`, `recordPulseCheckInputs`).
- `experimentalVitals`: HRV and breathing, off, for research only.

### Changed

- Breaking: `fixes.noFaceNoReading`, `noFramesNoReading`, `colourProjectionFix`, `posFusion`, `noRateDoubling`, `analysisWidth` and `landmarkEveryOther` are on by default.
- Breaking: the framing minimum is 0.12 of the picture's width, not 0.34 (`faceFraming`).
- Breaking: `allPatches` is on: the line is read from the 115 face patches at equal spread.
- Faster, same answers: frames at most 640 px wide, face landmarks every other frame, running sums for the colour step.

### Removed

- `confidence` (the core's per-window confidence, tracker weighting and display gates); it changed nothing measurable on the displayed number.
- Rules `trackLine`, `harmonicStart` and `startEvidence` (deleted since 0.15.0-test.66); option `analysisRateFloor`.

### Fixed

- No face in view no longer reads the middle of the picture.
- A lamp's flicker no longer cancels the pulse colour.
- A resting rate is no longer doubled by a strong second harmonic.
- A camera that stalls briefly keeps its reading; compressed video that holds frames shows no number.

### Known issues

See the release notes (KNOWN-ISSUES) for the per-kind table (Windows Chromium 61.0 per 100, 96 over 138 in the bar; Android, iPhone and Mac not judged at n of 31, 17 and 11 references). Those figures are measured with the per-kind rules, which `kindDefaults` (on by default) now sets in the library (`moreReadings` and `blinkGate` everywhere; `tracker` and `localSpread` on Windows Chromium and iPhone; `fpsCeiling` on Android Chromium); with `kindDefaults: false` the plain rule set runs and KNOWN-ISSUES.md gives its figures beside them. Hearts under 42 bpm are withheld on some kinds and a heart at 180 bpm or above is never shown. A face with no pulse, such as a photo, can show a number slightly more often (lab, 1.02 to 1.31 per 100, 2026-11-12).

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

All notable changes to `@elata-biosciences/rppg-web` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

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
