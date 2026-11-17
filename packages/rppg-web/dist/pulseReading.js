/**
 * A reading on every camera, marked low, medium or high.
 *
 * Everyone gets a number once the spectrum has a peak, whatever the camera or the room; only a face out of view withholds
 * it. How far it can be trusted is told apart, never hidden: a proven number (the pulse check's, unchanged) is the top
 * tier, a full window whose regions agree below it, then a weaker full window, then an early or flagged window, then the
 * engine's own rate. Every rule that withholds today lowers the tier here instead (a flag); a rule that is off neither
 * withholds nor marks. The tier becomes a level through cuts calibrated per device kind on received references
 * (calibrateLevels), so "high" means at least 90 of 100 such readings were within 5 bpm on that kind.
 *
 * `bpm` keeps its meaning: Metrics.bpm and shownPulseBpm are unchanged; the reading is a separate field.
 */
import { OWN_PULSE_MIN_SNR_DB, OWN_PULSE_WINDOW_S } from "./pulseCheckCore.js";
import { FOLLOW_MIN_SNR_DB, shownPulseBpm } from "./pulseCheck.js";
import { READING_HELD_LOW_MS, UNCALIBRATED_LEVEL_CUTS, levelOf } from "./pulseDisplay.js";
export { READING_HELD_LOW_MS, UNCALIBRATED_LEVEL_CUTS, levelOf };
/** The first reading once the growing window spans this long (the spectrum has a peak after about 8 s). */
export const READING_FIRST_S = 8;
/** With no window line (under 6 fps the window refuses), the engine's own rate after this long with a face in view. */
export const READING_FALLBACK_S = 15;
const FLAG_FIELDS = [
    "wallMatch",
    "roomMatch",
    "screenLight",
    "headMatch",
    "heldFrames",
    "startGated",
    "waitingForBlink",
    "windowHeadTimed",
    "steadyLightBlocked",
];
/** The active flags of a state, in a fixed order. */
export function readingFlags(state) {
    const s = state;
    const f = FLAG_FIELDS.filter((k) => s[k] === true);
    if (state.vetoed != null)
        f.push("vetoed");
    return f;
}
/**
 * The reading of a check's state. `headMoving`: the head moved in the last window (headMotion.headMoving). `engineBpm`
 * and `faceInViewS`: the engine's own rate and how long a face has been in view, for tier 0 (the session hands them in;
 * the check alone leaves them out). Null: no line and no engine rate to show.
 */
