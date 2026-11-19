export const THREAD_LOADS_POLL_MS = 250;
const defaultPoll = (fn) => {
    if (fn())
        return () => { };
    const id = setInterval(() => {
        if (fn())
            clearInterval(id);
    }, THREAD_LOADS_POLL_MS);
    id.unref?.();
    return () => clearInterval(id);
};
/** Wires the loads to the governor's measure; returns a stop function (dispose). */
export function wireThreadLoads(w) {
    const poll = w.poll ?? defaultPoll;
    let stop = () => { };
    const go = (m) => {
        const slow = m?.slow === true;
        const ladder = w.ladder && w.ladder.loadsHeld() ? w.ladder : null;
        ladder?.startLoads(slow);
        if (w.ladder?.offThreadMode) {
            // F15b: the ladder runs the finder in its own worker rung; a second worker (a second model) never starts.
            w.governor?.ladderOwnsWorker();
            // S3 F21: the governor asks the ladder on every rung while a rung of it can still answer.
            const lad = w.ladder;
            if (w.governor)
                w.governor.ladderAlive = () => lad.anyAlive();
        }
        else {
            if (w.governor)
                w.governor.onWorker = w.startWorker;
            if (workerWanted)
                w.startWorker();
        }
        if (!w.startEngine)
            return;
        const start = w.startEngine;
        if (!slow)
            start();
        else
            stop = poll(() => {
                if (!w.numberOnScreen() && !(w.ladder?.anyReady() ?? false))
                    return false;
                start();
                return true;
            });
    };
    let workerWanted = w.workerAtStart;
    const g = w.governor;
    if (!g) {
        go(null);
        return () => stop();
    }
    // Before the measure the governor's worker rung only records that a worker is wanted.
    g.onWorker = () => {
        workerWanted = true;
    };
    const prev = g.threadMeasure();
    if (prev)
        go(prev);
    else
        g.onMeasured = go;
    return () => stop();
}
