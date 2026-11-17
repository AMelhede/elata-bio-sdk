/**
 * Real-pulse check, the estimator. Pure: it takes the per-frame mean colour of three skin
 * regions (forehead, left cheek, right cheek), optionally with a patch of wall beside the
 * face, and returns per-region estimates and a verdict. No DOM and no SDK state, so it runs
 * the same in a browser, in unit tests and offline. See pulseCheck.ts for how the SDK uses it.
 *
 * Each region's pulse is read with POS (Wang et al., IEEE TBME 2017). A pulse is the one
 * rhythm all three regions share; noise is not shared, so the check asks the regions to agree
 * on one rate, clearly above the noise, over consecutive windows before it reports anything.
 * The thresholds below were chosen by measurement on recorded captures against a reference
 * pulse sensor; the measurement notes are kept in the source repository, not in this package.
 */
/**
 * [timestampMs, foreheadR, G, B, leftCheekR, G, B, rightCheekR, G, B], optionally followed by
 * the wall beside the face [wallR, G, B] (NaN when it was not visible in that frame), and after
 * that optionally the same wall as the camera read it [R, G, B]: the patch's own colour, before
 * the runner rescales a new patch to carry on from the last one (WallTracker in pulseCheck.ts).
 * Without that reading the wall columns are taken as read.
 */
export type RawRoiSample = [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    ...number[]
];
/** Analysis sample rate: above twice the 3 Hz band edge, below any camera. */
export declare const OWN_PULSE_FS = 20;
/** Heart-rate band, Hz: 42 to 180 bpm, the SDK's own limits. */
export declare const OWN_PULSE_BAND_HZ: readonly [number, number];
/**
 * Window, seconds. Spectral resolution is 60/window bpm: 16 s gives 3.75 bpm,
 * enough to separate cheeks that agree from cheeks that do not, and short
 * enough that a 60 s capture yields several independent verdicts.
 */
export declare const OWN_PULSE_WINDOW_S = 16;
/** Two regions agreeing within this many bpm counts as agreement (one bin + a half). */
export declare const OWN_PULSE_AGREE_BPM = 6;
export type RegionName = "forehead" | "leftCheek" | "rightCheek";
export declare const REGIONS: readonly RegionName[];
export interface RegionEstimate {
    region: RegionName;
    bpm: number;
    /** de Haan SNR, dB: power within 0.1 Hz of the peak and its harmonic over the rest of the band. */
    snrDb: number;
    /** Mean R, G, B over the window, for the saturation check. */
    meanRgb: [number, number, number];
}
export interface OwnPulseEstimate {
    windowS: number;
    frames: number;
    fps: number;
    regions: RegionEstimate[];
    /** Regions whose own peak sits within OWN_PULSE_AGREE_BPM of the combined line. */
    agreeing: RegionName[];
    /** The line in the three regions' combined spectrum, or null when there is no line. */
    bpm: number | null;
    /** That line's SNR in the combined spectrum, dB, or null. */
    snrDb: number | null;
    /**
     * The same line's rate estimated between bins (fineBpm), for the rate the
     * app REPORTS. Everything that decides (agreement, streaks, holds) stays on
     * `bpm`, the bin. Optional so a hand-built estimate need not carry it.
     */
    bpmFine?: number | null;
    /**
     * How far the line stands above its runner-up, dB: the strongest local maximum of the same whitened spectrum in the
     * band at least CLEAR_RUNNER_UP_BPM away on either side (Infinity with none, null with no line). Rule clearWindows.
     */
    lineMarginDb?: number | null;
    /** Rule tracker: the window's in-band spectrum as measured (not whitened), [bpm, power] per bin (only when asked for). */
    measuredBand?: Array<[number, number]>;
    /** How the pulse was read from the colours this window (see OWN_PULSE_COLOUR_DAMAGE). */
    method?: "pos" | "greenMinusWall";
    /** The colour-damage measure this window (see OWN_PULSE_COLOUR_DAMAGE), or null. */
    colourDamage?: number | null;
    /** Whether the wall beside the face was seen through the whole window. */
    wallSeen?: boolean;
    /**
     * The wall's mean level over the window as the camera saw it: R + G + B of the patch or patches
     * read, each on the scale handed over, before any rescaling between patches (a diagnostic; rule
     * darkWall judges wallToFace). Null when
     * the wall was not seen through the whole window.
     */
    wallLevel?: number | null;
    /**
     * The wall against the face, as rule darkWall judges it: per sample, the wall's R + G + B as the
     * camera saw it over the three regions' mean R + G + B, at the window's
     * OWN_PULSE_SWAP_WALL_QUANTILE (its darkest tenth). Independent of the colour scale and of the
     * camera's exposure. Null when the wall was not seen through the whole window.
     */
    wallToFace?: number | null;
    /**
     * The line a rule set aside (fpsCeiling or slowDouble), as it stood before: still a reading, at the lowest level with a
     * flag (pulseReading.ts). Left out when no rule set a line aside.
     */
    vetoed?: OwnPulseVetoed | null;
    /** With capByRate under 6 fps: the highest rate the window's samples resolve (bpm); the band was cut there. */
    capBpm?: number;
}
/**
 * The argmax link of the reading (SPEC-R7 link 2; owner 2026-11-17 20:25: whenever a face is in view and frames exist there is a
 * spectrum, and its best estimate is shown): the fewest frames a detrended spectrum has power from (3; 2 detrend to zero), and
 * no shortest span.
 */
