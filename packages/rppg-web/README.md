# @amelhede/rppg-web (test build)

**This is a test build, not the official package.** It is built from Elata's rPPG web SDK
(`@elata-biosciences/rppg-web`, MIT licence) as Elata's main branch stood on 2026-07-26: the
published 0.14.0 plus five changes Elata made after it and has not released yet (versioned
face-region profiles, waveform reconstruction, tracker configuration). On top of that it adds
seven fixes to the heart-rate pipeline (one of them off by default), four speed changes and a
real-pulse check. Every fix,
speed change and rule of the check has its own on/off switch, so an app can compare each one
against the published behaviour: with every fix and the check off, the heart rate it reports
matched the published 0.14.0 second by second on a synthetic known answer (the new tracker
fields aside). It exists so the team can try
the changes in real apps before anything is proposed to the official SDK. It is published
under the npm `test` tag only; `latest` never points at it.

- Version: `0.15.0-test.67` (also exported as `RPPG_WEB_BUILD_VERSION`, for logging results
  against the exact build).
- Source: https://github.com/AMelhede/elata-bio-sdk, branch `release/test-1`.
- Everything below the "Switches" section is Elata's documentation from that same main
  branch. It uses the official package name, which is also how an app imports this build.

## Install it in place of the official package

Keep every import as it is (`@elata-biosciences/rppg-web`) and point the dependency at this
build with an npm alias, one line in the app's `package.json`:

```json
"@elata-biosciences/rppg-web": "npm:@amelhede/rppg-web@0.15.0-test.67"
```

Then reinstall (`npm install`, `pnpm install` or `yarn`). Subpath imports such as
`@elata-biosciences/rppg-web/pkg/rppg_wasm.js?url` keep working, because the package keeps
the same `exports` map. To go back, put the official version back in that line.

## Switches

All of them are ON by default in this build. Each one set to `false` gives back exactly what
the published 0.14.0 does for that part, so "off" is the comparison. Set them on
`createRppgSession(...)` (or on `DemoRunner` / `RppgProcessor` when used directly):

```ts
const session = await createRppgSession({
  video,
  faceMesh: "auto",
  // the defaults: every fix on; `fixes: false` turns every one off
  fixes: {
    noFaceNoReading: true,
    colourProjectionFix: true,
    posFusion: true,
    noRateDoubling: true,
    analysisWidth: true,
    noFramesNoReading: true,
    landmarkEveryOther: true,
  },
  pulseCheck: true, // the default in this build
  experimentalVitals: false, // experimental, off by default: HRV and chest breathing in their own box (getExperimentalVitals)
  // the defaults: every rule of the check on; each can be set on or off on its own
  pulseCheckRules: {
    screenLight: true,
    restBand: true,
    moreReadings: true, // off unless set to true (being measured)
    blinkGate: true, // off unless set to true (being measured)
    coherentFusion: true, // on unless set to false
    clearWindows: true,
    shortStreak: true,
    steadyLight: true,
    roomLight: true,
    followRecent: true, // on unless set to false
    coherentStart: true,
    oneRegion: true,
    headMotion: true,
    driftLine: true,
    slowDouble: true,
    lightTaint: true,
    quickerProof: true,
    keptFollow: true, // acts with followRecent
    movingFollow: true, // acts with followRecent
    bridgeGap: true,
    heldFrames: true,
    allPatches: true,
    skinFallback: true, // off unless set to true (being measured)
    fpsCeiling: true,
    tracker: true,
    startEvidence: true, // off unless set to true (being measured), acts with tracker
    localSpread: true, // off unless set to true (being measured)
    smallBlinks: true, // off unless set to true (a test switch)
  },
  foreheadPool: true, // off unless set to true (being measured)
  light: true, // off unless set to true (being measured)
});
console.log(session.getBuildSwitches()); // what this session actually runs
```

