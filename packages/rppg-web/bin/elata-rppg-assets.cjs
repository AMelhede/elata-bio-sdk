#!/usr/bin/env node
// elata-rppg-assets <publicDir>
//
// Puts the face landmarker's files where the session loads them by default, the page's own origin
// at /elata-rppg/landmarker/ (DEFAULT_LANDMARKER_ASSET_BASE in src/mediapipeLoader.ts):
//   - vision_bundle.mjs, vision_bundle.cjs and wasm/ are copied from the app's own
//     node_modules/@mediapipe/tasks-vision (install it: npm i -D @mediapipe/tasks-vision@0.10.18);
//   - face_landmarker.task is downloaded from its publisher's URL at the app's build time and
//     checked against a pinned sha256, so this package carries no model weights.
// The WebGL-free face finder (used only in a browser with no WebGL) goes to /elata-rppg/nowebgl/
// (DEFAULT_NOWEBGL_ASSET_BASE in src/boxFinder.ts) when the app has onnxruntime-web installed
// (npm i -D onnxruntime-web@1.31.1): its three runtime files are copied from it, and
// ultraface-rfb-320.onnx is downloaded at the app's build time and checked against a pinned sha256.
// Without onnxruntime-web that folder is skipped with a log line; the landmarker is unaffected.
// Run it again at any time: files already in place with the right content are left alone and no
// request is made when a model is present with the pinned hash. Any mismatch fails with exit 1.
//
// CommonJS so the unit test (src/__tests__/landmarkerAssetsCli.test.ts) can load it.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

/** Must match DEFAULT_LANDMARKER_ASSET_BASE in src/mediapipeLoader.ts (a unit test checks it). */
const ASSET_SUBDIR = path.join("elata-rppg", "landmarker");
/** The tasks-vision version the loader is written for (GOOGLE_HOSTED_LANDMARKER pins the same). */
const TASKS_VISION_VERSION = "0.10.18";
const MODEL_FILE = "face_landmarker.task";
const MODEL_URL =
	"https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
/** sha256 of MODEL_URL, 3,758,596 bytes. */
const MODEL_SHA256 = "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff";
const BUNDLE_FILES = ["vision_bundle.mjs", "vision_bundle.cjs"];

/** Must match DEFAULT_NOWEBGL_ASSET_BASE and NOWEBGL_FILES in src/boxFinder.ts (a unit test checks it). */
const NOWEBGL_SUBDIR = path.join("elata-rppg", "nowebgl");
const ORT_VERSION = "1.31.1";
const ORT_FILES = ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"];
const BOX_MODEL_FILE = "ultraface-rfb-320.onnx";
const BOX_MODEL_URL =
	"https://media.githubusercontent.com/media/onnx/models/main/validated/vision/body_analysis/ultraface/models/version-RFB-320.onnx";
/** sha256 of BOX_MODEL_URL, 1,270,727 bytes (UltraFace RFB-320, MIT). */
const BOX_MODEL_SHA256 = "34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017";

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const sameFile = (a, b) => fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));

async function fetchDownload(url) {
	const res = await fetch(url);
	if (!res.ok) throw new Error(`download failed: ${url} answered ${res.status}`);
	return Buffer.from(await res.arrayBuffer());
}

/**
 * The installed @mediapipe/tasks-vision folder: the first node_modules/@mediapipe/tasks-vision from `fromDir` up to the
 * file system root, the folders Node searches for a package. Read from the file system, not through require.resolve, so
 * the answer does not depend on the runtime that loads this file (a test runner's resolver, NODE_PATH, global folders).
 */
function findTasksVision(fromDir) {
	let dir = path.resolve(fromDir);
	for (;;) {
		const pkg = path.join(dir, "node_modules", "@mediapipe", "tasks-vision");
		if (fs.existsSync(path.join(pkg, "package.json"))) {
			const { version } = JSON.parse(fs.readFileSync(path.join(pkg, "package.json"), "utf8"));
			if (version !== TASKS_VISION_VERSION) {
				throw new Error(
					`@mediapipe/tasks-vision ${version} is installed; this package loads ${TASKS_VISION_VERSION}: npm i -D @mediapipe/tasks-vision@${TASKS_VISION_VERSION}`,
				);
			}
			return fs.realpathSync(pkg);
		}
		const up = path.dirname(dir);
		if (up === dir) {
			throw new Error(
				`@mediapipe/tasks-vision is not installed; run: npm i -D @mediapipe/tasks-vision@${TASKS_VISION_VERSION}`,
			);
		}
		dir = up;
	}
}

/** The installed onnxruntime-web folder at ORT_VERSION, found as findTasksVision finds its package; null when none is installed or another version is. */
function findOrt(fromDir, log) {
	let dir = path.resolve(fromDir);
	for (;;) {
		const pkg = path.join(dir, "node_modules", "onnxruntime-web");
		if (fs.existsSync(path.join(pkg, "package.json"))) {
			const { version } = JSON.parse(fs.readFileSync(path.join(pkg, "package.json"), "utf8"));
			if (version !== ORT_VERSION) {
				log(`onnxruntime-web ${version} is installed; the no-WebGL face finder loads ${ORT_VERSION}: skipped (npm i -D onnxruntime-web@${ORT_VERSION})`);
				return null;
			}
			return fs.realpathSync(pkg);
		}
		const up = path.dirname(dir);
		if (up === dir) return null;
		dir = up;
	}
}

