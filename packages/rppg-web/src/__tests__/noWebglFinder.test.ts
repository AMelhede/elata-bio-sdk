// Known answers for the face finder a session starts with (faceMesh "auto"):
// - no WebGL: the box finder, the landmarker never loaded;
// - WebGL present: exactly the landmarker path as before, the box finder never loaded;
// - no WebGL and the box finder fails to load: the landmarker as before, an error saying why, and the guide input's
//   noFaceFinder, so the line tells the person this browser cannot track a face, never "No face in view".
const probe = { webgl: true, canvas2d: true };
jest.mock("../webglProbe", () => {
	const actual = jest.requireActual("../webglProbe");
	return { ...actual, probeWebgl: jest.fn(() => ({ ...probe })) };
});
const boxFinder = { detectForVideo: jest.fn(() => ({ faceLandmarks: [] })), close: jest.fn() };
jest.mock("../boxFinder", () => ({
	loadBoxFinder: jest.fn(async () => boxFinder),
}));
const landmarker = { detectForVideo: jest.fn(() => ({ faceLandmarks: [] })) };
jest.mock("../mediapipeLoader", () => ({
	loadFaceLandmarker: jest.fn(async () => landmarker),
}));
jest.mock("../videoPlayback", () => ({
	ensureVideoPlaying: jest.fn(async () => undefined),
}));
jest.mock("../wasmBackend", () => ({
	loadWasmBackend: jest.fn(async () => ({
		newPipeline: () => ({ push_sample: jest.fn(), get_metrics: jest.fn(() => ({ bpm: 72, confidence: 0.8, signal_quality: 0.7 })), free: jest.fn() }),
	})),
	createUnavailableBackend: jest.fn(() => ({
		newPipeline: () => ({ push_sample: jest.fn(), get_metrics: jest.fn(() => ({ bpm: null, confidence: 0, signal_quality: 0 })), free: jest.fn() }),
	})),
}));
jest.mock("../mediaPipeFaceFrameSource", () => ({
	MediaPipeFaceFrameSource: jest.fn().mockImplementation(function MediaPipeFaceFrameSource(this: any) {
		this.onFrame = null;
		this.asyncFinder = null;
		this.start = jest.fn(async () => {});
		this.stop = jest.fn(async () => {});
	}),
}));
jest.mock("../mediaPipeFrameSource", () => ({
	MediaPipeFrameSource: jest.fn().mockImplementation(function MediaPipeFrameSource(this: any) {
		this.onFrame = null;
		this.start = jest.fn(async () => {});
		this.stop = jest.fn(async () => {});
	}),
}));
jest.mock("../demoRunner", () => ({
	DemoRunner: jest.fn().mockImplementation(function DemoRunner(this: any) {
		this.start = jest.fn(async () => {});
		this.stop = jest.fn(async () => {});
		this.getDiagnostics = jest.fn(() => ({ lastDropReason: "no_face", lastRoiSource: null }));
		this.faceAbsentMs = () => 5000;
	}),
}));

import { loadBoxFinder } from "../boxFinder";
import { loadFaceLandmarker } from "../mediapipeLoader";
import { MediaPipeFaceFrameSource } from "../mediaPipeFaceFrameSource";
import { ADVICE_TEXT, PulseGuide, adviceFor } from "../pulseGuide";
import { createRppgSession } from "../rppgSession";

const mockedBox = loadBoxFinder as jest.MockedFunction<typeof loadBoxFinder>;
const mockedLandmarker = loadFaceLandmarker as jest.MockedFunction<typeof loadFaceLandmarker>;
const mockedFaceSource = MediaPipeFaceFrameSource as unknown as jest.Mock;

// An iPad: a kind that resolves its own rule set on either finder path.
const IPAD = "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const make = (o: Record<string, unknown> = {}) =>
	createRppgSession({ video: document.createElement("video"), faceMesh: "auto", autoStart: false, device: { userAgent: IPAD }, ...o });

beforeEach(() => {
	jest.clearAllMocks();
	probe.webgl = true;
	probe.canvas2d = true;
});