export declare const READING_ARGMAX_MIN_FRAMES = 3;
export declare const READING_ARGMAX_MIN_SPAN_S = 0;
/**
 * The reading's capped line (SPEC-READING-2 section 3): at f samples a second (1 / the median interval) a run of `span` seconds
 * resolves rates up to f / 2 - 1 / (2 span) Hz (Nyquist, less half a line spacing); a faster heart folds to 60 f minus its rate.
 * Under this cap the window line refuses (about 1.7 fps over 16 s); the reading falls to the argmax and the priors (SPEC-R7).
 */
export declare const READING_MIN_CAP_BPM = 48;
/** The highest rate (Hz) evenly enough spaced sample times resolve, or null: any interval over 1 s, or a cap under READING_MIN_CAP_BPM. */
export declare function readingCapHz(t: readonly number[]): number | null;
/** A line set aside by rule fpsCeiling or slowDouble: its rate and SNR before the rule. */
export type OwnPulseVetoed = {
    bpm: number;
    snrDb: number;
    by: "fpsCeiling" | "slowDouble";
};
export declare function resample(t: number[], v: number[], from: number, to: number): number[];
/**
 * Remove drift slower than the band: subtract a 2 s TRIANGULAR moving mean
 * (a 2 s moving mean applied twice).
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
/**
 * The high-pass before the pulse is read: a double moving mean this many
 * seconds wide.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_DETREND_S = 1.5;
export declare function detrend(x: number[], seconds?: number): number[];
/**
 * Switch toolboxFilter (PATCH, named debt, expires 2026-12-10; evidence repo TRIED 2026-11-17 toolbox-unsupervised
 * and lane/toolbox/engine): rPPG-Toolbox's POS post-filter (ubicomplab, unsupervised_methods POS_WANG: utils.detrend lambda
 * 100, then a first-order Butterworth band 0.75 to 3 Hz run forward and back, scipy filtfilt) on the pulse before the
 * spectrum. "replace": it stands in for our 1.5 s detrend (Musk step 2, ours deleted if theirs wins); "add": it runs
 * after ours; "off" (default): our detrend only, as before. The physical mechanism is the band edge the filter puts on
 * every camera alike (no constant names a device): drift under 0.75 Hz is pushed down, which the numpy screen showed
 * helps noisy cameras and costs slow rates (66 to 48 within 5) and no-pulse made-up numbers (17 to 37 per 100 s).
 * Deleted, or on by kind, once the engine replay (decide.mjs per kind, worth.mjs) has been decided as a trade.
 */
export type ToolboxFilter = "off" | "replace" | "add";
export declare const TOOLBOX_DETREND_LAMBDA = 100;
export declare const TOOLBOX_BAND_HZ: readonly [number, number];
/**
 * The smoothness-prior detrend (Tarvainen 2002, as rPPG-Toolbox utils.detrend): x minus (I + lambda^2 D'D)^-1 x, D the
 * second difference. The matrix is symmetric pentadiagonal, solved by a banded LDL' in O(N) (the toolbox inverts it).
 */
