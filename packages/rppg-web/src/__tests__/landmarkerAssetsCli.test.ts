import { DEFAULT_LANDMARKER_ASSET_BASE, GOOGLE_HOSTED_LANDMARKER, LANDMARKER_MODEL_FILE } from "../mediapipeLoader";
import { DEFAULT_NOWEBGL_ASSET_BASE, NOWEBGL_FILES } from "../boxFinder";

// The asset installer (bin/elata-rppg-assets.cjs) puts the landmarker's files where the session loads
// them by default. No real network here: the downloader is a stub.

// Jest provides require and __dirname; this package's tests carry no Node type declarations.
declare const require: (id: string) => any;
declare const __dirname: string;
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { Buffer } = require("buffer");
const cli = require("../../bin/elata-rppg-assets.cjs");

const sha = (b: any) => crypto.createHash("sha256").update(b).digest("hex");
const MODEL = Buffer.from("stub model bytes");

function fakeApp(version = "0.10.18"): string {
	const app = fs.mkdtempSync(path.join(os.tmpdir(), "rppg-assets-"));
	const pkg = path.join(app, "node_modules", "@mediapipe", "tasks-vision");
	fs.mkdirSync(path.join(pkg, "wasm"), { recursive: true });
	// Same shape as the real package: its exports map hides package.json.
	fs.writeFileSync(
		path.join(pkg, "package.json"),
		JSON.stringify({ name: "@mediapipe/tasks-vision", version, main: "vision_bundle.cjs", exports: { require: "./vision_bundle.cjs", default: "./vision_bundle.mjs" } }),
	);
	fs.writeFileSync(path.join(pkg, "vision_bundle.mjs"), "export {}");
	fs.writeFileSync(path.join(pkg, "vision_bundle.cjs"), "module.exports = {}");
	fs.writeFileSync(path.join(pkg, "wasm", "vision_wasm_internal.js"), "//");
	fs.writeFileSync(path.join(pkg, "wasm", "vision_wasm_internal.wasm"), "wasm");
	return app;
}

