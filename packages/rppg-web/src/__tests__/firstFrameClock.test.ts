// The forced first number counts face time from the camera's first frame, not from the moment the face finder and the
// engine are ready: a finder that loads 0.9 s after the first frame still paints by 30.0 s of face time, measured from
// that frame. First verdicts of no face (the finder starting) count from the first face on, at most
// READING_START_NO_FACE_MS after the first call (firstNumberRoom.test.ts); no face time is claimed before a face is seen.
export {};
import { connect } from "../client";
import { createRppgHost, type HostSession } from "../host";
import type { Reading } from "../protocol";
import { PulseDisplay, READING_FORCE_FIRST_MS } from "../pulseDisplay";

const flush = async () => {
	for (let i = 0; i < 20; i++) await Promise.resolve();
};

function fakeStream() {
	const track = { readyState: "live", stop: jest.fn(), kind: "video" };
	return { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
}

/** A session that takes `loadMs` to build after the camera's first frame; a low reading (it waits for the forced rule), face as `face(t)`. */
function slowSession(loadMs: number, face: (t: number) => boolean) {
	const t0 = Date.now();
	const s = {
		start: jest.fn(async () => {}),
		dispose: jest.fn(async () => {}),
		getMetrics: () => {
			const f = face(Date.now() - t0);
			return { bpm: 70, reading: f ? { bpm: 70, tier: 1, source: "check" } : null, faceInView: f } as unknown as ReturnType<HostSession["getMetrics"]>;
		},
		getGuideInput: () => ({ light: { face: 0.4, centre: 0.4, room: 0.4 }, faceFound: true, lampOn: false }),
		getLastReading: () => null,
		getKindDefaults: () => null,
	};
	const build = async ({ video }: { video: HTMLVideoElement }) => {
		video.dispatchEvent(new Event("loadeddata"));
		await new Promise((r) => setTimeout(r, loadMs));
		return s as unknown as HostSession;
	};
	return { t0, build };
}

async function firstNumber(loadMs: number, face: (t: number) => boolean) {
	const mount = document.createElement("div");
	document.body.append(mount);
	const { t0, build } = slowSession(loadMs, face);
	const host = createRppgHost({ mount, openCamera: async () => fakeStream(), createSession: build as never });
	const c = await connect({ inline: host });
	let first: { atMs: number; r: Reading } | null = null;
	c.subscribe("heart_rate", (r) => {
		if (first == null && r.value != null) first = { atMs: Date.now() - t0, r };
	});
	const started = c.start();
	for (let t = 0; t < 70_000 && first == null; t += 250) {
		jest.advanceTimersByTime(250);
		await flush();
	}
	await started;
	await c.stop();
	return first as { atMs: number; r: Reading } | null;
}

beforeAll(() => {
	Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: () => Promise.resolve() });
});
beforeEach(() => {
	jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick"] });
});
afterEach(() => {
	jest.useRealTimers();
	document.body.innerHTML = "";
});

describe("the first-number clock starts at the camera's first frame", () => {
	it("a finder 0.9 s late still paints the forced number by 30.0 s after the first frame, not before 25 s", async () => {
		const f = await firstNumber(900, () => true);
		expect(f).not.toBeNull();
		expect(f!.atMs).toBeLessThanOrEqual(READING_FORCE_FIRST_MS);
		expect(f!.atMs).toBeGreaterThanOrEqual(25_000);
		// The reading's own face counter says the same: face time from the first frame.
		expect(f!.r.faceMs).toBeLessThanOrEqual(READING_FORCE_FIRST_MS);
		expect(Math.abs(f!.r.faceMs! - f!.atMs)).toBeLessThanOrEqual(250);
	});

	it("a finder 5 s late (a slow, one-core device) also paints by 30.0 s after the first frame", async () => {
		const f = await firstNumber(5_000, () => true);
		expect(f!.atMs).toBeLessThanOrEqual(READING_FORCE_FIRST_MS);
	});

	it("no face until 10 s: only the capped start-up counts, so no number shows before 25 s of the person's face", async () => {
		// Face from 10 s after the first frame: the number comes by 30 s of face time from then, never earlier than 25 s of it.
		const f = await firstNumber(900, (t) => t >= 10_000);
		expect(f).not.toBeNull();
		expect(f!.atMs).toBeGreaterThanOrEqual(10_000 + 25_000);
		expect(f!.atMs).toBeLessThanOrEqual(10_000 + READING_FORCE_FIRST_MS + 250);
	});
});

describe("PulseDisplay.faceFrom", () => {
	const run = (from: number | null, firstFace: boolean) => {
		const d = new PulseDisplay();
		if (from != null) d.faceFrom(from);
		d.push(1_000, 70, 1, 70, "check");
		d.view(1_000, firstFace);
		return d.faceTimeMs();
	};
	it("credits the time from the first frame to the first call with a face", () => expect(run(0, true)).toBe(1_000));
	it("credits nothing when the first verdict is no face", () => expect(run(0, false)).toBe(0));
	it("credits nothing without a first frame", () => expect(run(null, true)).toBe(0));
	it("is a no-op after the first call", () => {
		const d = new PulseDisplay();
		d.view(1_000, true);
		d.faceFrom(0);
		d.view(1_250, true);
		expect(d.faceTimeMs()).toBe(250);
	});
});