export declare function smoothnessPriorDetrend(x: readonly number[], lambda?: number): number[];
/** scipy.signal.butter(1, [lo, hi] / nyquist, 'bandpass') at `fs`: b and a of its one biquad (a[0] = 1). */
export declare function butterBandpass1(fs: number, band?: readonly [number, number]): {
    b: number[];
    a: number[];
};
/** scipy.signal.filtfilt(b, a, x) for one biquad: odd padding of 9 samples, lfilter_zi's initial state both ways. */
export declare function filtfilt2(b: number[], a: number[], x: readonly number[]): number[];
/** The toolbox's POS post-filter on a pulse at OWN_PULSE_FS: the smoothness-prior detrend, then the 0.75 to 3 Hz band both ways. */
export declare function toolboxPostFilter(x: readonly number[], fs?: number): number[];
/** The pulse before the spectrum under switch toolboxFilter: ours (off), theirs instead of ours (replace), theirs after ours (add). */
export declare function pulseDetrend(x: number[], mode?: ToolboxFilter): number[];
/**
 * Hann-windowed power spectrum over the band and a little either side. The values of the textbook
 * transform (a cosine and a sine per bin per sample), read from tables made once per window length:
 * those sines and cosines were half the check's time, measured on recorded input.
 */
export declare function spectrum(x: number[]): Array<[number, number]>;
/**
 * Weight of a line's second harmonic when choosing the line (harmonic
 * summation, as in pitch detection). A heartbeat is not a sine: its sharp
 * upstroke puts a line at twice the rate, which the band-floor noise that
 * fooled the estimator in poor light does not have.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_HARMONIC_WEIGHT = 0.5;
/**
 * The strongest in-band LINE of a spectrum and its de Haan SNR. NaN when the
 * maximum is not a local peak. With `harmonicWeight`, the line is chosen on
 * its power plus that share of its second harmonic's; the SNR is unchanged.
 */
export declare function peakOfSpectrum(P: Array<[number, number]>, harmonicWeight?: number, 
/** The spectrum as measured, when `P` is a reshaped copy of it (whitenedSpectrum). */
measured?: Array<[number, number]>): {
    bpm: number;
    snrDb: number;
};
/**
 * The rate of the line at `bpm` estimated between bins: a Gaussian (log-parabolic) fit through
 * the line's bin and its two neighbours, the standard fit for a Hann-windowed line. A 16 s
 * window has 3.75 bpm bins, so the bin centre alone can be up to 1.9 bpm from the line. Used for
 * the reported rate only; every decision stays on the bins.
 */
export declare function fineBpm(P: Array<[number, number]>, bpm: number): number;
export declare function peakAndSnr(x: number[]): {
    bpm: number;
    snrDb: number;
};
/**
 * The three regions' spectra, each normalised to unit in-band power, summed.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
/**
 * Rule coherentFusion: the line read from the three regions' detrended pulses, each scaled to unit spread, added in
 * time, then one spectrum. A pulse is in step across the face (DistancePPG, Kumar 2015: under 10 ms of delay), so it
 * adds in amplitude while noise that the regions do not share adds only in power; the spectra's sum (combinedSpectrum)
 * gains nothing from that. The cost: a light that steps every region alike adds coherently too.
 */
export declare function coherentSpectrum(pulses: readonly number[][], localSpread?: boolean): Array<[number, number]>;
/** Rule localSpread: the least a sample's local spread counts as, as a share of the window's median local spread. */
export declare const LOCAL_SPREAD_FLOOR = 0.05;
/**
 * Rule localSpread: the line divided, sample by sample, by its own spread over the seconds around it (the root of a
 * double moving mean of its square, as wide as the detrend's: OWN_PULSE_DETREND_S).
 *
 * Why: a spectrum weighs every sample of the window alike, which is right only while the noise is the same size all
 * through it. It is not when the head moves or the camera re-adjusts: for some seconds the line is several times
 * larger, and those seconds then set the spectrum's floor for the whole window. A sample whose noise is k times larger
 * should count k times less; dividing by the local spread does that with nothing fitted and no reference, on any
 * camera, and leaves a window of even noise as it was. The spread is taken over a span longer than a beat of the
 * slowest rate read, so it follows bursts and not the pulse's own cycle. Measured (evsave TRIED 2026-11-11 ML4): on
 * windows with a movement burst inside, received Windows laptops 38 to 43 of 100 windows right and clear, wrong 8.1 to
 * 5.9; noise lines (the patches' own noise with the bursts kept) clear the bar as often as before.
 */
export declare function overLocalSpread(x: number[], seconds?: number): number[];
/**
 * Rule coherentFusion: dB taken off the coherent line's SNR so that on pure noise it clears the check's bars as often
 * as the spectra's sum does (white-noise simulation, the null's own calibration; it is not tuned on people).
 */
