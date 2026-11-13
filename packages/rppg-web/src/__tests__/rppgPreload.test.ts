// preloadRppg (rppgPreload.ts): the engine and the face model start loading before the camera, and the session uses
// them instead of loading again. The real WASM loader runs against a counting wasmImporter, so every import (the glue
// fetch) and every init call (the .wasm fetch and instantiate) is counted; the face model loader is a counting mock.
jest.mock("../mediapipeLoader", () => ({
	loadFaceLandmarker: jest.fn(),
}));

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

jest.mock("../mediaPipeFaceFrameSource", () => ({
	MediaPipeFaceFrameSource: jest.fn().mockImplementation(function MediaPipeFaceFrameSource(this: any) {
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
import { loadFaceLandmarker } from "../mediapipeLoader";
import { MediaPipeFaceFrameSource } from "../mediaPipeFaceFrameSource";
import { preloadRppg, resetPreloadForTests } from "../rppgPreload";
import type { WasmModule } from "../wasmBackend";

const mockedLoadFace = loadFaceLandmarker as jest.MockedFunction<typeof loadFaceLandmarker>;
const mockedFaceSource = MediaPipeFaceFrameSource as unknown as jest.Mock;

const JS_URL = "/assets/rppg_wasm.js";
const BIN_URL = "/assets/rppg_wasm_bg.wasm";

function fakeLandmarker() {
	return { detectForVideo: jest.fn(() => ({ faceLandmarks: [] })) };
}

/** A wasm-bindgen-shaped module: `default` is the init that fetches and instantiates the .wasm. */
function countingImporter() {
	const init = jest.fn(async (_binaryUrl?: string) => undefined);
	const importer = jest.fn(async (_url: string): Promise<WasmModule> => ({
		default: init,
		RppgPipeline: class {
			push_sample() {}
			get_metrics() {
				return { bpm: null, confidence: 0, signal_quality: 0 };
			}
			free() {}
		},
	}));
	return { importer, init };
}

function sessionOptions(importer: (url: string) => Promise<WasmModule>) {
	return {
		video: document.createElement("video"),
		faceMesh: "auto" as const,
		backend: "auto" as const,
		ensureVideoPlayback: false,
		autoStart: false,
		wasmJsUrl: JS_URL,
		wasmBinaryUrl: BIN_URL,
		wasmImporter: importer,
	};
}

describe("preloadRppg", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		resetPreloadForTests();
		mockedLoadFace.mockImplementation(async () => fakeLandmarker());
	});

	test("without preload, a session loads the engine and the face model once each, as before", async () => {
		const { importer, init } = countingImporter();
		const session = await createRppgSession(sessionOptions(importer));
		expect(importer).toHaveBeenCalledTimes(1);
		expect(init).toHaveBeenCalledTimes(1);
		expect(mockedLoadFace).toHaveBeenCalledTimes(1);
		expect(session.backendMode).toBe("wasm");
		expect(session.faceTrackingMode).toBe("face_mesh");
		await session.dispose();
		// A second session loads both again, as before.
		const second = await createRppgSession(sessionOptions(importer));
		expect(importer).toHaveBeenCalledTimes(2);
		expect(init).toHaveBeenCalledTimes(2);
		expect(mockedLoadFace).toHaveBeenCalledTimes(2);
		await second.dispose();
	});

	test("after preload, the session fetches and instantiates nothing again and runs on what was preloaded", async () => {
		const { importer, init } = countingImporter();
		const landmarker = fakeLandmarker();
		mockedLoadFace.mockImplementationOnce(async () => landmarker);
		await preloadRppg({ wasmJsUrl: JS_URL, wasmBinaryUrl: BIN_URL, wasmImporter: importer });
		expect(importer).toHaveBeenCalledTimes(1);
		expect(importer).toHaveBeenCalledWith(JS_URL);
		expect(init).toHaveBeenCalledWith(BIN_URL);
		expect(mockedLoadFace).toHaveBeenCalledTimes(1);

		const session = await createRppgSession(sessionOptions(importer));
		expect(importer).toHaveBeenCalledTimes(1);
		expect(init).toHaveBeenCalledTimes(1);
		expect(mockedLoadFace).toHaveBeenCalledTimes(1);
		expect(session.backendMode).toBe("wasm");
		expect(session.faceTrackingMode).toBe("face_mesh");
		expect(mockedFaceSource.mock.calls[0][1]).toBe(landmarker);
		await session.dispose();
	});

	test("a session started while the preload is still loading waits for it instead of loading again", async () => {
		const { importer, init } = countingImporter();
		let finishFace: (v: ReturnType<typeof fakeLandmarker>) => void = () => {};
		mockedLoadFace.mockImplementationOnce(
			() => new Promise((resolve) => { finishFace = resolve as typeof finishFace; }),
		);
		void preloadRppg({ wasmJsUrl: JS_URL, wasmBinaryUrl: BIN_URL, wasmImporter: importer });
		const pending = createRppgSession(sessionOptions(importer));
		const landmarker = fakeLandmarker();
		finishFace(landmarker);
		const session = await pending;
		expect(importer).toHaveBeenCalledTimes(1);
		expect(init).toHaveBeenCalledTimes(1);
		expect(mockedLoadFace).toHaveBeenCalledTimes(1);
		expect(mockedFaceSource.mock.calls[0][1]).toBe(landmarker);
		await session.dispose();
	});

	test("calling preload more than once starts each load once", async () => {
		const { importer, init } = countingImporter();
		const opts = { wasmJsUrl: JS_URL, wasmBinaryUrl: BIN_URL, wasmImporter: importer };
		await Promise.all([preloadRppg(opts), preloadRppg(opts)]);
		await preloadRppg(opts);
		expect(importer).toHaveBeenCalledTimes(1);
		expect(init).toHaveBeenCalledTimes(1);
		expect(mockedLoadFace).toHaveBeenCalledTimes(1);
	});

	test("the engine serves every later session; the face model goes to one session, the next loads its own", async () => {
		const { importer, init } = countingImporter();
		await preloadRppg({ wasmJsUrl: JS_URL, wasmBinaryUrl: BIN_URL, wasmImporter: importer });
		const first = await createRppgSession(sessionOptions(importer));
		await first.dispose();
		const second = await createRppgSession(sessionOptions(importer));
		expect(importer).toHaveBeenCalledTimes(1);
		expect(init).toHaveBeenCalledTimes(1);
		expect(mockedLoadFace).toHaveBeenCalledTimes(2);
		expect(second.faceTrackingMode).toBe("face_mesh");
		await second.dispose();
	});

	test("a failed preload falls back to the session's own load", async () => {
		const { importer, init } = countingImporter();
		importer.mockImplementationOnce(() => Promise.reject(new TypeError("Failed to fetch")));
		mockedLoadFace.mockImplementationOnce(() => Promise.reject(new Error("model fetch failed")));
		await preloadRppg({ wasmJsUrl: JS_URL, wasmBinaryUrl: BIN_URL, wasmImporter: importer });
		const onError = jest.fn();
		const session = await createRppgSession({ ...sessionOptions(importer), onError });
		expect(importer).toHaveBeenCalledTimes(2);
		expect(init).toHaveBeenCalledTimes(1);
		expect(mockedLoadFace).toHaveBeenCalledTimes(2);
		expect(session.backendMode).toBe("wasm");
		expect(session.faceTrackingMode).toBe("face_mesh");
		expect(onError).not.toHaveBeenCalled();
		await session.dispose();
	});

	test("a session with other WASM options than the preload loads its own engine", async () => {
		const { importer, init } = countingImporter();
		await preloadRppg({ wasmJsUrl: "/other/rppg_wasm.js", wasmImporter: importer });
		const session = await createRppgSession(sessionOptions(importer));
		expect(importer.mock.calls.map(([url]) => url)).toEqual(["/other/rppg_wasm.js", JS_URL]);
		expect(init).toHaveBeenCalledTimes(2);
		await session.dispose();
	});

	test("faceMesh false preloads only the engine", async () => {
		const { importer } = countingImporter();
		await preloadRppg({ wasmJsUrl: JS_URL, wasmBinaryUrl: BIN_URL, wasmImporter: importer, faceMesh: false });
		expect(mockedLoadFace).not.toHaveBeenCalled();
		const session = await createRppgSession({ ...sessionOptions(importer), faceMesh: "off" });
		expect(mockedLoadFace).not.toHaveBeenCalled();
		expect(session.faceTrackingMode).toBe("video_frame");
		expect(importer).toHaveBeenCalledTimes(1);
		await session.dispose();
	});
});
