// Known answers for a session whose face finder files are not served (`npx elata-rppg-assets public` not run):
// - pulse check on: onError fires once with code no_face_finder_assets, its message names the command, and
//   normalizeRppgError gives the same code; getState() reads degraded at startup as before;
// - pulse check off: the error stays face_mesh_init_failed (the centre box still gives a rate there);
// - the files load but the face finder fails for another reason: face_mesh_init_failed as before.
// The real loader runs here: its import of vision_bundle.mjs fails in jsdom the way a missing file fails in a browser.
const probe = { webgl: true, canvas2d: true };
jest.mock("../webglProbe", () => {
	const actual = jest.requireActual("../webglProbe");
	return { ...actual, probeWebgl: jest.fn(() => ({ ...probe })) };
});
jest.mock("../videoPlayback", () => ({
	ensureVideoPlaying: jest.fn(async () => undefined),
}));
jest.mock("../wasmBackend", () => ({
	loadWasmBackend: jest.fn(async () => ({
		newPipeline: () => ({ push_sample: jest.fn(), get_metrics: jest.fn(() => ({ bpm: null, confidence: 0, signal_quality: 0 })), free: jest.fn() }),
	})),
	createUnavailableBackend: jest.fn(),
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
		this.getDiagnostics = jest.fn(() => ({ lastDropReason: null, lastRoiSource: null }));
		this.faceAbsentMs = () => 0;
	}),
}));

declare const require: (id: string) => any;
import { loadFaceLandmarker } from "../mediapipeLoader";
import { normalizeRppgError } from "../rppgErrors";
import { createRppgSession, type RppgSessionError } from "../rppgSession";

const COMMAND = "npx elata-rppg-assets public";

async function sessionWith(extra: Record<string, unknown>) {
	const errors: RppgSessionError[] = [];
	const session = await createRppgSession({
		video: document.createElement("video"),
		landmarkerAssets: { assetBase: "/nowhere/landmarker" },
		onError: (e) => errors.push(e),
		autoStart: false,
		rememberRate: false,
		...extra,
	});
	return { session, errors };
}

describe("face finder files not served", () => {
	it("the loader says which file did not load and names the command", async () => {
		const e = await loadFaceLandmarker({ assetBase: "/nowhere/landmarker" }).catch((x) => x);
		expect(e).toBeInstanceOf(Error);
		expect(e.name).toBe("FaceFinderAssetsError");
		expect(e.url).toContain("/nowhere/landmarker/vision_bundle.mjs");
		expect(e.message).toContain(COMMAND);
	});

	it("pulse check on: onError fires once with no_face_finder_assets naming the command", async () => {
		const { session, errors } = await sessionWith({});
		expect(session.faceTrackingMode).toBe("video_frame");
		expect(errors).toHaveLength(1);
		expect(errors[0].code).toBe("no_face_finder_assets");
		expect(errors[0].stage).toBe("face_mesh");
		expect(errors[0].message).toContain(COMMAND);
		const n = normalizeRppgError(errors[0], session.getDiagnostics());
		expect(n?.code).toBe("no_face_finder_assets");
		expect(n?.message).toContain(COMMAND);
		expect(n?.guidance).toContain(COMMAND);
		expect(n?.phase).toBe("startup");
		expect(session.getState()).toMatchObject({ status: "degraded", phase: "startup", terminal: false, errorCode: "no_face_finder_assets" });
		await session.dispose();
	});

	it("pulse check off: face_mesh_init_failed as before", async () => {
		const { session, errors } = await sessionWith({ pulseCheck: false });
		expect(errors).toHaveLength(1);
		expect(errors[0].code).toBe("face_mesh_init_failed");
		expect(normalizeRppgError(errors[0])?.code).toBe("face_tracking_init_failed");
		await session.dispose();
	});

	it("files served but the face finder fails for another reason: face_mesh_init_failed as before", async () => {
		const loader = require("../mediapipeLoader") as typeof import("../mediapipeLoader");
		const spy = jest.spyOn(loader, "loadFaceLandmarker").mockRejectedValueOnce(new TypeError("dbg is not a function"));
		const { session, errors } = await sessionWith({});
		expect(spy).toHaveBeenCalledTimes(1);
		expect(errors).toHaveLength(1);
		expect(errors[0].code).toBe("face_mesh_init_failed");
		expect(errors[0].message).toBe("dbg is not a function");
		spy.mockRestore();
		await session.dispose();
	});
});
