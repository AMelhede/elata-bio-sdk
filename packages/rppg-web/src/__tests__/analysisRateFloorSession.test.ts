jest.mock("../mediapipeLoader", () => ({
	loadFaceLandmarker: jest.fn(async () => null),
}));

jest.mock("../videoPlayback", () => ({
	ensureVideoPlaying: jest.fn(async () => undefined),
}));

jest.mock("../wasmBackend", () => ({
	loadWasmBackend: jest.fn(async () => ({
		newPipeline: () => ({
			push_sample: jest.fn(),
			get_metrics: jest.fn(() => ({ bpm: 72, confidence: 0.8, signal_quality: 0.7 })),
			free: jest.fn(),
		}),
	})),
	createUnavailableBackend: jest.fn(() => ({
		newPipeline: () => ({
			push_sample: jest.fn(),
			get_metrics: jest.fn(() => ({ bpm: null, confidence: 0, signal_quality: 0 })),
			free: jest.fn(),
		}),
	})),
}));

const record = { fps: 9, keep_shift: 0.02, hold_ms: 1500, held_frames: 120, finder_runs: 14, kept_finds: 9, finder_ms_median: 267, camera_frame_ms: 66.7, unheld_fps: 3, max_age_ms: 1999 };
jest.mock("../mediaPipeFaceFrameSource", () => ({
	...jest.requireActual("../mediaPipeFaceFrameSource"),
	MediaPipeFaceFrameSource: jest.fn().mockImplementation(function MediaPipeFaceFrameSource(this: any) {
		this.onFrame = null;
		this.asyncFinder = null;
		this.rateFloor = null;
		this.rateFloorRecord = () => (this.rateFloor ? record : null);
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
		this.getDiagnostics = jest.fn(() => ({}));
	}),
}));

import { ANALYSIS_RATE_FLOOR_FPS, FACE_HOLD_KEEP_SHIFT, FACE_HOLD_MAX_MS, MediaPipeFaceFrameSource } from "../mediaPipeFaceFrameSource";
import { createRppgSession, resolveAnalysisRateFloor } from "../rppgSession";

// Session option analysisRateFloor (2026-11-12): the session hands the floor to its face frame source and gives the
// source's record back (a saved file's device.rate_floor). Without the option the source is as it was. The law itself
// is analysisRateFloor.test.ts.

const faceMesh = { detectForVideo: () => ({ faceLandmarks: [] }) } as any;
const source = () => {
	const all = (MediaPipeFaceFrameSource as unknown as jest.Mock).mock.instances as any[];
	return all[all.length - 1];
};
const ON = { fps: ANALYSIS_RATE_FLOOR_FPS, keepShift: FACE_HOLD_KEEP_SHIFT, holdMs: FACE_HOLD_MAX_MS };

describe("createRppgSession analysisRateFloor", () => {
	beforeEach(() => jest.clearAllMocks());

	test("off unless set: the source gets no floor and the session has no record", async () => {
		const s = await createRppgSession({ video: document.createElement("video"), faceMesh, autoStart: false });
		expect(source().rateFloor).toBeNull();
		expect(s.getRateFloor()).toBeNull();
		const off = await createRppgSession({ video: document.createElement("video"), faceMesh, autoStart: false, analysisRateFloor: false });
		expect(source().rateFloor).toBeNull();
		expect(off.getRateFloor()).toBeNull();
	});

	test("true: the source holds the face at 9 frames a second, a 2% keep shift, 1.5 s at most; the record comes back", async () => {
		const s = await createRppgSession({ video: document.createElement("video"), faceMesh, autoStart: false, analysisRateFloor: true });
		expect(source().rateFloor).toEqual(ON);
		expect(s.getRateFloor()).toEqual(record);
	});

	test("a number is the floor; an object sets each part and leaves the rest at its default", async () => {
		await createRppgSession({ video: document.createElement("video"), faceMesh, autoStart: false, analysisRateFloor: 12 });
		expect(source().rateFloor).toEqual({ ...ON, fps: 12 });
		await createRppgSession({ video: document.createElement("video"), faceMesh, autoStart: false, analysisRateFloor: { keepShift: 0, holdMs: 1000 } });
		expect(source().rateFloor).toEqual({ fps: 9, keepShift: 0, holdMs: 1000 });
	});

	test("without a face finder (the plain frame source) the option does nothing and the record is null", async () => {
		const s = await createRppgSession({ video: document.createElement("video"), faceMesh: null as any, autoStart: false, analysisRateFloor: true });
		expect(s.getRateFloor()).toBeNull();
	});

	test("resolveAnalysisRateFloor: off for unset, false and values that are no floor", () => {
		expect(resolveAnalysisRateFloor(undefined)).toBeNull();
		expect(resolveAnalysisRateFloor(false)).toBeNull();
		expect(resolveAnalysisRateFloor(0)).toBeNull();
		expect(resolveAnalysisRateFloor(Number.NaN)).toBeNull();
		expect(resolveAnalysisRateFloor({ holdMs: 0 })).toBeNull();
		expect(resolveAnalysisRateFloor({ keepShift: -1 })).toBeNull();
		expect(resolveAnalysisRateFloor(true)).toEqual(ON);
		expect(resolveAnalysisRateFloor({})).toEqual(ON);
	});
});
