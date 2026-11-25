---
"@elata-biosciences/rppg-web": major
---

A checked heart rate, per device kind, with a stable public API.

**Added**

- A pulse check on by default in `createRppgSession`: a rate is shown only once the face's own colour carries it, and a light, a screen or a head movement that keeps time with a rate is not shown as a pulse. `pulseCheck: false` gives the engine's rate as before.
- Per device kind defaults: the session recognises the browser and operating system and applies the check rules and display settings for that kind. `getKindDefaults()` returns them.
- `PulseDisplay`, `PULSE_DISPLAY_RECOMMENDED` and the reading level: what to put on screen, when a number is new, held or old, and how sure it is.
- The kept last reading (`rememberRate`, `LastRateStore`, `clearLastReading`): a person's own recent rate shortens the wait for the first number on the next start. It is stored in the page's localStorage unless the app passes its own store or turns it off.
- `@elata-biosciences/rppg-web/guide` (the one instruction for this moment: light, distance, holding still) and `@elata-biosciences/rppg-web/camera` (camera helpers).
- Recording what the check was fed and replaying it through the same code.
- `@elata-biosciences/rppg-web/client` (`connect`, `start`, `subscribe`, `stop`: an app asks a host for metrics, with no engine or camera code of its own) and `@elata-biosciences/rppg-web/host` (`createRppgHost`: the camera, engine and display behind it, inline in the same page or over a MessagePort).
- `Reading.faceMs` (optional): the face-in-view milliseconds the host has counted since the camera opened, for a bar toward the first number.
- Face landmarker files load from the page's own origin by default; the `elata-rppg-assets` command copies them into an app.
- In a browser with no WebGL (where the face landmarker cannot run), `faceMesh: "auto"` uses a WebGL-free face box finder loaded from the page's own origin, `/elata-rppg/nowebgl/` (`noWebglAssets` on `createRppgSession`, `assets.nowebgl` on `createRppgHost`); `elata-rppg-assets` fills that folder when `onnxruntime-web@1.31.1` is installed. With WebGL nothing changes. If the box finder cannot load, the guide input carries `noFaceFinder` and the advice is `no_face_finder`.
- The analysis size follows the camera: an HD camera (1280x720, either way up) is read at full size, a larger one with its long side at 1280, and a smaller one at up to 640 wide.
- The return moment: back on the page (the host's visibility listener, or `PulseDisplay.markReturn()`) or with the face back after 10 s or more, a new number comes within 30 s of face time; until then a number of this session 60 s old or less stays on screen as current (state `held`, no age label), and an older one becomes the last reading with its age. A reading stored by an earlier session keeps its label.

**Changed**

- With no face in view the guide line reads "No face in view" (advice `no_face`); it read "Center your face".

**Breaking**

- With the pulse check on, the session shows no heart rate until the check has proven one, and none without a face. An app that sets `faceMesh: "off"` must also set `pulseCheck: false` to get a rate.
- The engine's rate comes from the POS colour projection in place of CHROM, the published rule that replaced a rate with twice that rate is off, and a reading needs a face in view.
- The framing hint's minimum face width is 0.12 of the frame, judged against the frame's longer side; `PUBLISHED_FRAMING_THRESHOLDS` restores the old thresholds.
- The landmarker no longer loads from a third-party host unless `landmarkerAssets: GOOGLE_HOSTED_LANDMARKER` is passed.

**Removed**

- The pulse check's rules are no longer a session option: they come per device kind. Eleven rules remain as per kind entries; the rest are always on or gone.

**Known issues**

- `@elata-biosciences/rppg-web/host` is outside the stability promise and may change in a minor release.
- On a budget Android phone at 15 fps and low resolution, the checked rate is shown for fewer seconds and misses the reference by more than before (in our gate, 71.1% to 63.6% of readings within the bar, mean error 5.2 to 6.8 bpm).
- The box finder (no WebGL only) has not been run on a real device without WebGL, and a photo or screen held up to it is untested there; blinks are not checked on it.
- The return after a hidden tab (a new number within 30 s of face time) was replayed on the computer recordings and run in Windows Chromium and Firefox.
