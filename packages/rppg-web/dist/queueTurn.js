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