describe("the face finder by WebGL", () => {
	it("no WebGL: the box finder from the default same-origin folder, the landmarker never loaded", async () => {
		probe.webgl = false;
		const s = await make();
		expect(mockedBox).toHaveBeenCalledTimes(1);
		expect(mockedBox.mock.calls[0][0]).toBeUndefined();
		expect(mockedLandmarker).not.toHaveBeenCalled();
		expect(mockedFaceSource.mock.calls[0][1]).toBe(boxFinder);
		expect(s.faceTrackingMode).toBe("face_mesh");
		expect(s.lastError).toBeNull();
		expect(s.getGuideInput(1000).noFaceFinder).toBeUndefined();
		const other = await make({ noWebglAssets: { assetBase: "/static/nw" } });
		expect(mockedBox.mock.calls[1][0]).toEqual({ assetBase: "/static/nw" });
		await s.dispose();
		await other.dispose();
	});

	it("WebGL present: the landmarker path unchanged, the box finder never loaded", async () => {
		const s = await make();
		expect(mockedBox).not.toHaveBeenCalled();
		expect(mockedLandmarker).toHaveBeenCalledTimes(1);
		expect(mockedFaceSource.mock.calls[0][1]).toBe(landmarker);
		expect(s.lastError).toBeNull();
		expect(s.state.status).toBe("running");
		expect(s.getGuideInput(1000).noFaceFinder).toBeUndefined();
		await s.dispose();
	});

	it("no WebGL and no 2d canvas: nothing can run the box finder, the landmarker path as before", async () => {
		probe.webgl = false;
		probe.canvas2d = false;
		const s = await make();
		expect(mockedBox).not.toHaveBeenCalled();
		expect(mockedLandmarker).toHaveBeenCalledTimes(1);
		await s.dispose();
	});

	it("no WebGL and the box finder fails to load: the no-face-finder signal, not a no-face line", async () => {
		probe.webgl = false;
		mockedBox.mockRejectedValueOnce(new Error("404 ort.wasm.min.mjs"));
		const onError = jest.fn();
		const s = await make({ onError });
		expect(mockedLandmarker).toHaveBeenCalledTimes(1);
		expect(s.lastError?.code).toBe("face_mesh_init_failed");
		expect(s.lastError?.stage).toBe("face_mesh");
		expect(s.lastError?.message).toMatch(/No WebGL here.*404 ort\.wasm\.min\.mjs/);
		expect(onError).toHaveBeenCalledTimes(1);
		expect([s.state.status, s.state.terminal]).toEqual(["degraded", false]);
		const input = s.getGuideInput(1000);
		expect(input.noFaceFinder).toBe(true);
		expect(input.faceFound).toBe(false);
		const lit = { ...input, light: { face: 0.4, centre: 0.4, room: 0.4 } };
		expect(adviceFor({ ...lit, hasNumber: false })).toBe("no_face_finder");
		const guide = new PulseGuide();
		let g = guide.next(0, lit, false);
		for (let t = 500; t <= 5000; t += 500) g = guide.next(t, lit, false);
		expect(g.advice).toBe("no_face_finder");
		expect(g.text).toBe(ADVICE_TEXT.no_face_finder);
		expect(g.text).toMatch(/Use a different browser to get a reading/);
		expect(g.text).not.toBe(ADVICE_TEXT.no_face);
		await s.dispose();
	});
});

// The small-face zoom wraps only a finder that answers for the picture it is handed (zoomFinder.ts, review of candidate G2,
// blocker 1): the SDK's own landmarker. The no-WebGL box finder answers late (an earlier call's picture), so the zoom stays off
// for it whatever the option says; an app's own faceMesh object is zoomed only when the app asks.
describe("the small-face zoom by finder", () => {
	const zoomOf = () => mockedFaceSource.mock.instances[0].smallFaceZoom;
	it.each([
		["no WebGL: the box finder, zoom off", false, {}, false],
		["no WebGL, smallFaceZoom true: still off (the box finder answers late)", false, { smallFaceZoom: true }, false],
		["WebGL: the SDK's landmarker, zoom on", true, {}, true],
		["WebGL, smallFaceZoom false: off", true, { smallFaceZoom: false }, false],
		["an app's own faceMesh object: off unless asked", true, { faceMesh: { detectForVideo: () => ({ faceLandmarks: [] }) } }, false],
		["an app's own faceMesh object with smallFaceZoom true: on", true, { faceMesh: { detectForVideo: () => ({ faceLandmarks: [] }) }, smallFaceZoom: true }, true],
	])("%s", async (_name, webgl, opts, want) => {
		probe.webgl = webgl as boolean;
		const s = await make(opts as Record<string, unknown>);
		expect(mockedFaceSource).toHaveBeenCalledTimes(1);
		expect(zoomOf()).toBe(want);
		await s.dispose();
	});
});