export declare const COHERENT_SNR_OFFSET_DB = 1.8;
/**
 * Rule allPatches: one frame's 115 face patches (facePatches.ts) as colour means, [timestamp ms, R G B per patch in
 * layout order], NaN for a patch with no skin pixels that frame.
 */
export type PatchSample = [number, Float32Array];
/**
 * Rule allPatches: a patch is read in a window only when it has skin on at least this share of the window's frames
 * (the all-data harness's loader, evsave tools/alldata: an interpolated guess over more is not a measurement).
 */
export declare const ALL_PATCHES_MIN_VALID = 0.9;
/** Rule allPatches: the fewest such patches for the patch line; with fewer, the three regions' line is read. */
export declare const ALL_PATCHES_MIN_COUNT = 8;
/**
 * Rule fpsCeiling: the highest rate a window trusts, as a share of its own frame rate. Sampling resolves rates below half
 * the frame rate (Nyquist), and a camera's uneven frame times and the resampling to OWN_PULSE_FS fold energy back below
 * that. 0.33, not 0.4: at about 6 fps a 70 bpm pulse's 2nd harmonic (140) and its 3rd, folded (6 x 60 - 210 = 150), stack
 * just under a 0.4 cap (144), and both the streak rules and the tracker showed about 140 against a finger's 70 (full gate, 7.5 fps
 * cells, 2026-11-07). At 0.33 nothing changes at 9.1 fps and up (the cap passes 180 bpm); at 6 fps lines above 119 are withheld.
 * Kept 7.5 fps files, tracker on: right 197 to 389, wrong 244 to 12. Physics, the same on every camera.
 */
export declare const FPS_CEILING_SHARE = 0.33;
/**
 * Rule allPatches: each valid patch's POS pulse, detrended as the regions' are, for the coherent line (coherentSpectrum).
 * The pulse is in step across the face while each patch's camera noise is its own, so 115 small patches added at
 * equal spread average more noise away than three large regions; measured on the all-data harness (evsave
 * tools/alldata, combining.py "all patches"): public lab set held-out people within 10 bpm 90.5 to 92.7 (Full HD), 64.0 to
 * 67.8 (USB), 50.2 to 50.6 (Iriun); received references one laptop 67 to 80, one phone 77 to 92, the rest
 * within one reference; no-pulse copies' line SNR median -5.4 to -5.3 dB (no added risk on average).
 * Null when the window holds too few patch frames or too few valid patches.
 */
export declare function patchPulses(patches: readonly PatchSample[], from: number, to: number, startMs: number, endMs: number, frames: number, 
/** Switch toolboxFilter (pulseDetrend). */
postFilter?: ToolboxFilter): number[][] | null;
export declare function combinedSpectrum(spectra: Array<Array<[number, number]>>): Array<[number, number]>;
/**
 * The combined spectrum judged against its LOCAL noise floor.
 *
 * It chooses the line and fits its rate; the line's SNR is still judged on
 * the spectrum as measured, so every bar keeps the meaning it was set with.
 * Judging the SNR on the whitened spectrum instead moved the bars under the
 * lines and lost real pulses.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_WHITEN_HALF_HZ = 0.65;
export declare const OWN_PULSE_WHITEN_POWER = 0.4;
export declare function whitenedSpectrum(P: Array<[number, number]>): Array<[number, number]>;
/** POS (Wang 2017): temporally normalised RGB, S1 = G - B, S2 = G + B - 2R, h = S1 + alpha S2, 1.6 s sliding windows, overlap-added. */
export declare function pos(R: number[], G: number[], B: number[]): number[];
/**
 * When the camera's colour channels are too damaged for POS, read the pulse from green minus
 * what the wall beside the face shares with it.
 *
 * POS compares the three colour channels, which cancels changes of light and movement, but
 * only while each channel is clean: a near-dead channel (a dark camera's blue reading 4 to 20
 * of 255) has rounding noise that POS's per-channel normalisation multiplies, and video
 * compression (a phone streaming as a webcam) discards colour detail first. Green alone
 * survives both but follows the room light; the wall carries the room light and never the
 * pulse, so subtracting the share of green that the wall explains leaves the pulse.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_COLOUR_DAMAGE = 50;
/**
 * The colour-damage level at which the live check switches from POS to green minus the wall.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_COLOUR_SWITCH = 20;
/**
 * Green minus the wall replaces POS only over a wall that shows the light falling on the face: the
 * wall's level as the camera saw it (wallLevelSeen) over the face's (the three regions' mean
 * R + G + B), per sample, at least this through the darkest OWN_PULSE_SWAP_WALL_QUANTILE of the
 * window. A light that falls on the face and not on the wall (a screen) makes the face far brighter
 * than the wall. The ratio does not depend on the scale the colours are handed over on (0..1 or
 * 0..255) or on the camera's exposure, and its low quantile asks for a lit wall through nearly the
 * whole window, so a lit patch seen earlier in it cannot lift a dark one over the bar. A generated
 * video with no person (a chromatic pulse at 70 a minute under a screen light at 90 on the face, the
 * wall at 0.036 of the face) showed 88 to 91 with the swap and reads 67 to 73 by colour (POS).
 *
 * Value chosen by measurement on recorded captures against a reference pulse: real windows where the
 * swap fires leave no clean gap below it, so the bar is set where the outcome on real people does not
 * change and the known failure is excluded with the widest margin. Rule darkWall.
 */
