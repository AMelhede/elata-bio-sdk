// No mock of ../wasmBackend here: these tests run the real loader against a wasmImporter that
// fails the way a browser does when the glue file is not served (404, an SPA index.html, a wrong
// MIME type), and check what createRppgSession with backend "auto" reports through onError and
// lastError.
jest.mock("../videoPlayback", () => ({
	ensureVideoPlaying: jest.fn(async () => undefined),
}));

jest.mock("../mediaPipeFrameSource", () => ({
	MediaPipeFrameSource: jest.fn().mockImplementation(function MediaPipeFrameSource(this: any) {
		this.onFrame = null;
		this.start = jest.fn(async () => {});
		this.stop = jest.fn(async () => {});
	}),
}));

jest.mock("../demoRunner", () => ({
	...jest.requireActual("../demoRunner"),
	DemoRunner: jest.fn().mockImplementation(function DemoRunner(this: any) {
		this.start = jest.fn(async () => {});
		this.stop = jest.fn(async () => {});
		this.getLastFaceBox = jest.fn(() => null);
		this.getLastBlendshapes = jest.fn(() => null);
		this.faceAbsentMs = jest.fn(() => 0);
		this.getDiagnostics = jest.fn(() => ({
			framesSeen: 0,
			framesWithFaceRoi: 0,
			framesWithFallbackRoi: 0,
			framesWithMultiRoi: 0,
			samplesPushed: 0,
			droppedFrames: 0,
			lastDropReason: null,
			lastTimestampMs: null,
			lastIntensity: null,
			lastSkinRatio: null,
			lastClipRatio: null,
			lastMotion: null,
			lastProcessorMethod: null,
			lastRoiSource: null,
		}));
	}),
}));

import { createRppgSession } from "../rppgSession";
import { RppgProcessor } from "../rppgProcessor";
import { createUnavailableBackend, type WasmModule } from "../wasmBackend";

// S1d-SPEC F12, K33 and K34: with `governor` the session does not wait for the engine. The number is the pulse check's (plain
// JavaScript on the frames' regions; u-nowasm and u-wasmblock show one with no engine), so frames start at once and the engine
// takes the later frames once loaded. Red on d08ce08: createRppgSession does not resolve while the engine loads.

function deferredImporter() {
	let release!: (m: WasmModule) => void;
	const gate = new Promise<WasmModule>((r) => { release = r; });
	const importer = jest.fn((_url: string) => gate);
	return { importer, release };
}
function engineModule(bpm: number): WasmModule {
	return {
		RppgPipeline: class {
			pushed = 0;
			push_sample() { this.pushed += 1; }
			push_sample_rgb_meta() { this.pushed += 1; }
			enable_tracker() {}
			get_metrics() { return { bpm, confidence: 0.9, signal_quality: 0.9 }; }
			free() {}
		},
	};
}
const opts = (wasmImporter: (url: string) => Promise<WasmModule>, governor = true) => ({
	video: document.createElement("video"),
	faceMesh: "off" as const,
	backend: "auto" as const,
	ensureVideoPlayback: false,
	wasmImporter,
	governor,
});
/** Resolves with the session, or "waiting" when it has not resolved after the microtasks and a few timers. */
async function within<T>(p: Promise<T>): Promise<T | "waiting"> {
	return Promise.race([p, new Promise<"waiting">((r) => setTimeout(() => r("waiting"), 50))]);
}

describe("F12: frames flow before the engine", () => {
	it("K33: the engine loads after the session starts: started at once, 'loading' with no error and not degraded, then 'ready' and the engine's metrics", async () => {
		const { importer, release } = deferredImporter();
		const onError = jest.fn();
		const s = await within(createRppgSession({ ...opts(importer), onError }));
		expect(s).not.toBe("waiting");
		if (s === "waiting") return;
		expect(s.getState().status).not.toBe("idle");
		expect(s.getSelfCheck().engine).toBe("loading");
		expect(s.lastError).toBeNull();
		expect(onError).not.toHaveBeenCalled();
		expect(s.getDiagnostics().issues ?? []).not.toContain("backend_unavailable");
		release(engineModule(77));
		await new Promise((r) => setTimeout(r, 10));
		expect(s.getSelfCheck().engine).toBe("ready");
		expect(s.backendMode).toBe("wasm");
		await s.dispose();
	});
	it("K34: the engine never resolves: the session runs, the self-check says 'loading', no error recorded", async () => {
		const { importer } = deferredImporter();
		const s = await within(createRppgSession(opts(importer)));
		expect(s).not.toBe("waiting");
		if (s === "waiting") return;
		await new Promise((r) => setTimeout(r, 20));
		expect(s.getSelfCheck().engine).toBe("loading");
		expect(s.lastError).toBeNull();
		await s.dispose();
	});
	it("a failed deferred load is the no-WASM path: 'failed', backend_init_failed recorded, degraded", async () => {
		const importer = jest.fn((url: string): Promise<WasmModule> => Promise.reject(new TypeError(`Failed to fetch dynamically imported module: ${url}`)));
		const s = await createRppgSession(opts(importer));
		await new Promise((r) => setTimeout(r, 10));
		expect(s.getSelfCheck().engine).toBe("failed");
		expect(s.lastError).toMatchObject({ code: "backend_init_failed" });
		expect(s.backendMode).toBe("unavailable");
		await s.dispose();
	});
	it("without governor nothing changes: the session waits for the engine (no engine field)", async () => {
		const { importer, release } = deferredImporter();
		const p = createRppgSession(opts(importer, false));
		expect(await within(p)).toBe("waiting");
		release(engineModule(70));
		const s = await p;
		expect(s.getSelfCheck().engine).toBeUndefined();
		expect(s.backendMode).toBe("wasm");
		await s.dispose();
	});
	it("RppgProcessor.useBackend: later samples go to the new pipeline, the tracker settings are applied to it", () => {
		const p = new RppgProcessor(createUnavailableBackend(), 15, 10);
		p.enableTracker(50, 160, 100);
		const calls: string[] = [];
		p.useBackend({ newPipeline: () => ({ push_sample: () => calls.push("push"), enable_tracker: () => calls.push("tracker"), get_metrics: () => ({ bpm: 81, confidence: 1, signal_quality: 1 }), free: () => {} }) } as never);
		p.pushSample(1000, 0.5);
		expect(calls).toEqual(["tracker", "push"]);
	});
});
