import { frameAdvanceGate } from "./frameAdvance.js";
import { resolveFixSwitches, } from "./fixSwitches.js";
import { FACE_WORKER_MAX_AGE_MS } from "./faceFinderWorker.js";
import { createBackgroundFrameFeed, } from "./backgroundFrames.js";
import { ELATA_FACE_YCBCR_V1_PROFILE, FUSION_ROI_NAMES, } from "./roiProfile.js";
/**
 * Frame source backed by MediaPipe FaceLandmarker (tasks-vision). Each frame
 * carries the face ROI + forehead/cheek sub-ROIs (for rPPG) plus the raw
 * landmarks and blendshape coefficients (for affect / valence-arousal).
 *
 * Unlike the legacy FaceMesh (async send/onResults), FaceLandmarker.detectForVideo
 * is synchronous, so detection happens inline in the capture loop.
 */
/**
 * Widest frame the pipeline reads, in pixels. The pulse is the mean colour of a skin patch,
 * and camera noise in that mean falls with the square root of the pixel count, so past a few
 * thousand pixels per patch more resolution buys nothing: at 640 wide a cheek patch still
 * averages thousands of pixels, putting sensor noise far under a 0.5% pulse. Every later step
 * (skin mask, region means, fusion, the pulse check) costs time in proportion to pixels, so
 * reading a 1280x960 camera at full size cut the analysed frame rate to ~7 per second
 * (measured 2026-10-02, a laptop webcam and a 1280x960 test feed alike).
 */
export const MAX_ANALYSIS_WIDTH = 640;
/** Analysis frame size for a video size: same aspect, at most MAX_ANALYSIS_WIDTH wide. */
export function analysisSize(videoWidth, videoHeight) {
    const scale = Math.min(1, MAX_ANALYSIS_WIDTH / videoWidth);
    return {
        width: Math.max(1, Math.round(videoWidth * scale)),
        height: Math.max(1, Math.round(videoHeight * scale)),
    };
}
/**
 * Fix landmarkEveryOther: how many frames in a row reuse the last landmarks (the finder runs on every third frame), and
 * the oldest landmarks ever reused. Throttled 3x on a generated face (testbed bench/ka-cost.mjs, three runs each,
 * 2026-10-30): every third frame analysed a mean 8.5 frames a second against 7.1 for every other and showed a number
 * on 28 of 45 s in every run (6 to 20 for every other); every fourth was faster on average but collapsed in one run.
 * On received sessions a head moves a median 0.2% of the face's width in 133 ms (95th percentile under 5%; evidence
 * repo tools/headstep.mjs), inside the regions' own smoothing, so two reused frames keep the regions on the same skin.
 * 150 ms is two frames at 15 a second, the slowest the testers' laptops ran.
 */
export const LANDMARK_REUSE_FRAMES = 2;
export const LANDMARK_REUSE_MAX_MS = 150;
/**
 * A still face is reused for longer: once two finder runs in a row put the face within LANDMARK_STILL_SHIFT of its width
 * when projected over LANDMARK_STILL_REUSE_MAX_MS, up to LANDMARK_STILL_REUSE_FRAMES frames reuse it, none older than
 * that. The finder is about 71% of the page's CPU at every third frame (Chromium profile, 4x slowed, 2026-10-31), so
 * this hands frames back where most reading time is spent. A moving face keeps the limits above. Measured 2026-10-31:
 * on received sessions a face moves a median 0.5% of its width in 300 ms (90th percentile 3 to 6%, when people move, the
 * case this excludes); a moving face with a planted 72 bpm pulse, CPU slowed 2x: 8.4 frames analysed a second against 13.1
 * and 14.9 with the finder on every sixth frame, the same seconds with a rate (40/41 against 39/41) and error (0.4 against
 * 0.5 bpm); the generated no-pulse face made up no number in 4 runs each, with the blink gate on or off.
 */
