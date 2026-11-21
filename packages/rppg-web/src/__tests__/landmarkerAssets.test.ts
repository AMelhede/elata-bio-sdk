import {
	DEFAULT_LANDMARKER_ASSET_BASE,
	GOOGLE_HOSTED_LANDMARKER,
	resolveLandmarkerAssets,
} from "../mediapipeLoader";

// Jest provides require and __dirname; this package's tests carry no Node type declarations.
declare const require: (id: string) => any;
declare const __dirname: string;
const fs = require("fs") as { readFileSync: (p: string, enc: string) => string; readdirSync: (p: string) => string[] };
const path = require("path") as { join: (...p: string[]) => string };

// The face landmarker's bundle, WASM and model load from the page's own origin unless the app opts in to
// another host, so a camera session contacts no third party by default.
const PAGE = "https://app.example/heart/index.html";
const host = (u: string) => new URL(u).host;

describe("landmarker assets", () => {
	it("default to the page's own origin for the bundle, the WASM and the model", () => {
		const a = resolveLandmarkerAssets({}, PAGE);
		expect(a.cdn).toBe(`https://app.example${DEFAULT_LANDMARKER_ASSET_BASE}`);
		expect(a.wasmBase).toBe(`https://app.example${DEFAULT_LANDMARKER_ASSET_BASE}/wasm`);
		expect(a.modelAssetPath).toBe(`https://app.example${DEFAULT_LANDMARKER_ASSET_BASE}/face_landmarker.task`);
		for (const u of Object.values(a)) expect(host(u)).toBe("app.example");
	});

	it("take another same-origin folder from assetBase, relative or rooted", () => {
		expect(resolveLandmarkerAssets({ assetBase: "/static/lm/" }, PAGE).modelAssetPath).toBe(
			"https://app.example/static/lm/face_landmarker.task",
		);
		expect(resolveLandmarkerAssets({ assetBase: "lm" }, PAGE).cdn).toBe("https://app.example/heart/lm");
	});

	it("reach Google's hosts only on the explicit opt-in", () => {
		const a = resolveLandmarkerAssets(GOOGLE_HOSTED_LANDMARKER, PAGE);
		expect(host(a.cdn)).toBe("cdn.jsdelivr.net");
		expect(host(a.wasmBase)).toBe("cdn.jsdelivr.net");
		expect(host(a.modelAssetPath)).toBe("storage.googleapis.com");
	});

	it("keep explicit URLs as given", () => {
		const a = resolveLandmarkerAssets(
			{ visionCdnBase: "https://cdn.example/tv", wasmBase: "https://cdn.example/w", modelAssetPath: "https://m.example/f.task" },
			PAGE,
		);
		expect(a).toEqual({ cdn: "https://cdn.example/tv", wasmBase: "https://cdn.example/w", modelAssetPath: "https://m.example/f.task" });
	});

	it("name no Google host in any shipped source outside the opt-in constant", () => {
		const src = path.join(__dirname, "..");
		const hits = fs
			.readdirSync(src)
			.filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
			.flatMap((f) =>
				fs
					.readFileSync(path.join(src, f), "utf8")
					.split("\n")
					.filter((l) => /storage\.googleapis\.com|cdn\.jsdelivr\.net/.test(l))
					.map((l) => `${f}: ${l.trim()}`),
			);
		expect(hits.every((h) => h.startsWith("mediapipeLoader.ts:"))).toBe(true);
		expect(hits.length).toBe(2);
	});
});
