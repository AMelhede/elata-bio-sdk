#!/usr/bin/env node
// elata-rppg-assets <publicDir>
//
// Puts the face landmarker's files where the session loads them by default, the page's own origin
// at /elata-rppg/landmarker/ (DEFAULT_LANDMARKER_ASSET_BASE in src/mediapipeLoader.ts):
//   - vision_bundle.mjs, vision_bundle.cjs and wasm/ are copied from the app's own
//     node_modules/@mediapipe/tasks-vision (install it: npm i -D @mediapipe/tasks-vision@0.10.18);
//   - face_landmarker.task is downloaded from its publisher's URL at the app's build time and
//     checked against a pinned sha256, so this package carries no model weights.
// Run it again at any time: files already in place with the right content are left alone and no
// request is made when the model is present with the pinned hash. Any mismatch fails with exit 1.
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
	return { dir: out, copied, downloaded };
}

module.exports = {
	installLandmarkerAssets,
	findTasksVision,
	ASSET_SUBDIR,
	MODEL_URL,
	MODEL_SHA256,
	MODEL_FILE,
	TASKS_VISION_VERSION,
};

if (require.main === module) {
	installLandmarkerAssets(process.argv[2], { log: (m) => console.log(`elata-rppg-assets: ${m}`) }).catch((e) => {
		console.error(`elata-rppg-assets: FAILED: ${e.message}`);
		process.exit(1);
	});
}