export declare const OWN_PULSE_SWAP_MIN_WALL_TO_FACE = 0.1;
/** The window's quantile rule darkWall judges the wall against the face on (its darkest tenth). */
export declare const OWN_PULSE_SWAP_WALL_QUANTILE = 0.1;
/** Green minus the share of it the wall's brightness explains (least squares), sign as POS. */
export declare function greenMinusWall(G: number[], wall: number[]): number[];
/**
 * Rule clearWindows: the building number counts only windows whose line stands at least this far above its runner-up.
 * On recorded lab webcam sessions (three cameras, finger reference) the building number read low at raised heart rates
 * (above 90 bpm, 29% of its evaluations more than 10 bpm low against 3.4% of proven ones, at 55 to 70 bpm where no-pulse
 * noise lands); 1 and 3 dB tried on one half of the people, 3 dB held out once on the other with the display's recent
 * stage at 20 s: more seconds with a number, lower error, fewer numbers on no-pulse copies.
 */
export declare const CLEAR_MARGIN_DB = 3;
/** Rule clearWindows: how far from the line a runner-up must sit to count as another rate (twice the agreement width, 15 bpm). */
export declare const CLEAR_RUNNER_UP_BPM = 15;
/** The line's margin over its runner-up in a spectrum, dB (lineMarginDb). */
export declare function lineMargin(P: readonly [number, number][], bpm: number): number;
/**
 * Rule driftLine (on unless false): a combined line under OWN_PULSE_DRIFT_LINE_BPM that fewer than all three regions
 * carry cannot count under any rule (counts: below the low band only with all three; rest band from 52 only), so it
 * must not hide the pulse: the window reads the strongest line at or above OWN_PULSE_LOW_BAND_BPM instead, when that
 * is a local maximum of the whitened spectrum, its SNR judged on the spectrum as measured as for every line. On still
 * laptop recordings a 45 to 49 line kept breaking streaks on a true 64 to 71, and 45 on a true 90 to 96. Every received
 * recording of the test page, its rules: seconds with a number per 100 laptop 51.0 to 51.5, phone 46.2 to 46.5, Mac 39.7
 * to 40.3; shown numbers within 5 bpm or 10% of the reference laptop 97 to 96 of 100, phone 90 to 90. Public lab set, finger reference: tuning half shown 39.9% to 40.6%, MAE 3.22 to 3.07, over 10 off
 * 4.8% to 4.8%, no-pulse 1.66 to 1.78 per 100; held-out half (scored once) shown 52.7% to 53.7%, MAE 2.32 to 2.33,
 * over 10 off 2.0% to 2.1%, no-pulse 2.17 to 2.28. Skipping every low-band line that lacks three regions (up to 58)
 * hurt strong-signal recordings (it threw away rest-band rates); gating on the line's own SNR removed the gain.
 */
export declare const OWN_PULSE_DRIFT_LINE_BPM = 52;
/**
 * Rule slowDouble: a heart under the band (30 to 47 bpm) shows in the band as twice its rate, because a pulse's second
 * harmonic carries 10 to 40% of the fundamental's power (Allen 2007, Physiol Meas 28:R1) while the fundamental sits
 * below the band's floor. Face-wide drift has a line at its own rate but none at twice it. So a line within
 * OWN_PULSE_AGREE_BPM of twice a slow line is withheld when (1) the slow line is the whitened spectrum's strongest local
 * maximum in SLOW_DOUBLE_HZ, (2) the measured spectrum has a local maximum within one bin of twice it standing
 * SLOW_DOUBLE_HARMONIC_FLOOR times its local floor (the median within 0.4 Hz, the bins beside the line left out), and
 * (3) the slow line's measured power is at least SLOW_DOUBLE_FUNDAMENTAL_OVER_HARMONIC times the harmonic's, so the slow
 * line is the fundamental and not the harmonic of something slower. It only withholds: no slow rate is ever shown.
 */
