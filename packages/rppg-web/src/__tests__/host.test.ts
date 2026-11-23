// The inline host with a scripted camera and session: the client contract end to end, the camera closing only when
// the last client stops, protocol refusal on the host side, and the reading's level never reaching the page.
export {};
import { connect } from "../client";
import { createRppgHost, readingOf, type HostSession } from "../host";
import { isPlainData, readMessage, type Reading } from "../protocol";
import { PulseDisplay } from "../pulseDisplay";

const flush = async () => {
	for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** A camera stream whose one track counts its stops. */
function fakeStream() {
	const track = { readyState: "live", stop: jest.fn(), kind: "video" };
	return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream };
}

/** A session whose reading is `bpm` at tier `tier` (null: no reading), face in view unless `face` is false. */
function fakeSession(script: { bpm: number | null; tier: number; face?: boolean }) {
	const s = {
		started: 0,
		disposed: 0,
		start: jest.fn(async () => {
			s.started++;
		}),
		dispose: jest.fn(async () => {
			s.disposed++;
		}),
		getMetrics: () =>
			({
				bpm: script.bpm,
				reading: script.bpm == null ? null : { bpm: script.bpm, tier: script.tier, source: "check" },
				faceInView: script.face ?? true,
			}) as unknown as ReturnType<HostSession["getMetrics"]>,
		getGuideInput: () => ({ light: { face: 0.4, centre: 0.4, room: 0.4 }, faceFound: script.face ?? true, lampOn: false }),
		getLastReading: () => null,
		getKindDefaults: () => null,
	};
	return s;
}

function setup(script: { bpm: number | null; tier: number; face?: boolean }, openCamera?: () => Promise<MediaStream>) {
	const mount = document.createElement("div");
	document.body.append(mount);
	const cam = fakeStream();
	const session = fakeSession(script);
	const opened = jest.fn(openCamera ?? (async () => cam.stream));
	const host = createRppgHost({ mount, openCamera: opened, createSession: async () => session as unknown as HostSession });
	return { mount, cam, session, host, opened };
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

describe("inline host: client contract", () => {
	it("gives heart_rate only, and sends readings with exactly the reading fields after start", async () => {
		const { host, opened } = setup({ bpm: 72, tier: 6 });
		const c = await connect({ inline: host, appId: "a", want: ["heart_rate", "hrv", "eeg"] });
		expect(c.capabilities.protocol).toBe(1);
		expect(c.capabilities.metrics).toEqual({ heart_rate: "on", hrv: "off", eeg: "off" });
		expect(typeof c.capabilities.kind).toBe("string");
		const got: Reading[] = [];
		c.subscribe("heart_rate", (r) => got.push(r));
		expect(opened).not.toHaveBeenCalled();
		await c.start();
		expect(opened).toHaveBeenCalledTimes(1);
		jest.advanceTimersByTime(1000);
		await flush();
		expect(got.length).toBe(4);
		const r = got[got.length - 1];
		expect(Object.keys(r).sort()).toEqual(["ageMs", "level", "metric", "state", "unit", "value"]);
		expect(r).toEqual({ metric: "heart_rate", value: 72, unit: "bpm", state: "live", ageMs: 0, level: "high" });
		await c.stop();
	});

	it("no reading reaches a client that has not started", async () => {
		const { host } = setup({ bpm: 72, tier: 6 });
		const a = await connect({ inline: host });
		const b = await connect({ inline: host });
		const gotB: Reading[] = [];
		b.subscribe("heart_rate", (r) => gotB.push(r));
		await a.start();
		jest.advanceTimersByTime(1000);
		await flush();
		expect(gotB).toEqual([]);
	});

	it("a camera refusal rejects start with denied and leaves the camera closed", async () => {
		const { host, mount } = setup({ bpm: 72, tier: 6 }, async () => {
			throw Object.assign(new Error("no"), { name: "NotAllowedError" });
		});
		const c = await connect({ inline: host });
		await expect(c.start()).rejects.toMatchObject({ code: "denied" });
		expect(host.cameraOpen()).toBe(false);
		expect(mount.querySelector("video")).toBeNull();
	});

	it("every message the host sends is plain data of protocol 1", async () => {
		const { host } = setup({ bpm: 72, tier: 6, face: false });
		const pipe = host.serveInline();
		const seen: unknown[] = [];
		pipe.listen((d) => seen.push(d));
		pipe.post({ protocol: 1, type: "hello", appId: "x", want: ["heart_rate"] });
		pipe.post({ protocol: 1, type: "start", id: 1 });
		await flush();
		jest.advanceTimersByTime(500);
		await flush();
		expect(seen.length).toBeGreaterThan(2);
		for (const d of seen) {
			expect(isPlainData(d)).toBe(true);
			expect("message" in readMessage(d)).toBe(true);
		}
	});
});

describe("the camera closes when the last client stops", () => {
	it("stays open while one client remains, closes on the last stop", async () => {
		const { host, cam, session, mount } = setup({ bpm: 72, tier: 6 });
		const a = await connect({ inline: host });
		const b = await connect({ inline: host });
		await a.start();
		await b.start();
		expect(session.started).toBe(1);
		await a.stop();
		expect(cam.track.stop).not.toHaveBeenCalled();
		expect(host.cameraOpen()).toBe(true);
		expect(mount.querySelector("video")).not.toBeNull();
		await b.stop();
		expect(cam.track.stop).toHaveBeenCalledTimes(1);
		expect(session.disposed).toBe(1);
		expect(host.cameraOpen()).toBe(false);
		expect(mount.querySelector("video")).toBeNull();
	});

	it("a client that never started does not keep the camera open", async () => {
		const { host, cam } = setup({ bpm: 72, tier: 6 });
		const a = await connect({ inline: host });
		await connect({ inline: host });
		await a.start();
		await a.stop();
		expect(cam.track.stop).toHaveBeenCalledTimes(1);
		expect(host.cameraOpen()).toBe(false);
	});

	it("a start after the camera closed opens it again", async () => {
		const { host, opened } = setup({ bpm: 72, tier: 6 });
		const a = await connect({ inline: host });
		await a.start();
		await a.stop();
		const b = await connect({ inline: host });
		await b.start();
		expect(opened).toHaveBeenCalledTimes(2);
		expect(host.cameraOpen()).toBe(true);
	});
});

describe("the return moment on the host", () => {
	it("a return to a visible page runs the display's return step once, from the host's one visibility listener", async () => {
		const spy = jest.spyOn(PulseDisplay.prototype, "markReturn");
		const setVisibility = (v: string) => {
			Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });
			document.dispatchEvent(new Event("visibilitychange"));
		};
		// Displays of hosts the tests above left open answer too: only this host's display is counted.
		setVisibility("visible");
		const earlier = new Set(spy.mock.contexts);
		const ours = () => spy.mock.contexts.filter((c) => !earlier.has(c));
		const { host } = setup({ bpm: 72, tier: 6 });
		const a = await connect({ inline: host });
		await a.start();
		setVisibility("hidden");
		expect(ours().length).toBe(0);
		setVisibility("visible");
		expect(ours().length).toBe(1);
		await a.stop();
		setVisibility("visible");
		expect(ours().length).toBe(1);
		spy.mockRestore();
		delete (document as { visibilityState?: unknown }).visibilityState;
	});
});

