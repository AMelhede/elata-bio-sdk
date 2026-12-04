# Changelog

## 1.0.0

### Changed

- Windows Chromium, Android Chromium and Mac Chromium: until a session's first proven reading, a number on screen is the
  pulse tracker's rate at that moment, updated at every view (an unproven reading carries the tracker's rate, and a
  display handed that rate shows the newest one). When a number shows, its tier, level, state and source are unchanged,
  and so is every other device kind. Rule `trackerFirstNumber`, set per device kind.
- The five withholding rules (`blinkGate`, `roomLight`, `lightTaint`, `slowDouble`, `heldFrames`) are gone on every kind,
  and so are the options `backgroundWorkerRead`, `fusionProjection` and the session's `requireFace`: the worker read is
  always on with `backgroundFrames`, the fuser always projects with POS, and a session turns `requireFace` on exactly with
  the face mesh and no explicit `roi`. A face with no pulse, such as a photo, can show a number on every kind.
- The option `experimental.useReconstructedBpmEvidence` is gone. It only accepted `false` and nothing read it; a
  reconstructed waveform still cannot feed BPM. Remove the key from `experimental` if you set it.

### Added

- `Metrics.trackerBpm` (with rule `trackerFirstNumber` on) and a sixth `PulseDisplay.push` argument, `tracker`: hand it
  `Metrics.trackerBpm` as it is (left out where the kind does not follow the tracker). The library's own host does.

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