export declare const SLOW_DOUBLE_HZ: readonly [number, number];
export declare const SLOW_DOUBLE_HARMONIC_FLOOR = 3;
export declare const SLOW_DOUBLE_FUNDAMENTAL_OVER_HARMONIC = 4;
export declare function lineIsSlowDouble(comb: Array<[number, number]>, measured: Array<[number, number]>, lineBpm: number): boolean;
/**
 * Estimate over the most recent `windowS` seconds of raw samples. Returns null
 * when the window is not yet full or the frame rate is too low to resolve the
 * band (below 2x the band edge, i.e. 6 fps).
 */
export declare function estimateOwnPulse(samples: readonly RawRoiSample[], windowS?: number, 
/** The instant to judge at; defaults to the last sample. A window whose newest sample is older than 1 s is stale and yields null. */
atMs?: number, 
/** Colour damage at which green minus the wall replaces POS (OWN_PULSE_COLOUR_SWITCH). */
colourSwitch?: number, 
/** The least wall against the face at which it does (OWN_PULSE_SWAP_MIN_WALL_TO_FACE); 0 swaps over any wall seen. */
swapMinWallToFace?: number, 
/** Rule coherentFusion: read the line from the regions' pulses added in time (coherentSpectrum), not their spectra. */
coherent?: boolean, 
/** Rule driftLine (OWN_PULSE_DRIFT_LINE_BPM): a drift line no rule can count does not hide the strongest line above the low band. */
driftLine?: boolean, 
/** Rule slowDouble (lineIsSlowDouble): a line at twice a slow line the spectrum itself supports is withheld. */
slowDouble?: boolean, 
/** Rule tracker: hand back the in-band spectrum as measured (`measuredBand`) for the tracker. */
wantBand?: boolean, 
/** Rule allPatches: the frames' face patches (PatchSample); with coherent on and POS in use, the line is read from them. */
patches?: readonly PatchSample[] | null, 
/** Rule fpsCeiling: a line above what the window's own frame rate resolves (FPS_CEILING_SHARE) is not a line. */
fpsCeiling?: boolean, 
/** Rule localSpread: the coherent line over its own local spread before the spectrum (overLocalSpread). */
localSpread?: boolean, 
/**
 * The reading's capped line (SPEC-READING-2 section 3): only where the window refuses today (under 2 x the band's top, 6 fps),
 * read the band from 0.7 Hz up to what the samples resolve (readingCapHz), the result carrying `capBpm`. Null with any
 * interval over 1 s or a cap under READING_MIN_CAP_BPM. Only the reading's window passes it, never the proven path.
 */
capByRate?: boolean, 
/** Switch toolboxFilter (pulseDetrend): rPPG-Toolbox's POS post-filter instead of our detrend, after it, or off. */
postFilter?: ToolboxFilter): OwnPulseEstimate | null;
/**
 * Walk a whole recording in `stepS` steps and return the estimate at each
 * step: what the app would have concluded, second by second, offline.
 */
