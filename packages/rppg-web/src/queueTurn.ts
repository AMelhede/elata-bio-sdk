/**
 * S6-SPEC 3.1 F24 (2026-11-20): the one token helper. A free window is a turn of the queue, never an amount of wall time: a task
 * posted at default priority runs only when the event loop has served what was queued before it (HTML event loop: priority, then
 * age), on every engine, however slowed, descheduled or shared the thread is. scheduler.postTask at its default priority
 * ("user-visible"), else a posted message, else a zero timer.
 * Physical mechanism: a wall-time pause after a long piece gives no turn when thread time is not wall time (a throttled, one-core
 * or shared thread); a default task posted after the piece runs only once the queue has truly turned.
 */
export type PostTurn = (fn: () => void) => void;

export const postTurn: PostTurn = (fn) => {
	const s = (globalThis as { scheduler?: { postTask?: (f: () => void, o: { priority: string }) => Promise<unknown> } }).scheduler;
	if (s && typeof s.postTask === "function") {
		s.postTask(fn, { priority: "user-visible" }).catch(() => {});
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
export function turnOfQueue(post: PostTurn = postTurn): Promise<void> {
	return new Promise((r) => post(() => r()));
}

/**
 * S6 F24 variants: W1 tokens with F23 (the default under `governor`, S6B-SPEC 3.2: evidence S6a, u-t20-1core unread 2.1 to 2.6 s
 * before, 1.7 to 2.1 on W1, controls held); "off" (S5 without the held window) only when the session's `f24` option says so, the
 * red arm of S6 K81 to K85. W2 (F23 deleted) and the bench's globalThis.__rppgF24 read are deleted.
 */
export type F24Variant = "off" | "W1";
export const f24Of = (v: unknown): F24Variant => (v === "off" ? "off" : "W1");
/** S6B K99: the variant a session runs: W1 under `governor` unless its `f24` option is "off"; off without the governor. */
export const f24For = (o: { governor?: boolean; f24?: unknown }): F24Variant => (o.governor === true ? f24Of(o.f24) : "off");
