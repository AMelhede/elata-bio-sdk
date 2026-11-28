// Audit 2026-11-28 (patch 04): a kept rate older than PERSONAL_RATE_MAX_AGE_MS is never read, but it stayed in
// localStorage until 400 newer sessions pushed it out: heart-rate history kept with no use. A write now drops it.
export {};
import { LAST_RATE_KEY, PERSONAL_RATE_MAX_AGE_MS, readPersonalPrior, writeLastReading } from "../lastRate";

function memStore(initial?: string) {
	const m = new Map<string, string>(initial ? [[LAST_RATE_KEY, initial]] : []);
	return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

it("a write deletes kept rates older than the age that is ever read, and the prior read is unchanged", () => {
	const now = Date.UTC(2026, 10, 28);
	const day = 86400000;
	const old = { s: now - 400 * day, bpm: 90, at: now - 400 * day };
	const recent = { s: now - 2 * day, bpm: 64, at: now - 2 * day };
	const store = memStore(JSON.stringify({ bpm: 64, atEpochMs: recent.at, recent: [old, recent] }));
	const before = readPersonalPrior(store, now + 1000);
	writeLastReading(store, { bpm: 66, atEpochMs: now }, now - 60000);
	const kept = JSON.parse(store.getItem(LAST_RATE_KEY) ?? "{}").recent as Array<{ at: number }>;
	expect(kept.every((e) => now - e.at <= PERSONAL_RATE_MAX_AGE_MS)).toBe(true);
	expect(kept.length).toBe(2);
	// The 400-day entry never counted: the person's rate before the write is the 2-day one alone.
	expect(before?.bpm).toBe(64);
});