export declare function ownPulseSeries(samples: readonly RawRoiSample[], windowS?: number, stepS?: number): Array<{
    tS: number;
    est: OwnPulseEstimate | null;
}>;
/**
 * The verdict over time: one agreeing window is not a pulse; the same rate
 * held across consecutive windows is.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_STREAK = 8;
export declare const OWN_PULSE_MIN_SNR_DB = -3;
/**
 * A strong line is proven sooner than a weak one.
 *
 * The streak above is a fixed wait: eight windows whatever their strength, so
 * a clear pulse in good light waited as long as a marginal one. A sequential
 * stop (Wald's sequential probability ratio test) spends evidence instead of
 * time: at least OWN_PULSE_STRONG_STREAK agreeing windows whose SNR above the
 * bar (OWN_PULSE_MIN_SNR_DB) sums to OWN_PULSE_STRONG_EXCESS_DB, which for
 * four windows is a mean of 0 dB, 3 dB above the ordinary bar.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_STRONG_STREAK = 4;
export declare const OWN_PULSE_STRONG_EXCESS_DB = 12;
/**
 * Below this rate a line counts only when all three regions see it.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_LOW_BAND_BPM = 58;
/**
 * Below this delivered frame rate the camera has slowed itself to lengthen its exposure: it is
 * telling us the light is low. Cameras typically run near 16.6 fps when exposure-limited and
 * 20 to 30 when not; 18 sits in the gap.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_SLOW_CAMERA_FPS = 18;
/**
 * The bottom of that exposure-limited band: a lower rate is frames being dropped, not light.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_SLOW_CAMERA_MIN_FPS = 15;
/**
 * The SNR a window from a camera slowed for light needs to count.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_SLOW_CAMERA_MIN_SNR_DB = -2;
/**
 * In the dark, a longer agreement stands in for a stronger window.
 *
 * A camera slowed for light (OWN_PULSE_SLOW_CAMERA_*) whose windows each fall
 * under the slowed bar can still confirm on OWN_PULSE_DARK_STREAK windows in a
 * row agreeing on one rate, at a mean SNR of OWN_PULSE_DARK_MIN_SNR_DB, none
 * under OWN_PULSE_DARK_FLOOR_DB. Evidence that is weak per window but steady
 * over time: a chance line does not hold for sixteen seconds.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_DARK_STREAK = 16;
export declare const OWN_PULSE_DARK_MIN_SNR_DB = -4.5;
/**
 * Rule quickerProof (on unless false), its two halves. The dark entry proves from OWN_PULSE_QUICK_DARK_STREAK windows at
 * a mean of OWN_PULSE_QUICK_DARK_MIN_SNR_DB (-5 dB is BUILDING_MIN_SNR_DB and FOLLOW_MIN_SNR_DB, the bar every other
 * weak-window rule already uses); and a streak longer than OWN_PULSE_STREAK also proves when its newest OWN_PULSE_STREAK
 * windows reach OWN_PULSE_MIN_SNR_DB, so older weak windows of the same rate cannot hold back a proof the newest make.
 * Every received recording of the test page, its rules: laptop 51.0 to 52.3 seconds with a number per 100, shown
 * numbers within 5 bpm or 10% of the reference 96 of 100 held; a silent 128 s still run 0 to 19 s with a number. Public
 * lab set, finger reference: tuning half MAE 3.22 to 3.07, the tuning half thinned to 16.5 fps (a camera slowed for
 * light) shown 28.3% to 31.3%; held-out half (scored once) shown 53.7% to 54.3%, MAE 2.33 to 2.33, over 10 off 2.1% to
 * 2.1%, no-pulse 2.28 to 2.39 per 100. Off: 16 windows at -4.5, and the whole streak's mean.
 */
export declare const OWN_PULSE_QUICK_DARK_STREAK = 12;
export declare const OWN_PULSE_QUICK_DARK_MIN_SNR_DB = -5;
/** No single dark window below this counts (the sweep's floor). */
export declare const OWN_PULSE_DARK_FLOOR_DB = -7;
/**
 * The regions themselves must see a dark line: every window at least one region on it alone,
 * and on average OWN_PULSE_DARK_MEAN_AGREEING over the streak. SNR alone cannot separate a
 * weak real pulse from a combined-spectrum line the regions do not carry; agreement does.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_DARK_MIN_AGREEING = 1;
export declare const OWN_PULSE_DARK_MEAN_AGREEING = 1.5;
/**
 * The bar a dark pulse is HELD at, once the dark entry has confirmed it.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_DARK_HOLD_SNR_DB = -5.5;
/**
 * Regions that must carry a window's line for it to count, outside the dark
 * (the dark path keeps its own rule, OWN_PULSE_DARK_MIN_AGREEING), with rule oneRegion off.
 */
export declare const OWN_PULSE_MIN_AGREEING = 2;
/**
 * Rule oneRegion (on unless false): one region carrying the line is enough. A pulse that the other two regions
 * miss (a shadow, hair, a moving cheek) counts, at the same SNR bar and streak. The pulse is under the whole face, so
 * the measure of a wrong number is the share far from a reference, not agreement between regions. Public lab set,
 * finger reference: tuning half shown 34.7% to 40.1%, MAE 2.95 to 3.24, over 10 off 4.4% to 5.1%; held-out half
 * (scored once) 44.9% to 52.7%, MAE 2.15 to 2.32, over 10 off 1.5% to 2.0%, numbers on shuffled no-pulse copies 1.12
 * to 2.19 per 100. Requiring a strong line from the lone region (-2, 0, +2 dB) removed the whole gain: the added
 * readings are the weak one-region windows.
 */