describe("elata-rppg-assets", () => {
	it("stays in sync with the loader's default folder, model name, model URL and tasks-vision version", () => {
		expect(`/${cli.ASSET_SUBDIR.split(path.sep).join("/")}`).toBe(DEFAULT_LANDMARKER_ASSET_BASE);
		expect(cli.MODEL_FILE).toBe(LANDMARKER_MODEL_FILE);
		expect(cli.MODEL_URL).toBe(GOOGLE_HOSTED_LANDMARKER.modelAssetPath);
		expect(GOOGLE_HOSTED_LANDMARKER.visionCdnBase).toContain(`@${cli.TASKS_VISION_VERSION}`);
		expect(cli.MODEL_SHA256).toMatch(/^[0-9a-f]{64}$/);
	});

	it("copies the bundle and WASM, downloads the model once, and makes no request on a second run", async () => {
		const app = fakeApp();
		const download = jest.fn(async () => MODEL);
		const opts = { fromDir: app, download, expectedSha256: sha(MODEL) };
		const first = await cli.installLandmarkerAssets(path.join(app, "public"), opts);
		const dir = path.join(app, "public", "elata-rppg", "landmarker");
		expect(first.dir).toBe(dir);
		expect(first.downloaded).toBe(true);
		expect(download).toHaveBeenCalledWith(cli.MODEL_URL);
		for (const f of ["vision_bundle.mjs", "vision_bundle.cjs", "wasm/vision_wasm_internal.js", "wasm/vision_wasm_internal.wasm"]) {
			expect(fs.existsSync(path.join(dir, f))).toBe(true);
		}
		expect(fs.readFileSync(path.join(dir, "face_landmarker.task")).equals(MODEL)).toBe(true);

		const second = await cli.installLandmarkerAssets(path.join(app, "public"), opts);
		expect(second.downloaded).toBe(false);
		expect(second.copied).toEqual([]);
		expect(download).toHaveBeenCalledTimes(1);
	});

	it("replaces a model file with the wrong hash", async () => {
		const app = fakeApp();
		const dir = path.join(app, "public", "elata-rppg", "landmarker");
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, "face_landmarker.task"), "old");
		const r = await cli.installLandmarkerAssets(path.join(app, "public"), { fromDir: app, download: async () => MODEL, expectedSha256: sha(MODEL) });
		expect(r.downloaded).toBe(true);
		expect(fs.readFileSync(path.join(dir, "face_landmarker.task")).equals(MODEL)).toBe(true);
	});

	it("fails loudly on a hash mismatch and writes no model", async () => {
		const app = fakeApp();
		await expect(
			cli.installLandmarkerAssets(path.join(app, "public"), { fromDir: app, download: async () => Buffer.from("tampered") }),
		).rejects.toThrow(/sha256 mismatch/);
		expect(fs.existsSync(path.join(app, "public", "elata-rppg", "landmarker", "face_landmarker.task"))).toBe(false);
	});

	it("fails with the install line when tasks-vision is missing or another version", async () => {
		const empty = fs.mkdtempSync(path.join(os.tmpdir(), "rppg-assets-"));
		const download = jest.fn(async () => MODEL);
		await expect(cli.installLandmarkerAssets(path.join(empty, "public"), { fromDir: empty, download })).rejects.toThrow(
			/npm i -D @mediapipe\/tasks-vision@0\.10\.18/,
		);
		const old = fakeApp("0.10.14");
		await expect(cli.installLandmarkerAssets(path.join(old, "public"), { fromDir: old, download })).rejects.toThrow(/0\.10\.14 is installed/);
		expect(download).not.toHaveBeenCalled();
	});

	it("the no-WebGL folder stays in sync with the finder's default folder and file names", () => {
		expect(`/${cli.NOWEBGL_SUBDIR.split(path.sep).join("/")}`).toBe(DEFAULT_NOWEBGL_ASSET_BASE);
		expect([...cli.ORT_FILES, cli.BOX_MODEL_FILE]).toEqual([...NOWEBGL_FILES]);
		expect(cli.BOX_MODEL_SHA256).toMatch(/^[0-9a-f]{64}$/);
	});

	it("without onnxruntime-web the no-WebGL folder is skipped and nothing is fetched for it", async () => {
		const app = fakeApp();
		const download = jest.fn(async () => MODEL);
		const r = await cli.installLandmarkerAssets(path.join(app, "public"), { fromDir: app, download, expectedSha256: sha(MODEL) });
		expect(r.nowebgl).toBeNull();
		expect(download).toHaveBeenCalledTimes(1);
		expect(download).toHaveBeenCalledWith(cli.MODEL_URL);
		expect(fs.existsSync(path.join(app, "public", "elata-rppg", "nowebgl"))).toBe(false);
	});

	it("with onnxruntime-web the runtime is copied and the box model fetched once, checked by its hash", async () => {
		const app = fakeApp();
		const ort = path.join(app, "node_modules", "onnxruntime-web");
		fs.mkdirSync(path.join(ort, "dist"), { recursive: true });
		fs.writeFileSync(path.join(ort, "package.json"), JSON.stringify({ name: "onnxruntime-web", version: cli.ORT_VERSION }));
		for (const f of cli.ORT_FILES) fs.writeFileSync(path.join(ort, "dist", f), `stub ${f}`);
		const BOX = Buffer.from("stub box model");
		const download = jest.fn(async (url: string) => (url === cli.BOX_MODEL_URL ? BOX : MODEL));
		const opts = { fromDir: app, download, expectedSha256: sha(MODEL), expectedBoxSha256: sha(BOX) };
		const first = await cli.installLandmarkerAssets(path.join(app, "public"), opts);
		const dir = path.join(app, "public", "elata-rppg", "nowebgl");
		expect(first.nowebgl.dir).toBe(dir);
		expect(first.nowebgl.copied).toEqual(cli.ORT_FILES);
		expect(first.nowebgl.downloaded).toBe(true);
		expect(fs.readFileSync(path.join(dir, cli.BOX_MODEL_FILE)).equals(BOX)).toBe(true);
		const second = await cli.installLandmarkerAssets(path.join(app, "public"), opts);
		expect(second.nowebgl.copied).toEqual([]);
		expect(second.nowebgl.downloaded).toBe(false);
		expect(download).toHaveBeenCalledTimes(2);
		await expect(
			cli.installNoWebglAssets(path.join(app, "other"), { fromDir: app, download: async () => Buffer.from("tampered") }),
		).rejects.toThrow(/sha256 mismatch/);
		expect(fs.existsSync(path.join(app, "other", "elata-rppg", "nowebgl", cli.BOX_MODEL_FILE))).toBe(false);
	});

	it("needs a public folder", async () => {
		await expect(cli.installLandmarkerAssets(undefined)).rejects.toThrow(/usage/);
	});
});