describe("protocol version on the host", () => {
	it("a hello in another protocol is refused with code protocol and gets no welcome", async () => {
		const { host } = setup({ bpm: 72, tier: 6 });
		const pipe = host.serveInline();
		const seen: unknown[] = [];
		pipe.listen((d) => seen.push(d));
		pipe.post({ protocol: 2, type: "hello", appId: "x", want: ["heart_rate"] } as never);
		await flush();
		expect(seen).toEqual([{ protocol: 1, type: "refused", code: "protocol" }]);
	});
});

describe("level is a field only", () => {
	it("readings carry a level and the page shows none of it", async () => {
		for (const tier of [1, 4, 6]) {
			const { host, mount } = setup({ bpm: 72, tier });
			const c = await connect({ inline: host });
			const levels = new Set<string | null>();
			c.subscribe("heart_rate", (r) => levels.add(r.level));
			await c.start();
			jest.advanceTimersByTime(40_000);
			await flush();
			expect([...levels].some((l) => l != null)).toBe(true);
			const page = document.documentElement.outerHTML;
			expect(page).not.toMatch(/\b(low|medium|high)\b/i);
			expect(mount.textContent ?? "").not.toMatch(/\b(low|medium|high)\b/i);
			await c.stop();
			document.body.innerHTML = "";
		}
	});

	it("the guidance line is the one thing written as text", async () => {
		const { host, mount } = setup({ bpm: null, tier: 0, face: false });
		const c = await connect({ inline: host });
		const got: Reading[] = [];
		c.subscribe("heart_rate", (r) => got.push(r));
		await c.start();
		jest.advanceTimersByTime(5000);
		await flush();
		expect(mount.querySelector("[data-rppg-guide]")?.textContent).toBe("Center your face");
		expect(got[got.length - 1].guidance).toBe("no_face");
		expect(got[got.length - 1].value).toBeNull();
	});
});

describe("readingOf", () => {
	it("a held number keeps its age; a measuring view without one has value null and age 0", () => {
		expect(readingOf({ kind: "recent", bpm: 70, agoS: 7, atMs: 3000, state: "held", level: "medium" }, 10_000, null)).toEqual({
			metric: "heart_rate", value: 70, unit: "bpm", state: "held", ageMs: 7000, level: "medium",
		});
		expect(readingOf({ kind: "measuring" }, 10_000, "no_face")).toEqual({
			metric: "heart_rate", value: null, unit: "bpm", state: "measuring", ageMs: 0, level: null, guidance: "no_face",
		});
		expect(readingOf({ kind: "measuring", state: "noFace", held: { bpm: 66, atMs: 4000, agoS: 6, showAge: true } }, 10_000, null)).toMatchObject({
			value: 66, state: "noFace", ageMs: 6000, level: null,
		});
	});
});
