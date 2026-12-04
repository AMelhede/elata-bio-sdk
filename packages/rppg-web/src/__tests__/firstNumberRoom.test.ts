// The first number is on screen by 30.0 s after the camera's first frame, with room for the screen to update.
// Cause (evsave lane/lean/next/late30/WHY.md, 2026-12-04): the bench's forced first numbers reached the screen at 30.2 to
// 31.4 s after the video started, because (1) the face finder's first answers during its start-up were "no face", so the
// clock started 0.2 to 1.6 s after the first frame, and (2) the number was set at about 29.9 s of face time, with only
// one page call (about 0.4 s) of room. Here: the page updates every 250 ms and the finder says "no face" for the first
// 1.5 s after the first frame; the number must be on screen by 30.0 s after that frame, never before 25 s.
export {};
import { connect } from "../client";
import { createRppgHost, type HostSession } from "../host";
import { PulseDisplay, type PulseDisplayView } from "../pulseDisplay";

const BY_MS = 30_000;
const NOT_BEFORE_MS = 25_000;

const flush = async () => {
	for (let i = 0; i < 20; i++) await Promise.resolve();
};

function hasNumber(v: PulseDisplayView): boolean {
	return v.kind !== "measuring" && Number.isFinite((v as { bpm?: number }).bpm);
}

/** The display alone: a first frame at 0, a page call every `stepMs` (pushes a low reading, then a view), face as `face(t)`. */
function firstOnDisplay(face: (t: number) => boolean, stepMs = 250, jitter: (i: number) => number = () => 0): number | null {
	const d = new PulseDisplay();
	d.faceFrom(0);
	let t = 0;
	for (let i = 1; t < 70_000; i++) {
		t = i * stepMs + jitter(i);
		const f = face(t);
		d.push(t, f ? 70 : null, f ? 1 : null, f ? 70 : null, f ? "check" : null);
		if (hasNumber(d.view(t, f))) return t;
	}
	return null;
}

describe("the forced first number is on screen by 30.0 s after the first frame (display)", () => {
	it("finder says no face for the first 1.5 s, page calls every 250 ms", () => {
		const at = firstOnDisplay((t) => t >= 1_500);
		expect(at).not.toBeNull();
		expect(at!).toBeLessThanOrEqual(BY_MS - 500);
		expect(at!).toBeGreaterThanOrEqual(NOT_BEFORE_MS);
	});

	it("face from the first call: set with at least 0.5 s of room before 30 s", () => {
		const at = firstOnDisplay(() => true);
		expect(at!).toBeLessThanOrEqual(BY_MS - 500);
		expect(at!).toBeGreaterThanOrEqual(NOT_BEFORE_MS);
	});

	it("page calls jittered 150 to 650 ms: still by 30.0 s", () => {
		const at = firstOnDisplay((t) => t >= 1_500, 400, (i) => ((i * 7919) % 500) - 250);
		expect(at!).toBeLessThanOrEqual(BY_MS);
		expect(at!).toBeGreaterThanOrEqual(NOT_BEFORE_MS);
	});

	it("a person who only arrives 10 s after the first frame gets no number before 24 s of their own face time", () => {
		const at = firstOnDisplay((t) => t >= 10_000);
		expect(at!).toBeGreaterThanOrEqual(10_000 + 24_000);
		expect(at!).toBeLessThanOrEqual(10_000 + BY_MS);
	});
});

function fakeStream() {
	const track = { readyState: "live", stop: jest.fn(), kind: "video" };
	return { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
}

/** Through the host and client, as a page runs it: the host's own 250 ms tick, a session built `loadMs` after the first frame. */
async function firstThroughHost(loadMs: number, face: (t: number) => boolean) {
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
	const mount = document.createElement("div");
	document.body.append(mount);
	const host = createRppgHost({ mount, openCamera: async () => fakeStream(), createSession: build as never });
	const c = await connect({ inline: host });
	let first: number | null = null;
	c.subscribe("heart_rate", (r) => {
		if (first == null && r.value != null) first = Date.now() - t0;
	});
	const started = c.start();
	for (let t = 0; t < 70_000 && first == null; t += 250) {
		jest.advanceTimersByTime(250);
		await flush();
	}
	await started;
	await c.stop();
	return first as number | null;
}

describe("the forced first number is on screen by 30.0 s after the first frame (host, 250 ms ticks)", () => {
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

	it("finder says no face for the first 1.5 s after the first frame", async () => {
		const at = await firstThroughHost(300, (t) => t >= 1_500);
		expect(at).not.toBeNull();
		expect(at!).toBeLessThanOrEqual(BY_MS);
		expect(at!).toBeGreaterThanOrEqual(NOT_BEFORE_MS);
	});
});
