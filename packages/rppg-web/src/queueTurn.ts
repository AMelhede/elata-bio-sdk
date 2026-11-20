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

/**
 * S7-SPEC F28 (2026-11-20, DECISION-8): no queue turn is waited before the session's first number. Time to first number is boot
 * + start work + 3 analysed frames + the turns waited; a turn costs as long as the thread needs to serve its whole queue
 * (milliseconds on a free thread, seconds on a saturated one), the only term that is neither work nor physics. So until the first
 * number is on screen a start step resolves at once (startTurn), the governor treats a one-time piece as having its turn and asks
 * none (governor.ts asks `isSet`); from the first number on, F24 W1 as before. One per session, made unset (sessionFirstNumber);
 * set by the code that stamps a number's time on screen (PulseDisplay F22, numberOnScreen). No constant, no device or kind.
 */
export class FirstNumber {
	private set = false;
	/** Turns asked while unset (the self-check's `turns.beforeNumber`; 0 by construction, a non-zero count is a wrong build). */
	beforeNumber = 0;
	/** The session's first number is on screen: from now on turns are waited (F24 W1). */
	numberSet(): void {
		this.set = true;
	}
	get isSet(): boolean {
		return this.set;
	}
	/** A start step's turn: resolves at once before the first number, else in a default-priority task of its own (turnOfQueue). */
	startTurn(post: PostTurn = postTurn): Promise<void> {
		return this.set ? turnOfQueue(post) : Promise.resolve();
	}
}

let latest: FirstNumber | null = null;
/** A new session's flag, unset; the newest session is the one whose number the display stamps next. */
export function sessionFirstNumber(): FirstNumber {
	latest = new FirstNumber();
	return latest;
}
/** Called where a number's time on screen is stamped (PulseDisplay F22): the newest session's first number is on screen. */
export function numberOnScreen(): void {
	latest?.numberSet();
}
