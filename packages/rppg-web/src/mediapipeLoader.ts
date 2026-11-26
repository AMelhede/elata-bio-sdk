// MediaPipe FaceLandmarker (tasks-vision) loader.
//
// FaceLandmarker emits face landmarks and blendshape coefficients. The package stays
// dependency-free: tasks-vision, its WASM and the model are fetched at runtime. By default they
// are fetched from the page's own origin (DEFAULT_LANDMARKER_ASSET_BASE), so no camera session
// contacts a third-party host. An app serves the files there, or passes `assetBase` (another
// same-origin folder) or explicit URLs. Loading from Google's hosts is an explicit opt-in:
// `loadFaceLandmarker(GOOGLE_HOSTED_LANDMARKER)`.
//
// You can disable face tracking entirely by setting
// `window.__ELATA_DISABLE_FACEMESH = true` on the page.

export type FaceLandmarkerPoint = { x: number; y: number; z?: number };

export type FaceLandmarkerResult = {
	faceLandmarks: FaceLandmarkerPoint[][];
	faceBlendshapes?: Array<{
		categories: Array<{ categoryName: string; score: number }>;
	}>;
};

/** Minimal surface of MediaPipe's FaceLandmarker used by the frame source (mockable in tests). */
export type FaceLandmarkerLike = {
	detectForVideo(
		image: HTMLVideoElement | HTMLCanvasElement,
		timestampMs: number,
	): FaceLandmarkerResult;
	close?: () => void;
};

export type LoadFaceLandmarkerOptions = {
	/**
	 * Folder holding vision_bundle.mjs, vision_bundle.cjs, wasm/ and face_landmarker.task. Resolved against the
	 * page's URL, so a path such as "/assets/landmarker" stays same-origin. Default DEFAULT_LANDMARKER_ASSET_BASE.
	 */
	assetBase?: string;
	/** Base URL for the tasks-vision ESM bundle (vision_bundle.mjs lives here). Default: `assetBase`. */
	visionCdnBase?: string;
	/** Base URL for the tasks-vision WASM fileset. Defaults to `${visionCdnBase}/wasm`. */
	wasmBase?: string;
	/** URL of the face_landmarker.task model asset. Default: `${assetBase}/face_landmarker.task`. */
	modelAssetPath?: string;
};

/** Where the landmarker's files are read from by default: a folder on the page's own origin. */
export const DEFAULT_LANDMARKER_ASSET_BASE = "/elata-rppg/landmarker";

/** The model's file name inside `assetBase`. */
export const LANDMARKER_MODEL_FILE = "face_landmarker.task";

/**
 * Opt-in only: the files from Google's hosts (jsDelivr for tasks-vision 0.10.18, Google Cloud Storage for the
 * model), as the package loaded them before. Pass it to loadFaceLandmarker or as the session's landmarker
 * options to accept those requests.
 */
export const GOOGLE_HOSTED_LANDMARKER: Readonly<LoadFaceLandmarkerOptions> = Object.freeze({
	visionCdnBase: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18",
	modelAssetPath:
		"https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
});

/** The three absolute URLs the landmarker loads from. */
export type LandmarkerAssets = { cdn: string; wasmBase: string; modelAssetPath: string };

/**
 * The URLs to load from: explicit options win, then `assetBase`, then DEFAULT_LANDMARKER_ASSET_BASE. Relative
 * paths are resolved against `pageUrl` (the page's location in a browser), so the result is absolute and also
 * works from a Blob worker, which has no base URL of its own.
 */
export function resolveLandmarkerAssets(
	options: LoadFaceLandmarkerOptions = {},
	pageUrl: string | undefined = typeof location !== "undefined" ? location.href : undefined,
): LandmarkerAssets {
	const abs = (u: string) => {
		try {
			return pageUrl ? new URL(u, pageUrl).href : u;
		} catch {
			return u;
		}
	};
	const trim = (u: string) => u.replace(/\/+$/, "");
	const base = trim(abs(options.assetBase ?? DEFAULT_LANDMARKER_ASSET_BASE));
	const cdn = trim(options.visionCdnBase ? abs(options.visionCdnBase) : base);
	const wasmBase = options.wasmBase ? abs(options.wasmBase) : `${cdn}/wasm`;
	const modelAssetPath = options.modelAssetPath
		? abs(options.modelAssetPath)
		: `${base}/${LANDMARKER_MODEL_FILE}`;
	return { cdn, wasmBase, modelAssetPath };
}

/**
 * The error when the face finder's bundle does not load: the files are not served at that URL (the first file
 * `npx elata-rppg-assets public` copies). Named FaceFinderAssetsError, with the URL, and read by that name in
 * rppgSession.ts, not instanceof, so an error from another copy of this loader is read the same way.
 */
function faceFinderAssetsError(url: string, cause: unknown): Error & { url: string; cause: unknown } {
	const why = cause instanceof Error ? cause.message : String(cause);
	return Object.assign(
		new Error(
			`Face finder files not found: ${url} did not load (${why}). Copy them into your public folder with \`npx elata-rppg-assets public\`, or point landmarkerAssets at the folder that holds them.`,
		),
		{ name: "FaceFinderAssetsError", url, cause },
	);
}

/**
 * Load a FaceLandmarker (with blendshape output), by default from the page's own origin. Returns null when
 * face tracking is disabled or unavailable so callers can fall back to the
 * plain video-frame source.
 */
export async function loadFaceLandmarker(
	options: LoadFaceLandmarkerOptions = {},
): Promise<FaceLandmarkerLike | null> {
	const win = window as any;
	if (win.__ELATA_DISABLE_FACEMESH) return null;

	const { cdn, wasmBase, modelAssetPath } = resolveLandmarkerAssets(options);

	// Runtime ESM import of the bundle. The dynamic URL keeps bundlers from
	// trying to resolve tasks-vision at build time (the package stays dep-free).
	let mod: any;
	try {
		mod = await import(
			/* @vite-ignore */ /* webpackIgnore: true */ `${cdn}/vision_bundle.mjs`
		);
	} catch (cause) {
		throw faceFinderAssetsError(`${cdn}/vision_bundle.mjs`, cause);
	}
	const FilesetResolver = mod.FilesetResolver;
	const FaceLandmarker = mod.FaceLandmarker;
	if (!FilesetResolver || !FaceLandmarker) return null;

	const fileset = await FilesetResolver.forVisionTasks(wasmBase);
	const landmarker = await FaceLandmarker.createFromOptions(fileset, {
		baseOptions: { modelAssetPath },
		runningMode: "VIDEO",
		numFaces: 1,
		outputFaceBlendshapes: true,
		outputFacialTransformationMatrixes: false,
	});
	return landmarker as FaceLandmarkerLike;
}

