// A host whose WASM engine does not load: the client's start() rejects with code failed and the loader's reason, the
// camera closes, and no reading is sent. Before, the session fell back to an engine that reads nothing, start()
// resolved and every reading said "measuring". The real createRppgSession runs here, with a wasmImporter that fails
// the way a browser does when the glue file is not served.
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

import { connect } from "../client";
import { createRppgHost } from "../host";
import type { Reading } from "../protocol";
import { createRppgSession } from "../rppgSession";
import type { WasmModule } from "../wasmBackend";

beforeAll(() => {
	Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: () => Promise.resolve() });
});

function fakeStream() {
	const track = { readyState: "live", stop: jest.fn(), kind: "video" };
	return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream };
}

describe("host, WASM engine not served", () => {
	it("start() rejects with code failed and the loader's reason; the camera closes", async () => {
		const mount = document.createElement("div");
		document.body.append(mount);
		const cam = fakeStream();
		const importer = jest.fn((url: string): Promise<WasmModule> =>
			Promise.reject(new TypeError(`Failed to fetch dynamically imported module: ${url}`)),
		);
		const host = createRppgHost({
			mount,
			openCamera: async () => cam.stream,
			assets: { wasmJsUrl: "/wrong/rppg_wasm.js" },
			createSession: (o) => createRppgSession({ ...o, faceMesh: "off", rememberRate: false, wasmImporter: importer }),
		});
		const c = await connect({ inline: host });
		const got: Reading[] = [];
		c.subscribe("heart_rate", (r) => got.push(r));
		const e = await c.start().catch((x) => x);
		expect(e?.code).toBe("failed");
		expect(String(e?.message)).toContain("Unable to load rPPG WASM backend");
		expect(String(e?.message)).toContain("/wrong/rppg_wasm.js");
		expect(importer).toHaveBeenCalledWith("/wrong/rppg_wasm.js");
		expect(cam.track.stop).toHaveBeenCalled();
		expect(host.cameraOpen()).toBe(false);
		expect(got).toEqual([]);
		await host.stop();
	});
});
