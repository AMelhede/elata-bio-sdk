---
"@elata-biosciences/rppg-web": minor
---

rppg-web 0.15.0: `pulseCheck` (a heart rate is reported only while a real pulse is proven, `pulseCheck: false` for the 0.14.0 behaviour), its rules, seven fix switches on by default, `kindDefaults` (on by default: the session runs the gated rules and display of the detected device kind under the app's own settings; `kindDefaults: false` for the plain defaults), `rememberRate`, the tracker and local-spread rules (off in the bare rule set, on by kind through `kindDefaults`), `smallBlinks` (off by default), recording for offline tests, display and camera helpers, `preloadRppg()`. Removed: `confidence`, rules `trackLine`, `harmonicStart` and `startEvidence` (deleted), option `analysisRateFloor`. See CHANGELOG.md for the full list and the known issues.
