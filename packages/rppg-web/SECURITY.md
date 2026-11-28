# Security policy: @elata-biosciences/rppg-web

## Reporting
Email `security@elata.bio`, or use GitHub private vulnerability reporting on the repository. Never a public issue.
Include the version, browser and OS, steps or a proof of concept, and the impact you see. We acknowledge within
5 business days, agree a fix and a disclosure date with you, and credit you unless you ask us not to.
Supported: the latest 1.x release. Fixes ship as patch releases; there is no bug bounty.

## What the package is
Browser-only ESM, zero runtime dependencies, no install scripts. It reads frames from a camera stream the page or
its host opened, computes a heart rate in WebAssembly in the page, and hands numbers to the app's callbacks. It sends
nothing over the network and loads only its engine and face finder files, from the page's own origin by default.

## Assets
1. Camera frames (a face). 2. Heart rates, which can be health data. 3. The page's integrity (no code injection).

## Threat model
| Threat | Defence in the package | What the app must do |
| --- | --- | --- |
| Frames or rates sent off the device | No network code but asset loading; default assets are same origin | Keep `connect-src 'self'` in CSP; keep readings to its own policy |
| A changed face finder or model (supply chain) | The asset CLI pins sha256 for both models; tasks-vision pinned at 0.10.18; no runtime deps | Commit or lockfile the copied files; serve them from its origin; avoid `GOOGLE_HOSTED_LANDMARKER` if a third-party host is not acceptable |
| Script injection through package output | No `eval`, `new Function` or HTML sinks; the host writes text with `textContent` | A CSP without `unsafe-eval` (only `wasm-unsafe-eval` is needed) |
| Malicious messages to the host or client (`postMessage`) | Protocol version and plain-data checks on every message; the client accepts only its parent window; unknown or malformed messages are dropped | Pass `targetOrigin` to `serve()`; restrict metrics with the host's allowed list |
| Prototype pollution through stored or received data | Stored data and snapshots are read by fixed keys; messages must be plain objects | Nothing |
| Stored rates read by other code on the origin | One `localStorage` key, rates and times only | `rememberRate: false` or its own store; call `clearLastReading()` on "delete my data" |
| A camera left on after the app stops | `host.stop()` closes the camera it opened | Stop the tracks of any stream the app opened itself |
| A dependency confusion or tampered tarball | Published under the `@elata-biosciences` scope with zero dependencies | Install with a lockfile and integrity hashes (npm does this) |

## Out of scope
The camera permission prompt and its UI (the browser's), the app's own handling of readings, and medical accuracy
(the package is not a medical device).

## Minimum Content Security Policy
`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'`, plus `worker-src 'self' blob:` with
`backgroundFrames: true`. No `unsafe-eval`, no `unsafe-inline`, no COOP or COEP headers needed.