export function readingOf(state, opts = {}) {
    const flags = readingFlags(state);
    const proven = shownPulseBpm(state);
    if (proven != null)
        return { bpm: proven, tier: flags.length || opts.headMoving ? 4 : 5, source: "check", flags };
    const line = state.windowLine ?? null;
    if (line != null && Number.isFinite(line.bpm)) {
        const full = (state.windowS ?? 0) >= OWN_PULSE_WINDOW_S;
        const tier = full && !flags.length && (state.windowAgreeing ?? 0) >= 2 && line.snrDb >= OWN_PULSE_MIN_SNR_DB
            ? 3
            : full && !flags.length && line.snrDb >= FOLLOW_MIN_SNR_DB
                ? 2
                : 1;
        return { bpm: line.bpmFine ?? line.bpm, tier, source: "window", flags };
    }
    if (state.vetoed != null && Number.isFinite(state.vetoed.bpm))
        return { bpm: state.vetoed.bpm, tier: 1, source: "window", flags };
    const e = opts.engineBpm;
    if (e != null && Number.isFinite(e) && e > 0 && (opts.faceInViewS ?? 0) >= READING_FALLBACK_S)
        return { bpm: e, tier: 0, source: "engine", flags };
    return null;
}
/** The share of references within 5 bpm a level needs on a kind. */
export const LEVEL_HIGH_WITHIN = 0.9;
/** Medium: a default pending the product's own word (one named constant). */
export const LEVEL_MEDIUM_WITHIN = 0.7;
/** References a cut needs at or above it before it is set from a kind's own rows. */
export const LEVEL_MIN_ROWS = 20;
/** A kind with fewer references than this gets no high and is printed as untested. */
export const LEVEL_MIN_REFS = 5;
/** Within this many bpm of the reference counts as right. */
export const LEVEL_WITHIN_BPM = 5;
/** A kind's own rows drop a pooled high when P(X <= within | n, 0.9) is under this. */
export const LEVEL_DROP_P = 0.05;
/** P(X <= k) for X ~ Binomial(n, p). */
export function binomCdf(k, n, p) {
    let c = 1;
    let t = 0;
    for (let i = 0; i <= n; i++) {
        if (i > 0)
            c = (c * (n - i + 1)) / i;
        if (i <= k)
            t += c * p ** i * (1 - p) ** (n - i);
    }
    return t;
}
const within = (r) => Math.abs(r.errBpm) <= LEVEL_WITHIN_BPM;
/** The cuts one set of rows gives on its own: high and medium by the rules of calibrateLevels, null where none holds. */
function ownCuts(rows) {
    const tiers = [...new Set(rows.map((r) => r.tier).filter((t) => t >= 0))].sort((a, b) => a - b);
    const at = (t) => {
        const xs = rows.filter((r) => r.tier >= t);
        return { n: xs.length, share: xs.length ? xs.filter(within).length / xs.length : 0 };
    };
    let high = null;
    for (const t of tiers) {
        const a = at(t);
        if (a.n < LEVEL_MIN_ROWS || a.share < LEVEL_HIGH_WITHIN)
            continue;
        if (tiers.filter((u) => u > t).every((u) => at(u).n < LEVEL_MIN_ROWS || at(u).share >= LEVEL_HIGH_WITHIN)) {
            high = t;
            break;
        }
    }
    let medium = null;
    for (const t of tiers) {
        if (high != null && t >= high)
            break;
        const a = at(t);
        if (a.n >= LEVEL_MIN_ROWS && a.share >= LEVEL_MEDIUM_WITHIN) {
            medium = t;
            break;
        }
    }
    return { high, medium };
}
/**
 * The level cuts per device kind from received references (pure). high: the lowest tier t whose rows at t or above number
 * LEVEL_MIN_ROWS or more and are LEVEL_HIGH_WITHIN within 5 bpm, every higher tier with that many rows holding too.
 * medium: the lowest t below high with LEVEL_MIN_ROWS rows at or above it and LEVEL_MEDIUM_WITHIN within. A cut with too
 * few of the kind's own rows takes the pooled cut (all kinds), and a pooled high is dropped when the kind's own rows at it
 * give a binomial P(X <= within | n, 0.9) under LEVEL_DROP_P. A kind under LEVEL_MIN_REFS gets no high and is untested.
 */
export function calibrateLevels(rows) {
    const pooled = { ...ownCuts(rows), n: rows.length };
    const kinds = {};
    for (const kind of [...new Set(rows.map((r) => r.kind))].sort()) {
        const own = rows.filter((r) => r.kind === kind);
        const o = ownCuts(own);
        const nAt = (t) => (t == null ? 0 : own.filter((r) => r.tier >= t).length);
        const out = { high: null, medium: null, n: own.length, untested: own.length < LEVEL_MIN_REFS, from: { high: "none", medium: "none" } };
        if (o.medium != null) {
            out.medium = o.medium;
            out.from.medium = "own";
        }
        else if (pooled.medium != null && nAt(pooled.medium) < LEVEL_MIN_ROWS) {
            out.medium = pooled.medium;
            out.from.medium = "pooled";
        }
        if (!out.untested) {
            if (o.high != null) {
                out.high = o.high;
                out.from.high = "own";
            }
            else if (pooled.high != null && nAt(pooled.high) < LEVEL_MIN_ROWS) {
                const ph = pooled.high;
                const at = own.filter((r) => r.tier >= ph);
                if (at.length && binomCdf(at.filter(within).length, at.length, LEVEL_HIGH_WITHIN) < LEVEL_DROP_P)
                    out.from.high = "dropped";
                else {
                    out.high = ph;
                    out.from.high = "pooled";
                }
            }
        }
        if (out.high != null && out.medium != null && out.medium >= out.high) {
            out.medium = null;
            out.from.medium = "none";
        }
        kinds[kind] = out;
    }
    return { pooled, kinds };
}
/** The level a screen shows for a tier, with the held-age rule: a number held past READING_HELD_LOW_MS is low. */
export function screenLevel(tier, heldMs, cuts = UNCALIBRATED_LEVEL_CUTS) {
    return heldMs > READING_HELD_LOW_MS ? "low" : levelOf(tier, cuts);
}