export declare const OWN_PULSE_ONE_REGION_MIN_AGREEING = 1;
/**
 * Rule restBand only: a line from lowBand to OWN_PULSE_LOW_BAND_BPM that two of the three regions carry also needs
 * this much SNR. Without it the rule let no-pulse video show invented seconds in that band (sitting at 52 to 58,
 * the band floor's drift); with it, a pre-registered test on people and no-pulse video it had not been tuned on
 * added no invented and no wrong second. The value was chosen on earlier recordings, where -3 (the usual bar) let
 * invented seconds through and -2 did not; that test is what checked it.
 */
export declare const OWN_PULSE_REST_BAND_MIN_SNR_DB = -2;
/**
 * The bottom of the band (OWN_PULSE_BAND_HZ, 42 bpm) is where slow drift that every region shares (room
 * light, exposure, a slowly moving head) piles up, and all three regions can agree on it. Below
 * OWN_PULSE_EDGE_BPM a window counts only at OWN_PULSE_EDGE_MIN_SNR_DB or more.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_EDGE_BPM = 52;
export declare const OWN_PULSE_EDGE_MIN_SNR_DB = 0;
/**
 * Once measured, the verdict HOLDS while at least this many of the last
 * OWN_PULSE_STREAK windows still agree with the held rate.
 *
 * Value chosen by measurement on recorded captures against a reference pulse.
 */
export declare const OWN_PULSE_HOLD_MIN = 6;
export type OwnPulseVerdict = "measured" | "not-measured" | "unknown";
/**
 * How a "measured" verdict was reached: "proof" (the streak, or the strong windows), "dark" (the dark
 * entry), or "hold" (a rate measured before, still carried by most of the newest windows). The first two
 * are fresh proofs; the hold is not.
 */
export type OwnPulseVerdictPath = "proof" | "dark" | "hold" | "relock";
export declare function ownPulseVerdict(history: readonly (OwnPulseEstimate | null)[], 
/** The rate the previous verdict was measured at, if it was; enables the hold. */
held?: number | null, 
/** Where the low band starts (OWN_PULSE_LOW_BAND_BPM; OWN_PULSE_EDGE_BPM with rule restBand). */
lowBand?: number, 
/** Regions a window's line needs (OWN_PULSE_MIN_AGREEING; OWN_PULSE_ONE_REGION_MIN_AGREEING with rule oneRegion). */
minAgreeing?: number, 
/** Rule quickerProof (OWN_PULSE_QUICK_DARK_*): the shorter dark entry, and a long streak judged on its newest windows too. */
quickerProof?: boolean): {
    verdict: OwnPulseVerdict;
    bpm: number | null;
    snrDb: number | null;
    streak: number;
    /** How a "measured" verdict was reached (OwnPulseVerdictPath); null otherwise. */
    path: OwnPulseVerdictPath | null;
    /** The current streak's mean fine rate and mean SNR, on every verdict (rule moreReadings). */
    streakBpm?: number | null;
    streakSnrDb?: number | null;
    /** The same streak over only its newest windows at CLEAR_MARGIN_DB or more (rule clearWindows), with their mean rate and SNR. */
    clearStreak?: number;
    clearBpm?: number | null;
    clearSnrDb?: number | null;
};
/**
 * The window's strongest in-band peak with no gate (the reading rule: a face in view always gets a forced number): the
 * green mean of the three regions over the last `windowS` seconds, detrended and scaled by its mean, its power read on the
 * frames' own times (no resampling, so any frame rate and uneven frames work) from 0.7 Hz up to 3 Hz or 0.95 of what the
 * frames resolve, whichever is lower, the frame rate taken from the MEDIAN frame interval (SPEC-R7 C3: frames in runs with
 * holes resolve what their spacing resolves; the mean rate understated it). Null under READING_ARGMAX_MIN_FRAMES frames or a
 * span under `minSpanS` (READING_ARGMAX_MIN_SPAN_S by default). `prior` (the person's own rate and spread, where the kind has the
 * personal prior on): each bin's power is weighted by a Gaussian of that rate, so the estimate leans to the person's own rate
 * among the peaks the frames allow. Always level low.
 */
export declare function strongestPeakBpm(samples: readonly RawRoiSample[], atMs: number, windowS?: number, minSpanS?: number, prior?: {
    bpm: number;
    sd: number;
} | null): number | null;
//# sourceMappingURL=pulseCheckCore.d.ts.map