export const LANDMARK_STILL_REUSE_FRAMES = 5;
export const LANDMARK_STILL_REUSE_MAX_MS = 300;
export const LANDMARK_STILL_SHIFT = 0.02;
/**
 * Session option analysisRateFloor (off unless set): the pulse keeps its samples on any CPU. The pulse sample is the
 * mean colour of skin regions, read from the face box the finder last placed; the finder only says where the face is.
 * Where the finder takes longer than a camera frame, every run costs frames the camera delivered, and the fixed ages
 * above (150 and 300 ms) then end the reuse before it starts: the slowed bench analysed 4 to 9 of 15 frames a second,
 * each one a finder frame 200 to 330 ms apart (evsave TRIED 2026-11-12, L1). With the option, a finder run that the
 * schedule above asks for is put off, and the frame reads its regions from the held face, while ALL of these hold:
 *   1. the device is starved: with the finder frame as long as this device's last five took (their median, measured)
 *      and the camera's measured frame interval, the schedule above gives fewer than `fps` analysed frames a second
 *      (unheldRate: a prediction from two measurements, no window to fill, so it holds from the first second);
 *   2. a finder frame takes longer than the camera's frame interval (it costs frames; a slow camera on a fast CPU is
 *      left alone, holding would buy it nothing);
 *   3. the face is predicted to have moved under LANDMARK_STILL_SHIFT of its width since it was found, from its speed
 *      between the last two finds (the still-face rule above is this at 300 ms);
 *   4. it was found at most FACE_HOLD_MAX_MS ago (a head that starts to move is seen within that time, and the finder's
 *      own rhythm, one run per hold, stays under the pulse band);
 *   5. the check's blink gate is open (as for the still-face reuse: until then the finder keeps sampling the eyes).
 * A hold runs to limits 3 and 4, because a still face found again sooner tells the pulse nothing: the analysed rate
 * then follows the camera, less the one finder run every FACE_HOLD_MAX_MS. Nothing is latched and nothing is
 * remembered: a device over the floor never holds, and one that speeds up stops holding once three of its last five
 * finder frames say so.
 * `fps` comes from the band: a 180 bpm pulse is 3 Hz and the check trusts a line up to a third of the frame rate (rule
 * fpsCeiling's share), so 9 frames a second.
 *
 * A find that follows held frames moves the regions only when the face moved: when the new points lie within
 * `keepShift` of the face's width of the held ones on average, the held ones stay in use, so a still face is read from
 * the same pixels for as long as it stays, and the regions never re-snap at the finder's own rhythm (about once a
 * second on a slow device, inside the pulse band; testbed DECISIONS face-worker 2026-10-31).
 */
export const ANALYSIS_RATE_FLOOR_FPS = 9;
/**
 * The longest a found face is held, ms. From the band: one finder frame per hold is a rhythm in the samples, and it must
 * sit under the lowest rate the check reads (0.7 Hz, a period of 1429 ms), so the hold is the next half second above.
 * On the head tracks of 82 received files (evsave tools/headhold.mjs, a 267 ms finder frame on a 15 fps camera) the
 * frames held this way are more than 5% of the face's width from the held points in 5.3% (phones) and 5.8% (laptops)
 * of cases, against 7.4% and 6.8% for the plain 150 ms reuse every device runs today; 1000 ms gives 4.1% and 4.2% with
 * a rhythm inside the band, 2000 ms 6.1% and 6.3%.
 */
export const FACE_HOLD_MAX_MS = 1500;
export const FACE_HOLD_KEEP_SHIFT = 0.02;
/** Finder frames whose median time stands for this device's (one slow run, a collector's pause, does not start a hold). */
export const FINDER_COST_RUNS = 5;
/**
 * Frames a second that reach pulse analysis under the still-face schedule (a find, then up to
 * LANDMARK_STILL_REUSE_FRAMES frames no older than LANDMARK_STILL_REUSE_MAX_MS) when a finder frame takes
 * `finderFrameMs` and the camera delivers a frame every `frameMs`: the first frame after the finder returns is frame
 * k0, the frames up to the age limit reuse it, the next one is the next find. `reuse` false is the finder on every
 * frame (fix landmarkEveryOther off).
 */