| Switch | What it does when ON | What OFF gives back |
|---|---|---|
| `fixes.noFaceNoReading` | With face tracking on and no face in view, no frame is read (drop reason `no_face`, `roiSource` null). After one second with no face, `session.getMetrics()` reports no reading: `bpm` null, `confidence` 0, and every other estimate and every figure describing the signal window (agreement, signal quality, the skin, motion and clip means) cleared as for a failed backend, with reason code `no_face`; the rolling baseline and calibration state are kept. When a face returns after a second or more away, the fuser, the processor's sample window and the WASM pipeline start afresh (`processor.resetSignal()`), so the window's estimates use only frames from after the gap; the Bayesian tracker, the rate history, calibration and the baseline carry over. The session option `requireFace`, when given, wins over the face tracking mode (`false` reads the middle of the picture again). | The published behaviour: with no face found, the SDK reads a square in the middle of the picture (a wall, a chair) and keeps reporting a heart rate from it. |
| `fixes.colourProjectionFix` | Inside the WASM core: the colour step subtracts, as the CHROM method (de Haan and Jeanne 2013) says, so a lamp's flicker cancels and the pulse colour stays. Samples that are already a pulse pass through unchanged. Runs when the multi-region fusion is off and in the first moments before it has enough data. | The published core, which adds instead of subtracting: a flickering lamp passes as a pulse and the real pulse colour cancels. The switch reaches the WASM through `set_colour_projection_fix`. |
| `fixes.posFusion` | The step that blends forehead and both cheeks reads each region with POS (Wang et al. 2017), the method designed for its short windows (about 1.6 s). | CHROM, as published. An explicit `fusionProjection: "pos" \| "chrom"` option wins over this switch. |
| `fixes.noRateDoubling` | The rate estimator keeps the strongest rhythm it finds. | The published rule that, below 85 bpm, replaces the strongest rate with twice that rate whenever a pulse wave's own second harmonic is strong, so a resting 65 can read 130. |
| `fixes.analysisWidth` | Speed. Each camera frame is read at most 640 pixels wide (same shape), and the face finder reads that same smaller picture, so the face points and the colours come from one frame. A cheek patch still averages thousands of pixels at that size, far more than the pulse needs. On a heavily slowed CPU, on real recordings, it took the frames analysed from 3.1 to 3.7 a second to 5.9 to 7.6, and on real recordings with a reference pulse it showed more right seconds than the default in both of two paired runs, with no wrong second. | The full camera frame, with the face finder reading the live video, as published. On a 1280x960 camera that cut the frames analysed to about 7 a second. |
| `fixes.noFramesNoReading` | When the camera stops sending frames (a frozen driver, an ended track, a hidden tab, a locked screen), `session.getMetrics()` reports no reading once no frame has arrived for over a second by the wall clock, judged as the call begins, cleared as for `noFaceNoReading` with reason code `no_frames`, and `getDiagnostics().framesStopped` is true (also through `createManagedRppgSession`); `getExperimentalVitals()` hands over no HRV, while `getDebugSnapshot()` and `getPulseCheck()` stay raw. The same shows before the first frame if none has come a second after start. A wall clock, because the frames' own clock stops with them. A session the app stopped (`stop()`) is not counted. When the frames' own clock then jumps by more than a second either way (frames that stopped, a stop and start, a looping video), the fuser, the processor's sample window and the WASM pipeline start afresh, as when a face returns: a window across the break reads every rate wrong for as long as the break stays in it (on a known 66 bpm, 51 for 35 s after a 10 s freeze, 63 for 43 s after a 2 s one, and wrong for 75 s, settling at 111, after the clock stepped back 30 s); after a restart the window is short and the engine's own rate swings for about 10 s, as at any fresh start. A frame older than the latest by under a second (a stale frame delivered again) is dropped (drop reason `out_of_order`), not read and not a restart. | The published behaviour: the last reading stays for as long as no frames arrive, and once they return the window is read across the break. |
| `fixes.landmarkEveryOther` | Speed. The face finder, most of a frame's cost, runs on every third frame (every other until 2026-10-30); the two frames between reuse its face points (never after a frame with no face, nor points over 150 ms old: a head at rest moves a fraction of a percent of the face's width in that time), and on a slowed CPU this analysed about a fifth more frames than every other frame, and every frame's colours are still read, so the check gets every camera frame the browser can deliver. On laptops and phones the camera gave 30 frames a second while a median 16 and 12.5 were analysed, each frame waiting for the finder; replaying recorded captures at half their frames cost about a fifth of the right numbers. In a browser test on recorded webcam captures it raised the frames analysed from about 21 to 25 a second with every shown number within 5 bpm of a finger reference, as before. Blink scores come only from frames the finder ran on. | The face finder on every frame, as published. |
| `pulseCheck` | A heart rate is reported only while a real pulse is proven: forehead and both cheeks agree on one rate, clearly above the noise, over 8 one-second windows, and the newest 8 seconds still back it. The reported rate is the one the check measured. Only `bpm` is held back: the engine's own estimates (`spectral_bpm`, `fused_bpm` and the other `*_bpm` fields) and its `confidence` pass through as the engine reads them, so they are diagnostics, not a rate to show (on a generated face with no pulse, `fused_bpm` read 43 to 123 at a `confidence` up to 0.69 while `bpm` stayed empty). A patch of wall beside the face is checked too: a light that flickers at the same rhythm is refused. HRV and breathing are always withheld while it is on, because neither yet passes a known-answer test: from `getMetrics()` and from `getDebugSnapshot()` alike (of the session's reads, `experimentalVitals` is their one way out; `session.processor`, the raw engine, is not filtered, but with the check on it does not estimate breathing, a tenth of the page's CPU spent for no read). `session.getPulseCheck()` shows the check's state. | The SDK's own rate (with the fixes chosen above), HRV and breathing, as published. |
| `passive` | Off unless set. A second, passive lane for when nobody waits (an app reading while a person works): every 5 s it reads the last 48 s of the same samples the check sees, only when the line is at -6 dB or more, the two 24 s halves agree within 3 bpm and the newest 16 s agrees within 3 bpm; agreement of independent halves is what keeps a face with no pulse from producing readings. `session.passiveReading()` and `onPassiveReading` give the reading with its time and age. On a public lab set with a finger sensor, scored once on its held-out half: at rest 97% of readings within 5 bpm of the finger's 48 s average, after exercise 100%, numbers on no-pulse copies 0 to 0.016 a minute. A 48 s average, for resting rate and trends, never the live number; the live check and its numbers are unchanged. | No passive lane. |
| `pulseCheckRules` | Each of the check's rules can be turned off on its own, for testing one at a time: `smallBlinks` (OFF unless true, 2026-11-13: rule blinkGate also takes a slow blink and small blinks added up over the last half minute; a test switch, its held-out lab check failed on photos), `localSpread` (OFF unless true, 2026-11-11: the line the rate is read from is divided, sample by sample, by its own spread over the 1.5 s around it before its spectrum, so the seconds of a window in which the head moved or the camera re-adjusted no longer set the noise floor of the whole window; nothing is fitted, an even window reads as before), `startEvidence` (OFF unless true, 2026-11-11, with `tracker`: while the window is still growing after a start or reset it is also judged alone, as a sequential test against the prior, the person's own rate when the device knows it; when the prior times that one window clears the show bar twice in a row the number shows without waiting for the tracker's slower count), `skinFallback` (OFF unless true, 2026-11-10: a face patch or region whose fixed skin-colour test keeps under half its pixels is read from all its pixels, since the face mesh placed it on the face; patches from recording layout v2), `screenLight` (a second in which one light steps on the forehead and both cheeks alike, in the same direction and by nearly the same share, 10 or more times in the 16 s window, each step a new level that holds for 100 ms (flicker reverses on the next frame, so a pulse under a flickering lamp is still read), and frames easing one change in (auto exposure, white balance) counting as one step, does not count toward proving a pulse: blood changes the skin smoothly, while a screen showing video, a lamp switched or an exposure change scales all the skin at once in one frame; movement and a passing hand step the regions unequally, so they are not counted; it only withholds, never makes or changes a rate; measured in an app running the same rule: on 134 generated faces with no pulse lit by a screen a rate was shown on 70 without it and 9 with it, a 70 bpm pulse under the same screens showed wrong seconds on 6 of 134 without it and none with it (read on 44, the rest withheld), and recorded captures against a reference pulse were unchanged; still missed: slow screens, stepping every 1 to 3 s, and shallow ones, 5%, which make too few steps in 16 s; `getPulseCheck().windowScreenSteps` counts the window's steps, `screenLight` says when it withholds), `restBand` (a line from 52 to 57 a minute counts when two of the three regions carry it, as above 58, instead of needing every region; under 52 nothing changes; a line from 52 to 57 that only two regions carry must also reach -2 dB (against -3 elsewhere), because without that bar the rule let no-pulse captures show invented seconds; with it, a pre-registered test on people and no-pulse captures it was not tuned on added no invented and no wrong second, and on one tester's resting captures it showed a rate for longer with every second within 5 bpm of a reference; off, the 58 edge). `moreReadings` (OFF unless set to true, but on by default in a session with the face mesh, which gives the blink scores `blinkGate` needs; merged in test.51 from `showBuilding` and `relock`, which the page always turned on together: while no pulse is proven, a streak of at least 4 counting windows, the shortest the check ever accepts, at a mean SNR of at least -5 dB (two dB under the proof's bar: more numbers on screen at a mean error still under a ring's, against a finger reference on recorded webcam sessions; more numbers on no-pulse copies too, which the blink gate is for) is shown at the streak's mean fine rate, `getPulseCheck().buildingBpm`, and `shownPulseBpm(state)` gives the shown rate; and a streak of 2 or more counting windows at a mean SNR of at least -4 dB (a dB under the proof's bar: after a number the gaps are mostly windows just under -3 dB, and a rate proven seconds ago is evidence of its own; chosen on one set of recorded sessions and scored once on another, it showed more right seconds with within-5 accuracy unchanged) within 6 bpm of a rate the check proved in the last 30 s is that rate again, verdict path `relock`, instead of a new proof from nothing; every taint still breaks the streak, HRV still needs a proven pulse, and on real photo steps it shows more numbers than the check without it, so it needs a liveness check before it is turned on; a recording from test.49 or test.50 with both old names on replays as `moreReadings`). `blinkGate` (OFF unless set to true, but on by default in a session with the face mesh: no rate at any level until the eyes have blinked once since the face appeared, and again after the check resets, because a photo does not blink; a blink is the landmarker's blink score rising 0.157 above its own median of the previous 2 s and falling back within 500 ms, measured against the person's own level because a photo caught with half-shut eyes shakes across any fixed bar; per session, not per window, because people at a screen blink about 4 times a minute; needs the blink score in the head handed to the check, which the session's face landmarker gives; a video of a face on a screen blinks, so it is not caught). . `coherentFusion` (on unless set to false, from 2026-11-02: the line is read from the three regions' pulses, each scaled to equal spread, added in time and then one spectrum, instead of their three spectra added; a pulse is in step across the face, so it adds up while noise the regions do not share partly cancels; its SNR is taken 1.8 dB down so pure noise clears the bars as often as before; with `moreReadings` the building number needs 3 agreeing windows; on recorded lab webcam sessions it gave about a fifth more seconds with a number at a mean error around the wearables' median, and more numbers on no-pulse copies and under a lamp flickering at a heart-like rate). `clearWindows` (with `moreReadings`, the building number counts only windows whose line stands 3 dB above its runner-up, the strongest other peak 15 bpm or more away on either side: a window that cannot tell two rates apart is evidence for neither; on recorded lab webcam sessions the building number otherwise read low at raised heart rates, landing where no-pulse noise lands; with it, and `PulseDisplay`'s recent stage at 20 s (`new PulseDisplay({ recentMs: 20000 })`), held out on people it was not tuned on: more seconds with a number, lower error, fewer numbers on no-pulse copies; proof and re-lock unchanged, and without `moreReadings` nothing changes). `shortStreak` (on unless set to false, from 2026-10-30: with `moreReadings`, the building number from 2 agreeing windows; on recorded lab webcam sessions more seconds with a number at an error still inside the wearables' range at rest, and about a third more numbers on no-pulse copies; on received phone and laptop sessions with references, turning it off lost a quarter of the phones' referenced numbers and seconds with a number on both, at the same error). `followRecent` (on unless set to false, from 2026-11-02: while nothing shows, a window rate within 6 bpm of a number the check proved in the last 60 s, at a window SNR of -5 dB or more, is shown as `getPulseCheck().followBpm`, and `shownPulseBpm(state)` gives it: a resting heart changes a few bpm over seconds, so it is the same heart, not a new proof; it follows only proven numbers, never a building one or one it followed, and every taint, the blink gate and `steadyLight` still withhold it; on received sessions with references it added seconds with a number on laptops and phones at the same error, and on the lab finger set and its no-pulse copies it kept the share over 10 off and the no-pulse numbers about where they were). `steadyLight` (with `moreReadings`, the building number waits while its window holds 3 or more light steps, rule `screenLight`'s count: a screen light switching on, a lamp or an exposure change inside the window reads as a slow pulse, and 2 agreeing windows are too few to tell; on real-device recordings it removed a building number 17 bpm under a ring's at almost no cost in seconds with a number; proof and re-lock unchanged). `roomLight` (a rate the room carries is withheld: the room is read from the frame's two upper corners clear of the face and judged exactly as the wall beside the face, on its own bar; on recorded lab sessions under a lamp flickering at a heart-like rate it is the one rule that keeps the lamp's rate off the screen, a real pulse showing no wrong seconds and a no-pulse face few made-up ones, against hundreds without it). `coherentStart` (on unless set to false: a new number, none shown in the last 30 s, shows only when at least half the window rates of the last 30 s lie within 6 bpm of it, because a pulse stays put while noise wanders; numbers already running are not judged, and it only withholds; on a public lab set with a finger sensor, chosen on its tuning half and scored once on the held-out half, numbers over 10 bpm off 2.2% to 1.5% and numbers on no-pulse copies less than half, at about 2 points fewer seconds with a number; on received phone recordings it removed a number 20 bpm under a watch's in a dark room). `oneRegion` (on unless set to false: a window counts toward the proof when one of the three regions carries its line instead of two, at the same SNR bar and streak, because a pulse that a shadow, hair or a moving cheek hides from two regions is still there; on a public lab set with a finger sensor, scored once on its held-out half, seconds with a number 44.9% to 52.7% at a mean error of 2.15 to 2.32 bpm and 1.5% to 2.0% over 10 off, inside the wrist wearables' range at rest, and numbers on shuffled no-pulse copies 1.12 to 2.19 per 100; asking the lone region for a strong line removed the whole gain; off, two regions). `headMotion` (on unless set to false: a rate the head's own movement keeps time with, at the rate or at half of it, is not a pulse, judged only while the head is moving (its spread over 8 s above 0.07 of the face's width, the bar the guide's "hold still" uses): such a window does not count, a held number the head kept time with for 4 windows is withheld, and nothing follows it; walking bobs the head once a step and sways it once a stride, and without the rule a recorded walk showed the step rate, 117 to 120, as a heart rate for 32 seconds, with it none; restored from test.40, where it caught every nod and no still pulse; off, as in test.56). `driftLine` (on unless set to false: a window's line under 52 a minute that not every region carries can count under no rule, so it no longer hides the pulse: the window reads its strongest line at 58 or above instead, when that is a real peak; slow drift that two regions share (light, a slowly moving head) piles up at the bottom of the band and broke the streak of a true pulse on still laptop recordings; on a public lab set with a finger sensor, scored once on its held-out half, seconds with a number 52.7% to 53.7% at a mean error of 2.32 to 2.33 bpm, 2.0% to 2.1% over 10 off, numbers on no-pulse copies 2.17 to 2.28 per 100; skipping every low line short of three regions, up to 58, threw away real resting rates the rest band counts; off, as before 2026-11-01 evening). `lightTaint` (on unless set to false: a window whose rate the wall beside the face carries is the light's and never counts toward a streak; restored 2026-11-02 after its deletion on 2026-10-30, because with `coherentFusion` on a 120 Hz mains clip built a streak on windows the wall carried and showed 180 bpm the second the wall's line dipped; off, only a held number the wall carried for 4 windows is withheld). `quickerProof` (on unless set to false: in the dark, a camera slowed for light to 15 to 18 frames a second proves from 12 agreeing windows at a mean of -5 dB instead of 16 at -4.5, and a streak longer than 8 windows also proves when its newest 8 average -3 dB, so older weak windows of the same rate no longer hold back a proof the newest make; on every received recording of the test page, laptop seconds with a number per 100 51.0 to 52.3 with shown numbers within 5 bpm or 10% of the reference held at 96 of 100, and a silent 128 s still run 0 to 19 s with a number; on a public lab set with a finger sensor, its tuning half thinned to 16.5 frames a second shown 28.3% to 31.3%, and its held-out half, scored once, shown 53.7% to 54.3% at a mean error of 2.33 to 2.33 bpm, 2.1% to 2.1% over 10 off, numbers on no-pulse copies 2.28 to 2.39 per 100; off, 16 windows at -4.5 and the whole streak's mean). `keptFollow` (on unless set to false, acts only with `followRecent`: across a break, such as the page left to read a watch, the rate proven before it stays the number a window may follow until the check proves again, while it is at most 60 s old, the blink gate is open again, two regions agree and the window reaches -3 dB, the proof's own bar; and a blink seen before a break of at most 45 s still opens the refill across it; on every received recording of the test page, phone seconds with a number per 100 46.2 to 47.2 with the phones' shown numbers within 5 bpm or 10% unchanged at 90 of 100, laptop 51.0 to 51.7, the added phone seconds a median 2.6 bpm from the check's next proven number and none over 10; the lab set has no breaks, so it is unchanged; off, as before 2026-11-01 night). `movingFollow` (on unless set to false, acts only with `followRecent`: while the head is moving, the same measure `headMotion` uses, a window follows the number shown last at 2 dB under the usual -5 dB bar, because movement adds noise the pulse does not carry; on every received recording of the test page, seconds with a number per 100 Mac 39.7 to 41.6, laptop 50.0 to 51.0, phone 46.4 to 46.9, shown numbers within 5 bpm or 10% unchanged on the phone and the Mac and 95 to 94 of 100 on the laptop; on a public lab set with a finger sensor, its held-out half shown 53.7% to 53.8%, numbers on no-pulse copies 2.28 to 2.30 per 100; off, as before 2026-11-01 night). `heldFrames` (on unless set to false: a window in which a tenth or more of the frames sit in runs of 4 or more frames whose three regions did not change is not evidence of a pulse, a held number is withheld while it lasts, and nothing follows it; a camera's own noise moves a region's mean every frame, while a picture that holds still between updates is a video encoder's (a phone or virtual camera sent at a low bitrate), whose update rhythm the three regions share; a camera's own frames hold none, so on them nothing changes; off, as before 2026-11-04). `slowDouble` (on unless set to false, from 2026-11-05: a heart under the band, 30 to 47 a minute, shows in it as twice its rate through its second harmonic; a line within 6 of twice a slow line is withheld when that slow line is the strongest local maximum of the whitened spectrum between 30 and 47 a minute, the measured spectrum has a local maximum beside twice it standing 3 times its local floor, and the slow line has 4 times the harmonic's power; it only withholds, no slow rate is ever shown; on generated pages a true 35 and 40 a minute went from a false 65 to 80 to nothing and 45 to 50 still read; on every received recording of the test page the reference-matched numbers were unchanged, laptop seconds with a number per 100 51.34 to 51.12, phone and Mac identical, and on a public lab set with a finger sensor shown 41.24% to 41.04% at the same error; off, as in test.60). The others are on unless set to false; `getBuildSwitches()` reports them. `getPulseCheck().followerBpm` shows the newest 8 s line the rate follows. | Each rule off: the behaviour before it existed. `bridgeGap`, on unless false: frames that stop for at most 2.5 s with the same face on both sides (centre within 0.3 face widths, width within 20%) are a freeze, not a break: the check and the analysis read across the hole instead of starting over (a camera that stalls no longer costs a whole window of collecting at every stall). On unless false, from 2026-11-06: `allPatches` (with `coherentFusion`, the line is read from the 115 face patches added at equal spread instead of the three regions; every other rule still reads the regions; a recording keeps the patches whenever the check reads them, so it replays the same). Off unless true: `fpsCeiling` (a window's line above 0.4 times its own frame rate, past what the camera resolves, is not a line; nothing changes at 30 fps). Off unless true: `tracker` (off unless true, being measured: one model, a filter over heart rates with a no-pulse state, decides whether a number shows and what it is, in place of the streak rules). |
| `foreheadPool` | OFF unless set to true, being measured. With `pulseCheck`, the forehead region the check reads is built from 49 small skin patches (32 on a grid over the forehead, 17 squares on forehead landmarks) instead of one box. Each second, from the previous 16 s only, a patch is left out when under half of it is skin or its brightness swings too far, the eighth that moves most is dropped, and the rest are weighted by how little colour noise they carry above the pulse band (Wang 2015, pixel-level rPPG). It never looks at the pulse band, another region or a rate. The cheeks stay boxes: there more area mostly adds noise the regions share. Measured on recorded lab webcam captures (three cameras) against a finger reference, with the guard: right numbers rose by about three fifths on the two weaker cameras and by about a quarter on the good one, within-5 accuracy not lower, and made-up seconds on no-pulse shuffles not higher than the box. Lab cameras only, and no people held out from the guard's choice yet; untested on phones and on darker skin. `getBuildSwitches().foreheadPool` reports it. Cost: a pixel pass over the patches per frame and one small spectrum per patch per second. | The forehead box, as before. |
| `light` | OFF unless set to true, being measured. With `pulseCheck`, the session decides how much light the screen should put on the face: `session.light()` gives the level in linear light, 1 from the first frame of the measurement (face or centre of the picture), then 0.5 once if the full light the app reported rendering burns the face out (red clipped on half of the face for 2 s), never back; a light that changes inside a measurement costs a whole 16 s window, so it is decided before the first one. The app renders what it can (a bright frame around the camera preview, a native shell's full brightness) and tells the session with `session.reportLight(level)`; burnout is judged only on full light reported. `session.light()` also gives `faceLuma` and `faceRedClip`. | Off: no light level. |
| `experimentalVitals` | Experimental, off by default. Hands over HRV and breathing in their own box, `session.getExperimentalVitals()` as `{ experimental: true, hrvRmssd, breathing }`, for research and testing, not for showing a person as a measurement. HRV has not passed a check against a reference: against an ECG it read several times too high. `breathing` is `{ rate, share }`: the breathing rate from the up-and-down motion of the chest and shoulders in a box below the chin (32-second window, 6 to 36 breaths a minute), and `share` near 1 for one clear rhythm, near 0 for noise; it needs the face mesh, a view of the chest and a still person, and is separate from the metrics' `respiration_rate`. It has so far been checked only on still people against a reference worked out from a finger sensor, not a breathing belt. `hrvRmssd` comes from the session's latest `getMetrics()` read, and only while a face is in view and the pulse check (when on) still shows the rate it proved; when a face comes back after a second away the engine's signal starts afresh (`resetSignal()`), so the HRV holds no samples from before it. With the pulse check off, the engine's own HRV, as published. With the pulse check on, `getMetrics()` and `getDebugSnapshot()` withhold HRV and breathing whether this option is on or off. | (default) `getExperimentalVitals()` returns null. |
| `experimentalHrv` | Experimental, with `experimentalVitals` and the pulse check on. `"tracking"` replaces the engine's HRV in `getExperimentalVitals()` with a tracking-band beat timer on the three face regions the check reads (`hrvFromRegions`): the frame clock de-jittered, POS per region, the regions summed, 0.7 to 3.5 Hz, 240 Hz, a band of 0.45 Hz around the camera's own 8 s rate track, a beat at each 2 pi of its phase, intervals off their local median by over 20% or touching a frame gap over 90 ms dropped, over the latest 60 s, and no HRV unless that window's SNR reaches 1 dB. Its window is in `hrvTracking` (`rmssdMs`, `sdnnMs`, `snrDb`, `centreBpm`, `kept`, `pairs`, `gated`, `reason`). Against a finger sensor on recorded webcam captures it read closer than the engine's timer, still no better than a constant guess: for research and A/B, never to show a person. | (default) `"engine"`: the engine's HRV, as above. |

Things to know while testing:

- **"Move closer" now means it.** The app adapter (`createRppgAppAdapter`) shows no heart rate and says "Move a
  little closer to the camera" while the face is smaller than the framing minimum. That minimum was 0.34 of the
  picture's width (a laptop user about 38 cm from the camera); on real webcam recordings faces were 0.136 to 0.263
  wide and read right against a reference pulse, yet every one was held at "move closer" with no number. It is
  now 0.12, set by measurement: the face finder loses a face at about 0.10, and between 0.10 and 0.12 some faces
  read far less often. To get 0.14.0's rule back, pass
  `createRppgAppAdapter({ gating: { framingThresholds: PUBLISHED_FRAMING_THRESHOLDS } })`. The "move back" (0.78) and
  "center your face" (0.18) limits are unchanged. Measured since on real webcam recordings, no size or position
  that kept the face in the picture gave a wrong reading (centre up to 0.91 of the width; faces up to 0.68 wide,
  where readings fall off because a 16:9 picture no longer holds the face top to bottom), so as blocks they withhold
  right readings. `createRppgAppAdapter({ gating: { framingAdvice: true } })` keeps the rate and shows the framing
  message as advice; no face still withholds. Off by default. A head too tall for the frame top to bottom (padded head box over 0.8 of the frame height,
  `maxHeight`, measured: readings fade from there while the face is still far under the 0.78 width limit) now gets
  "move back" as advice in every mode; the rate is never withheld for it. `PUBLISHED_FRAMING_THRESHOLDS` has no
  height limit. The "move closer" floor is judged against the frame's longer side (`longSide`), so a phone held upright
  (a portrait frame) gets "move closer" before the face finder loses the face: in portrait the finder loses a face at
  about the same pixel size as in landscape, which is a far larger share of the narrow width.

- **The pulse check needs face tracking.** With `faceMesh: "off"`, or if the face finder
  failed to load, there are no face regions to check, so no heart rate is shown. That is by
  design (no proof, no number). Check `diagnostics.faceTrackingMode`; set `pulseCheck: false`
  to see the SDK's own rate instead.
- **Silence is an answer.** The check stays quiet when the pulse cannot be read clearly (poor
  light, movement, a turned head). Expect most of a minute of a still face before a number, and
  for many faces none at all: the check refuses rather than guesses. A number that never comes is
  worth reporting, with the light and the camera used.
- **Below 58 beats a minute, the forehead and both cheeks must each carry the pulse.** Above it,
  two of the three agreeing are enough (both values set by measurement on recorded captures
  against a reference pulse). A person resting under 58 whose forehead cannot be read (a fringe, a
  cap, glare) gets no number. On a generated face with the pulse on the cheeks only, 70 showed
  after 24 s and 50 never did in 120 s, while `getPulseCheck().windowBpm` read 49 in every second
  after the first 30 and `streak` stayed at 0 or 1; with the pulse on the forehead too, 50 showed
  after 28 s.
- **The colour swap has no switch of its own.** When the camera's colour is too damaged to read,
  the check reads green minus the wall beside the face, over any wall it sees.
- **None of the fixes alone stops a number from a face with no pulse** (a photo, a lamp on a
  face). Only the pulse check does that.
- Every result worth keeping should be logged with `RPPG_WEB_BUILD_VERSION` and
  `session.getBuildSwitches()`.

## Guidance, camera helpers and the last reading

What every camera heart-rate app needs around the number, in the library so every app behaves the same:

```ts
import { createRppgSession, PulseDisplay, PULSE_DISPLAY_RECOMMENDED, PulseGuide, keepScreenOn, watchCameraReturn } from "@elata-biosciences/rppg-web";

const session = await createRppgSession({ video, pulseCheckResume: previous?.getPulseCheckResume() });
const display = new PulseDisplay(PULSE_DISPLAY_RECOMMENDED); // a 5 s step, recent for 30 s, 60% follow
const last = session.getLastReading(); // the person's last reading on this device (rememberRate, on unless false)
if (last) display.setLast({ bpm: last.bpm, atMs: last.atEpochMs }); // shown with its age until a new number
const guide = new PulseGuide();
const release = keepScreenOn(navigator, document, () => {});
const stop = watchCameraReturn(() => stream.getVideoTracks()[0], restartCamera);

setInterval(() => {
  const now = Date.now();
  display.push(now, session.getMetrics().bpm ?? null);
  const view = display.view(now);
  const { text } = guide.next(now, session.getGuideInput(now), view.kind === "live");
  render(view, text); // text is null unless the person must do something: add light, center the face, hold still
}, 250);
```

- `PulseGuide` gives one instruction, held for `ADVICE_HOLD_MS` before it changes, shown only when the person must act
  and never over a live number. `session.getGuideInput()` gathers what it needs: the picture's light, the face, the
  light the app reported with `reportLight`, head movement and face colour from the check's frames, the check's cause,
  and the camera's exposure where the browser reports it. Also importable alone from `@elata-biosciences/rppg-web/guide`.
- `keepScreenOn`, the grey-camera switch (`isGreyFrame`, `otherCamera`), `hdFallback` and `watchCameraReturn`: keep a
  phone awake while reading, move off an infrared camera, drop from HD when the device cannot keep up, and restart a
  camera the browser stopped while the page was hidden. Also from `@elata-biosciences/rppg-web/camera`.
- `rememberRate` keeps the last proven rate on the device (the app's own storage, never sent) and starts the next
  session from it; `pulseCheckResume` hands a rate across a camera restart. Both only gate: the number shown is always
  the face's own reading.

## What to put on screen

`PulseDisplay` turns the check's shown numbers into what the screen shows, so every app shows the same thing. Push
`shownPulseBpm(session.getPulseCheck())` (or null) once a second with the time; `view(now)` gives `measuring`, `live`
(the median of the numbers of the last 5 s), `recent` (no new number for over 5 s, up to 10 s: show it greyed) or `last`
(older: show it with its age, `agoS`). Apple's structure, one number with the latest kept and its age shown, without
Apple's 5 s block: on recorded webcam captures the block showed a number up to 10 s old and was right (within 5 bpm) 86.1% of
the time against 92.3% for this median, which also jumped 3 bpm or more 1.6 times a minute against 2.6. Past 10 s a
resting heart rate has moved by more than 5 bpm in 15% of cases, so the value is a past reading. It changes no reading.
`pulseProgress(session.getPulseCheck(), rules)` gives how close the check is to a number, 0 to 1, for a progress ring
(the first window filling to 0.5, then the counting streak; 1 with a number), back as well as forward.
`new PulseDisplay({ showEveryMs: PULSE_DISPLAY_SHOW_EVERY_MS })` changes the number on screen at most every 5 s, as Apple
Heart Rate does while it measures: on real-device recordings half the changes a minute at the same readings and error.
Two more options, each off (today's display) unless set, for a check whose tracker already smooths: `medianMs` (how far
back the median reaches, 5000 by default; 0 shows the newest number alone) and `hystBpm` (the number on screen changes
only by hystBpm or more, or by less once the new number has held for `PULSE_DISPLAY_HYST_HOLD_MS`, 3 s; 0 by default).
Off unless set (test.67): `smoothS` (seconds; one smoother over wall time, so every number counts by the time it covers
however many reads carried it, in place of the median, the refresh clock and `follow`) and `bandBpm` (with `smoothS`,
the number on screen moves once the smoothed value is this far from it, `PULSE_DISPLAY_BAND_BPM`, 2). They change no reading.

## Slow devices

`analysisRateFloor: true` (off unless set): the pulse keeps its samples on any CPU. The pulse sample is the mean colour
of skin regions read from the face the finder last placed; the finder only says where the face is. Where a frame the
finder runs on takes longer than a camera frame, each run costs frames the camera delivered. With the option, a finder
run the schedule asks for is put off and the frame reads its regions from the held face while all of these hold: the
schedule would give under `ANALYSIS_RATE_FLOOR_FPS` (9) analysed frames a second (`unheldRate`, from the median time of
the device's last `FINDER_COST_RUNS` (5) finder frames and the camera's measured frame interval); the finder frame is
longer than the camera's interval; the face is predicted to have moved under 2% of its width since it was found; it was
found at most `FACE_HOLD_MAX_MS` (1.5 s, so the finder's rhythm stays under the pulse band) ago; the check's blink gate is open. A find after held frames moves the regions
only when the points moved more than `FACE_HOLD_KEEP_SHIFT` (2% of the face's width), so a still face is read from the
same pixels. Nothing is latched or remembered, no worker is needed, and every browser engine runs it; a device over
the floor never holds. Pass a number for another floor, or `{ fps, keepShift, holdMs }`. `session.getRateFloor()` gives
`{ fps, keep_shift, hold_ms, held_frames, finder_runs, kept_finds, finder_ms_median, camera_frame_ms, unheld_fps,
max_age_ms }` for the saved file (null without the option). It acts on the finder on the page's thread and on visible
frames; with the finder in its worker (`faceFinderWorker`, or after a slow switch) it does nothing.

`slowSwitch: true` (off unless set) watches the frames that reach the check: under `SLOW_SWITCH_FPS` (9) a second on
average across the `SLOW_SWITCH_WINDOW_S` (16) whole seconds of the analysis window, in a row, counted only while the face
is tracked and the page visible and not in the first 3 s (a dip on a faster device does not switch it), the session moves the face finder to its Web Worker (as `faceFinderWorker: true`) and the check to
`SLOW_SWITCH_RULES` (rules `tracker` and `allPatches`), once, and calls `onSlowSwitch(record)`. Keep that per camera
and pass `slowSwitch: { remembered: true }` next time to start switched. `session.getSlowSwitch()` gives
`{ at_s, fps_before, fps_after_10s, remembered }` (null before a switch) for the saved file, and a recording keeps the
switch as an `"s"` event, so `replayPulseCheck` switches at the same frame (`{ slowSwitch: "ignore" }` replays as if it
never fired). The trigger is a measured rate, never a
device name. The finder's worker needs a browser that can run it there.

## Why no number, in one word

`pulseCheckCause(session.getPulseCheck(), faceInView)` names the check's first blocking cause: `noFace`, `lightFlicker`,
`waitingForBlink`, `collecting` (the 16 s window is still filling after a start or a reset: nothing to
fix), `noRate`, `weakSignal`, `agreeing`, or `shown`. `pulseCheckColourDamaged(state)` says whether the latest window
found the camera's colour damaged by the check's own measure; name light as the fix for a weak signal on a lit face
only then. On recorded sessions from a laptop and a phone, "more white light" on a lit face fell from 1,800 seconds to
501 this way, the rest being the window filling or a weak signal with nothing to say about light.

## Recording what the check was fed, and replaying it with other rules

A rule that was on or off cannot be judged from the numbers an app showed. So the session can keep
exactly what the check was fed, and the check can be replayed offline with any rules:

```ts
const session = await createRppgSession({
  video,
  faceMesh: "auto",
  recordPulseCheckInputs: true, // off by default; { seconds: 600 } keeps more
});
// ... after the capture, save the file
const text = serializePulseCheckRecording(session.getPulseCheckRecording()!);
```

```ts
// later, in Node or a page, with the same build
const recording = parsePulseCheckRecording(text);
const asShown = replayPulseCheck(recording); // every read's bpm equals its live value
const withoutScreenLight = replayPulseCheck(recording, { rules: { screenLight: false } });
for (const read of withoutScreenLight.reads) console.log(read.t, read.live, read.bpm);
```

- **What it keeps**, in order: every frame the check was handed (the colour of the forehead and
  both cheeks, the wall beside the face as tracked and as the camera read it, why no wall was
  found, the head's position or that none was found), every frame with no face, and every `getMetrics()` read with the rate it showed.
  No image is kept. The colour of the skin over time is enough to read a pulse from, so treat a
  saved file as the person's data.
- **Replay** runs the same `PulseCheck` code. `reads` has one entry per `getMetrics()` call: the
  rate the session would have shown (`bpm`), the rate it did show (`live`), the session's own
  reason for showing none (`"no_face"`, `"processor_failed"`) and the check's state.
  `evaluations` has one entry per second the check judged. `rules` works like
  `pulseCheckRules` (each left out takes its default); left out, the recording's own rules.
- **It changes nothing.** With recording on, every read and every state of the check are the
  same as with it off (tested through the session, and on the known-answer harness). With it
  off, the session builds the same plain `PulseCheck` as before.
- **Memory is bounded.** The newest 5 minutes are kept (`PULSE_CHECK_RECORDING_SECONDS`), and at
  most 120 events a second of that. Measured at 30 frames a second with one read per frame:
  18,000 events, about 7 MB held, 3.6 MB as JSON; a longer session stays at that, and
  `dropped` counts what was let go. The time per frame did not change measurably.
- **Exact only when complete.** A replay gives back every shown number only for a recording
  with `dropped: 0`. One that let its start go replays as a check that began at its first kept
  event, so its first numbers can differ. Save before the bound is reached, or set `seconds`.
- **The format** is JSON with `format: "rppg-web/pulse-check-inputs"` and `version: 1`
  (`PulseCheckRecording`, `PulseCheckInputEvent`). Use `serializePulseCheckRecording`, not
  `JSON.stringify`: a frame can hand the check a number JSON cannot hold (not a number, an
  infinity), and the replay must get it back. A replay refuses another format or version.

## What the original package is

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

If you are evaluating the SDK for the first time, start with the
`create-elata-demo` rPPG template before integrating manually.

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
that URL failed with (the published 0.14.0 raises no error). The same happens in a production build deployed under a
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
  // Vite 6 only: its default build target has no top-level await, which the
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
  TRADELOCK_RGB_WEIGHTED_V1_PIXEL_SAMPLER,
  MCD_PROXY_INPUT_V1_PROFILE,
  createRppgSession,
} from "@elata-biosciences/rppg-web";

const session = await createRppgSession({
  video: videoEl,
  faceMesh: "auto",
  roiGeometryProfile: MCD_PROXY_INPUT_V1_PROFILE,
  roiPixelSampler: TRADELOCK_RGB_WEIGHTED_V1_PIXEL_SAMPLER,
});
```

The built-in profiles have deliberately narrow meanings:

| Profile | Contract |
|---------|----------|
| `ELATA_FACE_YCBCR_V1_PROFILE` | Current SDK forehead/cheek geometry; default. |
| `MCD_PROXY_INPUT_V1_PROFILE` | Frozen five-ROI geometry used by the waveform proxy model. |
| `TRADELOCK_LIVE_FOREHEAD_V1_PROFILE` | Landmark-anchored forehead rectangle for TradeLock live-pipeline replay and ablation. |
| `ELATA_YCBCR_V1_PIXEL_SAMPLER` | SDK YCbCr skin predicate and fallback semantics. |
| `TRADELOCK_RGB_WEIGHTED_V1_PIXEL_SAMPLER` | TradeLock normalized-RGB skin predicate with center weighting. |

Geometry and sampling profiles are independent because the waveform model's input
geometry and the TradeLock live forehead ROI are not the same algorithm. Keep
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
  roiPixelSampler: TRADELOCK_RGB_WEIGHTED_V1_PIXEL_SAMPLER,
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
clinical measurement; use `affect.ts` separately when face-derived affect is
actually intended.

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

`@elata-biosciences/rppg-web` and `@elata-biosciences/eeg-web` are tested in
lockstep in this repo. Prefer matching package versions unless release notes
say otherwise.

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

- `src/*.ts`: source edited in this repo
- `dist/*.js`: emitted runtime files
- `dist/*.d.ts`: emitted type declarations
- `pkg/*`: packaged WASM runtime assets
- `demo/*`: demo-only files

## Troubleshooting

- If `session.backendMode` is `unavailable`, make sure your app is serving the packaged `pkg/rppg_wasm.js` and `.wasm` assets.
- If you see "backend pipeline has no push_sample API", make sure you are using `createRppgSession()` or a backend created through the normalized wrappers rather than constructing generated bindings directly.
- If you hit `wasmrppgpipeline_new`, make sure the underlying WASM module was initialized before creating low-level pipelines and prefer the package helpers over raw generated constructors.
- If you see deprecated init warnings, route startup through `initEegWasm()` instead of calling generated init exports with raw strings, URLs, or buffers.
- If camera access fails, verify that the page has permission to use `getUserMedia` and that the browser supports the required APIs.
- If you want a known-good starting point, scaffold the `rppg-demo` template with `create-elata-demo` and compare your setup against it.

## Release Notes

For release flow, dist-tags, and recovery guidance, see
[docs/releasing.md](https://github.com/Elata-Biosciences/elata-bio-sdk/blob/main/docs/releasing.md).
