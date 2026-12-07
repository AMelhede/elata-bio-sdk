# Changelog

All notable changes to `@elata-biosciences/rppg-web` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## 1.0.1 - 2026-12-07

No change to any number, timing or behaviour: the compiled code equals 1.0.0's apart from comments.

### Added

- This changelog ships in the package.
- README, llms.txt, SKILL.md and api.json document `Metrics.trackerBpm`, the sixth `PulseDisplay.push` argument `tracker`
  and rule `trackerFirstNumber`. The Quickstart now passes `m.trackerBpm`, so an app copied from it gets the first-number
  hold on Windows Chromium, Android Chromium and Mac Chromium.

### Fixed

- Code comments shipped in `dist` named files that are not part of the package; they now describe the measurement in
  plain words.

## 1.0.0 - 2026-12-05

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
- On a starved device (under about 2 frames a second) the screen shows the held number, else the stored rate, else a
  prior of 72, rather than nothing. These numbers can be wrong and carry tier 0.
- A stored number under 60 s old shows as current with no age label. The age label starts at 60 s for every number.
- The option `experimental.useReconstructedBpmEvidence` is gone. It only accepted `false` and nothing read it; a
  reconstructed waveform still cannot feed BPM. Remove the key from `experimental` if you set it.

### Added

- `Metrics.trackerBpm` (with rule `trackerFirstNumber` on) and a sixth `PulseDisplay.push` argument, `tracker`: hand it
  `Metrics.trackerBpm` as it is (left out where the kind does not follow the tracker). The library's own host does.

### Known issues

Measured against the previous release in automated browser tests, with the numbers from the test runs. None of these were seen on
real recordings, where the first-number hold cut Windows number changes from 197 to 49 and raised the Android score.

- A far, strongly denoised, low-light 30 fps clip with no readable pulse: the hold keeps a wrong number on screen for about
  7 more seconds in 100.
- With strong added noise, Windows Chromium scores slightly lower and Android Chromium's mean error rises from about 5.1
  to 6.9 bpm.
- Old browser engines at 7.5 frames a second (Safari 14) read with a larger mean error (12.8 to 14.8 bpm), and the old
  WebView and Samsung Internet 14 to 15 group scores lower in those tests. Both come from the rest of this release, not
  from the hold.
- Not tested on a real device: the starved-device numbers (held, stored, prior of 72) on Mac Chromium, Android Gecko and
  Mac WebKit.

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