export function unheldRate(finderFrameMs, frameMs, reuse = true) {
    if (!(frameMs > 0) || !(finderFrameMs >= 0))
        return Infinity;
    const k0 = Math.floor(finderFrameMs / frameMs + 1e-6) + 1;
    const r = reuse
        ? Math.max(0, Math.min(LANDMARK_STILL_REUSE_FRAMES, Math.floor(LANDMARK_STILL_REUSE_MAX_MS / frameMs + 1e-6) - k0 + 1))
        : 0;
    return ((1 + r) * 1000) / ((k0 + r) * frameMs);
}
/** Mean distance between two finds' points, as a share of the newer face's width. */
export function landmarkShift(a, b) {
    const n = Math.min(a.length, b.length);
    if (!n)
        return Infinity;
    let sum = 0, lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n; i++) {
        sum += Math.hypot(b[i].x - a[i].x, b[i].y - a[i].y);
        if (b[i].x < lo)
            lo = b[i].x;
        if (b[i].x > hi)
            hi = b[i].x;
    }
    return sum / n / Math.max(1e-6, hi - lo);
}
/** Centre and width of a set of landmarks, in the landmarks' own (normalised) units. */
function faceSpan(lm) {
    let sx = 0, sy = 0, lo = Infinity, hi = -Infinity;
    for (const p of lm) {
        sx += p.x;
        sy += p.y;
        if (p.x < lo)
            lo = p.x;
        if (p.x > hi)
            hi = p.x;
    }
    return { x: sx / lm.length, y: sy / lm.length, w: Math.max(1e-6, hi - lo) };
}
export class MediaPipeFaceFrameSource {
    constructor(video, faceLandmarker, fps = 30, roiGeometryProfile = ELATA_FACE_YCBCR_V1_PROFILE, fixes) {
        this.video = video;
        this.faceLandmarker = faceLandmarker;
        this.fps = fps;
        this.roiGeometryProfile = roiGeometryProfile;
        this.onFrame = null;
        this.onError = null;
        this.running = false;
        this.vfcHandle = null;
        this.smoothedFaceRoi = null;
        this.lastError = null;
        /**
         * Session option faceFinderWorker: the face finder in a Web Worker (faceFinderWorker.ts), or null for the finder on
         * this thread. With it, every frame's regions are read here from the newest landmarks the worker returned.
         */
        this.asyncFinder = null;
        /** A frame is on its way to the worker (the bitmap is being made), so no second one is sent. */
        this.finderSending = false;
        /** Fix landmarkEveryOther: the last landmarks the face finder found and when, and how many frames in a row have reused them since. */
        this.lastFound = null;
        this.reuseRun = 0;
        /** The two finder runs in a row put the face still (LANDMARK_STILL_SHIFT), so its landmarks may be reused for longer. */
        this.faceStill = false;
        /**
         * Whether the check's blink gate is satisfied (PulseCheck.blinkGateOpen, wired by DemoRunner): the longer reuse
         * waits for it, so the finder samples the eyes at least every LANDMARK_REUSE_MAX_MS until the gate has its blink (a
         * blink lasts about 100 to 400 ms; sampling every 200 ms held the gate for 11 and 15 s in 2 of 4 runs, and a private
         * blink detector in this source disagreed with the check's and held it for 27 s, 2026-10-31). A photo never blinks,
         * so it never gets the longer reuse. Without a check, never.
         */
        this.blinkGateOpen = () => false;
        /**
         * Session option analysisRateFloor (see ANALYSIS_RATE_FLOOR_FPS): null for off. Acts on the finder on this thread and
         * on visible frames only; the worker finder and the hidden-page feed keep their own schedules.
         */
        this.rateFloor = null;
        /** The clock a finder run is timed on (a test hands its own). */
        this.clock = () => performance.now();
        /** How long the last FINDER_COST_RUNS frames the finder ran on took on this thread, draw to handed on, ms. */
        this.finderCosts = [];
        /** The camera's frame interval as frameIntervalMs last gave it, for the record. */
        this.lastFrameMs = null;
        /** The callbacks of about the last second with the camera's own frame count, for its frame interval. */
        this.presented = [];
        /** The newest find's centre, width and time, and the face's speed between the last two finds (share of width per ms). */
        this.lastSpan = null;
        this.facePerMs = Infinity;
        /** A frame since the last finder run read a held face. */
        this.heldSinceFind = false;
        this.floorStats = { held: 0, runs: 0, kept: 0, maxAge: 0, costs: [] };
        /**
         * Session option backgroundFrames (backgroundFrames.ts): while the page is hidden, frames come from the camera track
         * read in a worker instead of the video element, which gets no frame callbacks hidden. Set before start().
         */
        this.backgroundFrames = false;
        /**
         * Session option backgroundWorkerRead (on with backgroundFrames unless false): hidden frames drawn at the analysis size
         * and read in the feed's worker, checked byte for byte against this source's own read first (backgroundFrames.ts).
         */
        this.backgroundWorkerRead = true;
        /** A test or app may hand its own feed; otherwise start() makes the worker feed from the video's track. */
        this.backgroundFeed = null;
        this.onVisibility = null;
        /** Frames analysed from the background feed (diagnostics). */
        this.backgroundFramesRead = 0;
        /**
         * Session option backgroundEveryMs (BackgroundDuty in backgroundFrames.ts): while hidden, frames are analysed in
         * bursts and dropped in the worker between them. Set before start(), with `backgroundReadingMark` (the session's).
         */
        this.backgroundDuty = null;
        this.backgroundReadingMark = () => ({ evaluations: 0, measured: false, passive: 0 });
        this.dutyTimer = null;
        /**
         * The two paths' clocks are not assumed to agree (the track's frame timestamps against the video's mediaTime), so at
         * each switch the new path's clock is moved to continue the old one by the wall time that passed.
         */
        this.clockPath = null;
        this.clockOffset = 0;
        this.lastTs = null;
        this.lastTsWall = 0;
        this.fixes = resolveFixSwitches(fixes);
        this.canvas = document.createElement("canvas");
        const size = this.frameSize(video.videoWidth || video.width || 320, video.videoHeight || video.height || 240);
        this.canvas.width = size.width;
        this.canvas.height = size.height;
        const ctx = this.canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx)
            throw new Error("2D context unavailable");
        this.ctx = ctx;
    }
    async start() {
        if (this.running)
            return;
        this.running = true;
        const interval = 1000 / this.fps;
        const vfc = this.video.requestVideoFrameCallback;
        if (typeof vfc === "function") {
            const cb = (now, metadata) => {
                if (!this.running)
                    return;
                // A late callback while the background feed has the frames: skip it, never analyse a frame twice.
                if (!this.backgroundActive())
                    this.detectAndEmit(now, metadata);
                this.vfcHandle = this.video.requestVideoFrameCallback(cb);
            };
            this.vfcHandle = this.video.requestVideoFrameCallback(cb);
        }
        else {
            // A camera slower than the timer is read once per frame it presents, not once per tick (frameAdvance.ts).
            const advanced = frameAdvanceGate(this.video);
            const tick = () => {
                if (!this.running)
                    return;
                // performance.now(), the clock requestVideoFrameCallback gives: every frame time in the library is on it.
                // Date.now() here froze the page where the callback is missing (Safari before 15.4, Firefox before 132).
                if (advanced())
                    this.detectAndEmit(performance.now(), null);
                setTimeout(tick, interval);
            };
            tick();
        }
        if (this.backgroundFrames)
            this.startBackground();
    }
    hidden() {
        return typeof document !== "undefined" && document.visibilityState === "hidden";
    }
    backgroundActive() {
        return this.backgroundFeed != null && this.hidden();
    }
    startBackground() {
        if (!this.backgroundFeed) {
            const stream = this.video.srcObject;
            const track = stream && typeof stream.getVideoTracks === "function" ? stream.getVideoTracks()[0] : undefined;
            const workerRead = this.backgroundWorkerRead ? { workerReadMaxWidth: this.fixes.analysisWidth ? MAX_ANALYSIS_WIDTH : 0 } : {};
            this.backgroundFeed = track ? createBackgroundFrameFeed(track, this.video, workerRead) : null;
        }
        const feed = this.backgroundFeed;
        if (!feed)
            return;
        feed.onFrame = (f) => {
            try {
                if (this.running && this.hidden()) {
                    this.backgroundFramesRead += 1;
                    this.detectAndEmit(performance.now(), null, f);
                    this.dutyStep();
                }
            }
            finally {
                f.close();
                feed.ack();
            }
        };
        feed.onWake = () => this.dutyWake();
        this.onVisibility = () => this.backgroundVisibility();
        if (typeof document !== "undefined")
            document.addEventListener("visibilitychange", this.onVisibility);
        this.backgroundVisibility();
    }
    /** Visible: the video path, no schedule. Hidden: the feed, all the time or (backgroundDuty) a burst from now. */
    backgroundVisibility() {
        const feed = this.backgroundFeed;
        if (!feed)
            return;
        const duty = this.backgroundDuty;
        const hidden = this.hidden();
        if (duty) {
            const now = performance.now();
            if (hidden && duty.phase === "visible")
                duty.begin(now, this.backgroundReadingMark(), Date.now());
            else if (!hidden)
                duty.visible(now);
            this.dutyArm();
        }
        feed.setActive(hidden);
    }
    /** After each frame in a burst: end the burst once its reading stood long enough, or at its longest. */
    dutyStep() {
        const duty = this.backgroundDuty;
        if (!duty || duty.phase !== "burst")
            return;
        if (!duty.step(performance.now(), this.backgroundReadingMark())) {
            this.backgroundFeed?.setActive(false);
            this.dutyArm();
        }
    }
    /** The schedule's timer came: a burst at its longest ends, a rest that is over starts the next burst. */
    dutyWake() {
        const duty = this.backgroundDuty;
        if (!duty || !this.running || !this.hidden())
            return;
        const now = performance.now();
        const next = duty.nextMs();
        if (duty.phase === "rest" && next != null && now >= next - 50) {
            duty.begin(now, this.backgroundReadingMark(), Date.now());
            this.backgroundFeed?.setActive(true);
        }
        else if (duty.phase === "burst")
            this.dutyStep();
        this.dutyArm();
    }
    /** Set the one timer for the schedule's next moment: the worker's (keeps its time hidden), else the page's. */
    dutyArm() {
        if (this.dutyTimer != null)
            clearTimeout(this.dutyTimer);
        this.dutyTimer = null;
        const duty = this.backgroundDuty;
        const next = duty?.nextMs();
        if (!duty || next == null)
            return;
        const ms = Math.max(0, next - performance.now());
        const feed = this.backgroundFeed;
        if (feed?.wakeIn)
            feed.wakeIn(ms);
        else
            this.dutyTimer = setTimeout(() => this.dutyWake(), ms);
    }
    /** The frame's time on the source's one clock: the path's own clock, continued across a switch of path. */
    frameClock(raw, path, wall) {
        if (this.clockPath !== path) {
            // The wall gap is never negative: a video callback's time can run slightly ahead of performance.now().
            if (this.clockPath != null && this.lastTs != null)
                this.clockOffset = this.lastTs + Math.max(1, wall - this.lastTsWall) - raw;
            this.clockPath = path;
        }
        const t = raw + this.clockOffset;
        this.lastTs = t;
        this.lastTsWall = wall;
        return t;
    }
    async stop() {
        this.running = false;
        this.smoothedFaceRoi = null;
        this.lastFound = null;
        this.reuseRun = 0;
        this.faceStill = false;
        this.lastSpan = null;
        this.facePerMs = Infinity;
        this.heldSinceFind = false;
        this.finderCosts = [];
        this.presented = [];
        // A result from before the stop belongs to the old frames: drop it, so a restart never places regions from it.
        this.asyncFinder?.take();
        this.pendingBlendshapes = undefined;
        if (this.onVisibility && typeof document !== "undefined")
            document.removeEventListener("visibilitychange", this.onVisibility);
        this.onVisibility = null;
        this.backgroundFeed?.close();
        this.backgroundFeed = null;
        if (this.dutyTimer != null)
            clearTimeout(this.dutyTimer);
        this.dutyTimer = null;
        this.backgroundDuty?.visible(performance.now());
        this.clockPath = null;
        this.clockOffset = 0;
        this.lastTs = null;
        const cancel = this.video.cancelVideoFrameCallback;
        if (this.vfcHandle !== null && typeof cancel === "function") {
            cancel.call(this.video, this.vfcHandle);
            this.vfcHandle = null;
        }
    }
    getLastError() {
        return this.lastError;
    }
    /** Canvas size for a video size: capped at MAX_ANALYSIS_WIDTH with analysisWidth on, else full size as published. */
    frameSize(w, h) {
        return this.fixes.analysisWidth
            ? analysisSize(w, h)
            : { width: w, height: h };
    }
    detectAndEmit(now, metadata, trackFrame) {
        // analysisRateFloor: a frame the finder ran on is timed whole (draw, find, read, handed on): the thread's time.
        const frameT0 = this.rateFloor ? this.clock() : 0;
        // A frame the feed's worker already drew at the analysis size and read: its bytes go on the canvas (for the face
        // finder) and are the frame's pixels, the same bytes this source's own draw and read give (checked by the feed).
        const read = trackFrame != null && "pixels" in trackFrame ? trackFrame : null;
        // Resize canvas if the video dimensions became known after construction.
        const srcW = trackFrame ? trackFrame.displayWidth : this.video.videoWidth;
        const srcH = trackFrame ? trackFrame.displayHeight : this.video.videoHeight;
        if (srcW) {
            const size = this.frameSize(srcW, srcH);
            if (this.canvas.width !== size.width ||
                this.canvas.height !== size.height) {
                this.canvas.width = size.width;
                this.canvas.height = size.height;
            }
        }
        // Draw the frame once at analysis size, then find the face in THAT image: the face
        // finder scales its input to ~256 px internally, so the full camera frame only cost it
        // a larger copy (measured 2026-10-02: ~62 ms of a ~77 ms frame at 1280x960), and the
        // landmarks now come from exactly the pixels the regions are sampled from, not from a
        // live video frame that may have advanced in between.
        try {
            if (read) {
                if (this.canvas.width !== read.width || this.canvas.height !== read.height) {
                    this.canvas.width = read.width;
                    this.canvas.height = read.height;
                }
                this.ctx.putImageData(new ImageData(read.pixels, read.width, read.height), 0, 0);
            }
            else
                this.ctx.drawImage((trackFrame ?? this.video), 0, 0, this.canvas.width, this.canvas.height);
        }
        catch (error) {
            this.reportError("capture_failed", "capture", error);
            return;
        }
        let landmarks = null;
        let blendshapes;
        let ranFinder = false;
        if (this.asyncFinder) {
            const finder = this.asyncFinder;
            for (const r of finder.take()) {
                const prev = this.lastFound;
                if (r.landmarks && r.landmarks.length && prev && r.atMs > prev.atMs) {
                    const a = faceSpan(prev.landmarks), b = faceSpan(r.landmarks);
                    const perMs = Math.hypot(b.x - a.x, b.y - a.y) / b.w / (r.atMs - prev.atMs);
                    this.faceStill = perMs * LANDMARK_STILL_REUSE_MAX_MS < LANDMARK_STILL_SHIFT;
                }
                else
                    this.faceStill = false;
                this.lastFound = r.landmarks && r.landmarks.length ? { landmarks: r.landmarks, atMs: r.atMs } : null;
                if (r.blendshapes && r.blendshapes.length)
                    this.pendingBlendshapes = r.blendshapes.map((c) => ({ categoryName: c.categoryName, score: c.score }));
            }
            if (!finder.busy && !this.finderSending && typeof createImageBitmap === "function") {
                this.finderSending = true;
                const at = now;
                createImageBitmap(this.canvas)
                    .then((bitmap) => {
                    this.finderSending = false;
                    if (this.running && this.asyncFinder === finder && !finder.busy)
                        finder.request(bitmap, at);
                    else
                        bitmap.close();
                })
                    .catch(() => {
                    this.finderSending = false;
                });
            }
            if (this.lastFound && now - this.lastFound.atMs <= FACE_WORKER_MAX_AGE_MS)
                landmarks = this.lastFound.landmarks;
            blendshapes = this.pendingBlendshapes;
            this.pendingBlendshapes = undefined;
        }
        else {
            // Fix landmarkEveryOther: the LANDMARK_REUSE_FRAMES frames after a found face reuse its landmarks while fresh.
            const longer = this.faceStill && this.blinkGateOpen();
            const maxFrames = longer ? LANDMARK_STILL_REUSE_FRAMES : LANDMARK_REUSE_FRAMES;
            const maxMs = longer ? LANDMARK_STILL_REUSE_MAX_MS : LANDMARK_REUSE_MAX_MS;
            const reuse = this.fixes.landmarkEveryOther &&
                this.lastFound != null &&
                this.reuseRun < maxFrames &&
                now - this.lastFound.atMs <= maxMs;
            // analysisRateFloor: the finder is put off and the frame reads the held face (holdFace: all five conditions).
            const floor = trackFrame ? null : this.rateFloor;
            if (floor)
                this.notePresented(now, metadata);
            const hold = !reuse && floor != null && this.lastFound != null && this.holdFace(now, floor.fps, floor.holdMs);
            if ((reuse || hold) && this.lastFound) {
                landmarks = this.lastFound.landmarks;
                if (reuse)
                    this.reuseRun += 1;
                else {
                    this.heldSinceFind = true;
                    this.floorStats.held += 1;
                }
                if (floor)
                    this.floorStats.maxAge = Math.max(this.floorStats.maxAge, now - this.lastFound.atMs);
            }
            else
                try {
                    this.reuseRun = 0;
                    ranFinder = floor != null;
                    const result = this.faceLandmarker.detectForVideo(this.fixes.analysisWidth || trackFrame ? this.canvas : this.video, now);
                    landmarks = result?.faceLandmarks?.[0] ?? null;
                    const prev = this.lastFound;
                    if (floor)
                        this.floorStats.runs += 1;
                    // The face's speed is read between the two newest finds; with the floor a kept find leaves older points in
                    // lastFound, so the newest find's own span is kept beside it (equal to lastFound's without the option).
                    const from = floor && prev && this.lastSpan && this.lastSpan.atMs === prev.atMs
                        ? this.lastSpan
                        : prev
                            ? { ...faceSpan(prev.landmarks), atMs: prev.atMs }
                            : null;
                    if (landmarks && landmarks.length && from && prev && now > from.atMs) {
                        const b = faceSpan(landmarks);
                        const perMs = Math.hypot(b.x - from.x, b.y - from.y) / b.w / (now - from.atMs);
                        this.faceStill = perMs * LANDMARK_STILL_REUSE_MAX_MS < LANDMARK_STILL_SHIFT;
                        this.facePerMs = perMs;
                    }
                    else {
                        this.faceStill = false;
                        this.facePerMs = Infinity;
                    }
                    if (floor) {
                        this.lastSpan = landmarks && landmarks.length ? { ...faceSpan(landmarks), atMs: now } : null;
                        // A find after held frames moves the regions only when the face moved (FACE_HOLD_KEEP_SHIFT).
                        if (this.heldSinceFind && landmarks && landmarks.length && prev && landmarkShift(prev.landmarks, landmarks) <= floor.keepShift) {
                            landmarks = prev.landmarks;
                            this.floorStats.kept += 1;
                        }
                        this.heldSinceFind = false;
                    }
                    this.lastFound = landmarks ? { landmarks, atMs: now } : null;
                    const categories = result?.faceBlendshapes?.[0]?.categories;
                    if (categories && categories.length) {
                        blendshapes = categories.map((c) => ({
                            categoryName: c.categoryName,
                            score: c.score,
                        }));
                    }
                }
                catch (error) {
                    this.reportError("face_mesh_failed", "face_mesh", error);
                }
        }
        try {
            const img = read
                ? { data: read.pixels }
                : this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
            const ts = trackFrame
                ? this.frameClock(trackFrame.timestamp / 1000, "track", now)
                : this.frameClock(typeof metadata?.mediaTime === "number" && metadata.mediaTime > 0
                    ? metadata.mediaTime * 1000
                    : now, "video", now);
            const frame = {
                data: img.data,
                width: this.canvas.width,
                height: this.canvas.height,
                timestampMs: ts,
            };
            if (landmarks) {
                const raw = this.landmarksToROI(landmarks, frame.width, frame.height);
                const roi = this.smoothRoi(raw, frame.width, frame.height);
                frame.roi = roi;
                // Forehead/cheek sub-ROIs come from the shared overlay geometry, so the
                // pixels sampled for the pulse are exactly the boxes drawn by
                // drawFaceOverlay (single source of truth for ROI placement).
                frame.namedRois = this.roiGeometryProfile.compute(landmarks, frame.width, frame.height);
                frame.rois = FUSION_ROI_NAMES.flatMap((name) => frame.namedRois?.[name] ? [frame.namedRois[name]] : []);
                frame.landmarks = landmarks;
            }
            if (blendshapes)
                frame.blendshapes = blendshapes;
            if (this.onFrame)
                this.onFrame(frame);
        }
        catch (error) {
            this.reportError("capture_failed", "capture", error);
        }
        if (ranFinder) {
            const cost = this.clock() - frameT0;
            this.finderCosts.push(cost);
            if (this.finderCosts.length > FINDER_COST_RUNS)
                this.finderCosts.shift();
            this.floorStats.costs.push(cost);
            if (this.floorStats.costs.length > 200)
                this.floorStats.costs.shift();
        }
    }
    /**
     * analysisRateFloor: whether this frame, for which the schedule asks for the finder, reads the held face instead
     * (the five conditions at ANALYSIS_RATE_FLOOR_FPS).
     */
    holdFace(now, fps, holdMs) {
        const found = this.lastFound;
        if (!found)
            return false;
        const age = now - found.atMs;
        if (!(age <= holdMs))
            return false;
        if (!(this.facePerMs * age <= LANDMARK_STILL_SHIFT))
            return false;
        if (!this.blinkGateOpen())
            return false;
        const cost = this.finderFrameMs();
        const frameMs = this.frameIntervalMs(now);
        if (cost == null || !(cost > frameMs))
            return false;
        return unheldRate(cost, frameMs, this.fixes.landmarkEveryOther) < fps;
    }
    /** The median time of the last FINDER_COST_RUNS frames the finder ran on, ms; null until that many were timed. */
    finderFrameMs() {
        if (this.finderCosts.length < FINDER_COST_RUNS)
            return null;
        const c = [...this.finderCosts].sort((x, y) => x - y);
        return c[c.length >> 1];
    }
    /** The video frame callback's count of frames the camera has delivered (read or not), kept for about a second. */
    notePresented(now, metadata) {
        const n = metadata?.presentedFrames;
        if (typeof n !== "number" || !Number.isFinite(n))
            return;
        const p = this.presented;
        p.push({ at: now, n });
        while (p.length > 2 && p[1].at <= now - 1000)
            p.shift();
    }
    /**
     * The camera's frame interval, ms: from the frames the video presented over about the last second, else (the timer
     * path, or the first callback) from the rate the source was started at.
     */
    frameIntervalMs(now) {
        const first = this.presented[0];
        const last = this.presented[this.presented.length - 1];
        const ms = first && last && last.n > first.n && last.at > first.at && last.at >= now - 1000
            ? (last.at - first.at) / (last.n - first.n)
            : 1000 / this.fps;
        this.lastFrameMs = ms;
        return ms;
    }
    /** analysisRateFloor: what it did this session (device.rate_floor of a saved file), or null without the option. */
    rateFloorRecord() {
        if (!this.rateFloor)
            return null;
        const c = [...this.floorStats.costs].sort((x, y) => x - y);
        return {
            fps: this.rateFloor.fps,
            keep_shift: this.rateFloor.keepShift,
            hold_ms: this.rateFloor.holdMs,
            held_frames: this.floorStats.held,
            finder_runs: this.floorStats.runs,
            kept_finds: this.floorStats.kept,
            finder_ms_median: c.length ? Math.round(c[c.length >> 1] * 10) / 10 : null,
            camera_frame_ms: this.lastFrameMs != null ? Math.round(this.lastFrameMs * 10) / 10 : null,
            unheld_fps: c.length && this.lastFrameMs != null
                ? Math.round(unheldRate(c[c.length >> 1], this.lastFrameMs, this.fixes.landmarkEveryOther) * 10) / 10
                : null,
            max_age_ms: Math.round(this.floorStats.maxAge),
        };
    }
    landmarksToROI(landmarks, width, height) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of landmarks) {
            const x = (p.x ?? 0) * width;
            const y = (p.y ?? 0) * height;
            if (x < minX)
                minX = x;
            if (y < minY)
                minY = y;
            if (x > maxX)
                maxX = x;
            if (y > maxY)
                maxY = y;
        }
        const padX = Math.max(4, Math.floor((maxX - minX) * 0.15));
        const padY = Math.max(4, Math.floor((maxY - minY) * 0.15));
        const x = Math.max(0, Math.floor(minX - padX));
        const y = Math.max(0, Math.floor(minY - padY));
        const w = Math.min(width - x, Math.ceil(maxX - minX + 2 * padX));
        const h = Math.min(height - y, Math.ceil(maxY - minY + 2 * padY));
        return { x, y, w, h };
    }
    smoothRoi(next, width, height) {
        const prev = this.smoothedFaceRoi;
        if (!prev) {
            const init = clampRoi(next, { x: 0, y: 0, w: width, h: height });
            this.smoothedFaceRoi = init;
            return init;
        }
        const prevCx = prev.x + prev.w * 0.5;
        const prevCy = prev.y + prev.h * 0.5;
        const nextCx = next.x + next.w * 0.5;
        const nextCy = next.y + next.h * 0.5;
        const dx = nextCx - prevCx;
        const dy = nextCy - prevCy;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const maxDim = Math.max(prev.w, prev.h);
        const jump = dist > maxDim * 0.35;
        const alpha = jump ? 0.65 : 0.22;
        const blended = {
            x: prev.x + (next.x - prev.x) * alpha,
            y: prev.y + (next.y - prev.y) * alpha,
            w: prev.w + (next.w - prev.w) * alpha,
            h: prev.h + (next.h - prev.h) * alpha,
        };
        const clamped = clampRoi(blended, { x: 0, y: 0, w: width, h: height });
        this.smoothedFaceRoi = clamped;
        return clamped;
    }
    reportError(code, stage, cause) {
        const message = cause instanceof Error
            ? cause.message
            : stage === "face_mesh"
                ? "FaceLandmarker failed while processing a browser video frame."
                : "Failed to capture a browser video frame.";
        const error = {
            code,
            stage,
            message,
            timestampMs: Date.now(),
            cause,
        };
        this.lastError = error;
        this.onError?.(error);
    }
}
function clampRoi(roi, bounds) {
    const x = Math.max(bounds.x, Math.min(bounds.x + bounds.w - 1, roi.x));
    const y = Math.max(bounds.y, Math.min(bounds.y + bounds.h - 1, roi.y));
    const w = Math.max(1, Math.min(bounds.x + bounds.w - x, roi.w));
    const h = Math.max(1, Math.min(bounds.y + bounds.h - y, roi.h));
    return { x, y, w, h };
}
