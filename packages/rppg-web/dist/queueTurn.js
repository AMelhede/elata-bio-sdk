export const postTurn = (fn) => {
    const s = globalThis.scheduler;
    if (s && typeof s.postTask === "function") {
        s.postTask(fn, { priority: "user-visible" }).catch(() => { });
        return;
    }
    if (typeof MessageChannel === "function") {
        const c = new MessageChannel();
        c.port1.onmessage = () => {
            c.port1.close();
            fn();
        };
        c.port2.postMessage(0);
        return;
    }
    setTimeout(fn, 0);
};
/** Resolves in a default-priority task of its own (start steps await it, so a promise chain is no longer one task). */
export function turnOfQueue(post = postTurn) {
    return new Promise((r) => post(() => r()));
}
export const f24Of = (v) => (v === "off" ? "off" : "W1");
/** S6B K99: the variant a session runs: W1 under `governor` unless its `f24` option is "off"; off without the governor. */
export const f24For = (o) => (o.governor === true ? f24Of(o.f24) : "off");
/**
 * S7-SPEC F28 (2026-11-20, DECISION-8): no queue turn is waited before the session's first number. Time to first number is boot
 * + start work + 3 analysed frames + the turns waited; a turn costs as long as the thread needs to serve its whole queue
 * (milliseconds on a free thread, seconds on a saturated one), the only term that is neither work nor physics. So until the first
 * number is on screen a start step resolves at once (startTurn), the governor treats a one-time piece as having its turn and asks
 * none (governor.ts asks `isSet`); from the first number on, F24 W1 as before. One per session, made unset (sessionFirstNumber);
 * set by the code that stamps a number's time on screen (PulseDisplay F22, numberOnScreen). No constant, no device or kind.
 */
export class FirstNumber {
    constructor() {
        this.set = false;
        /** Turns asked while unset (the self-check's `turns.beforeNumber`; 0 by construction, a non-zero count is a wrong build). */
        this.beforeNumber = 0;
    }
    /** The session's first number is on screen: from now on turns are waited (F24 W1). */
    numberSet() {
        this.set = true;
    }
    get isSet() {
        return this.set;
    }
    /** A start step's turn: resolves at once before the first number, else in a default-priority task of its own (turnOfQueue). */
    startTurn(post = postTurn) {
        return this.set ? turnOfQueue(post) : Promise.resolve();
    }
}
let latest = null;
/** A new session's flag, unset; the newest session is the one whose number the display stamps next. */
export function sessionFirstNumber() {
    latest = new FirstNumber();
    return latest;
}
/** Called where a number's time on screen is stamped (PulseDisplay F22): the newest session's first number is on screen. */
export function numberOnScreen() {
    latest?.numberSet();
}