/** Copy, into <publicDir>/elata-rppg/nowebgl/, the runtime from onnxruntime-web and the pinned model. Null when onnxruntime-web is not installed. */
async function installNoWebglAssets(publicDir, options = {}) {
	const download = options.download ?? fetchDownload;
	const expected = options.expectedBoxSha256 ?? BOX_MODEL_SHA256;
	const log = options.log ?? (() => {});
	const src = findOrt(options.fromDir ?? process.cwd(), log);
	if (!src) {
		log(`optional no-WebGL face finder not added (the main face finder is set up and works in every browser with WebGL). To also cover browsers with no WebGL: npm i -D onnxruntime-web@${ORT_VERSION}, then run this command again`);
		return null;
	}
	const out = path.resolve(publicDir, NOWEBGL_SUBDIR);
	fs.mkdirSync(out, { recursive: true });
	const copied = [];
	for (const f of ORT_FILES) {
		const from = path.join(src, "dist", f);
		const to = path.join(out, f);
		if (!fs.existsSync(from)) throw new Error(`missing in onnxruntime-web: dist/${f}`);
		if (sameFile(from, to)) continue;
		fs.copyFileSync(from, to);
		copied.push(f);
	}
	const model = path.join(out, BOX_MODEL_FILE);
	let downloaded = false;
	if (!(fs.existsSync(model) && sha256(fs.readFileSync(model)) === expected)) {
		log(`downloading ${BOX_MODEL_URL}`);
		const buf = await download(BOX_MODEL_URL);
		const got = sha256(buf);
		if (got !== expected) {
			throw new Error(`${BOX_MODEL_FILE} sha256 mismatch: expected ${expected}, got ${got}; nothing written`);
		}
		const tmp = `${model}.${process.pid}.tmp`;
		fs.writeFileSync(tmp, buf);
		fs.renameSync(tmp, model);
		downloaded = true;
	}
	log(`no-WebGL face finder files ready in ${out} (${copied.length} copied, model ${downloaded ? "downloaded" : "already present"})`);
	return { dir: out, copied, downloaded };
}

/**
 * Copy the bundle and WASM and fetch the model into <publicDir>/elata-rppg/landmarker/.
 * Options (for tests): fromDir (where tasks-vision is resolved from, default cwd), download
 * (url => Promise<Buffer>), expectedSha256, log. Returns { dir, copied, downloaded }.
 */
async function installLandmarkerAssets(publicDir, options = {}) {
	if (!publicDir) throw new Error("usage: elata-rppg-assets <publicDir>");
	const download = options.download ?? fetchDownload;
	const expected = options.expectedSha256 ?? MODEL_SHA256;
	const log = options.log ?? (() => {});
	const out = path.resolve(publicDir, ASSET_SUBDIR);
	const src = findTasksVision(options.fromDir ?? process.cwd());
	fs.mkdirSync(path.join(out, "wasm"), { recursive: true });

	const copied = [];
	const wasmFiles = fs.readdirSync(path.join(src, "wasm")).map((f) => path.join("wasm", f));
	for (const rel of [...BUNDLE_FILES, ...wasmFiles]) {
		const from = path.join(src, rel);
		const to = path.join(out, rel);
		if (!fs.existsSync(from)) throw new Error(`missing in @mediapipe/tasks-vision: ${rel}`);
		if (sameFile(from, to)) continue;
		fs.copyFileSync(from, to);
		copied.push(rel);
	}

	const model = path.join(out, MODEL_FILE);
	let downloaded = false;
	if (!(fs.existsSync(model) && sha256(fs.readFileSync(model)) === expected)) {
		log(`downloading ${MODEL_URL}`);
		const buf = await download(MODEL_URL);
		const got = sha256(buf);
		if (got !== expected) {
			throw new Error(`${MODEL_FILE} sha256 mismatch: expected ${expected}, got ${got}; nothing written`);
		}
		const tmp = `${model}.${process.pid}.tmp`;
		fs.writeFileSync(tmp, buf);
		fs.renameSync(tmp, model);
		downloaded = true;
	}
	log(`landmarker files ready in ${out} (${copied.length} copied, model ${downloaded ? "downloaded" : "already present"})`);
	const nowebgl = await installNoWebglAssets(publicDir, options);
	return { dir: out, copied, downloaded, nowebgl };
}

module.exports = {
	installLandmarkerAssets,
	findTasksVision,
	ASSET_SUBDIR,
	MODEL_URL,
	MODEL_SHA256,
	MODEL_FILE,
	TASKS_VISION_VERSION,
	installNoWebglAssets,
	NOWEBGL_SUBDIR,
	ORT_VERSION,
	ORT_FILES,
	BOX_MODEL_FILE,
	BOX_MODEL_URL,
	BOX_MODEL_SHA256,
};

if (require.main === module) {
	installLandmarkerAssets(process.argv[2], { log: (m) => console.log(`elata-rppg-assets: ${m}`) }).catch((e) => {
		console.error(`elata-rppg-assets: FAILED: ${e.message}`);
		process.exit(1);
	});
}
