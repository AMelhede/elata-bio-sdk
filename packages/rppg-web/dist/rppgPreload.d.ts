/**
 * Preload: start loading the rPPG engine (WASM) and the face model before there is a camera stream, so the session an
 * app creates after the camera plays does not wait for them. createRppgSession uses what preloadRppg started: the engine
 * is shared by every later session with the same loader options, the face model is handed to the next session that
 * finds faces with `faceMesh: "auto"` (each session keeps its own face model, as without preload). Without a call to
 * preloadRppg, createRppgSession loads both itself, exactly as before. A preload that fails is forgotten and the
 * session loads again on its own, so a failed preload never costs more than the load it replaced.
 *
 * Nothing about frames: no frame is read or kept before the session starts.
 */
import { type FaceLandmarkerLike } from "./mediapipeLoader.js";
import { type Backend, type WasmImporter } from "./wasmBackend.js";
export type PreloadRppgOptions = {
    /** The same `wasmJsUrl` the app passes to createRppgSession (the engine is used only when these three match). */
    wasmJsUrl?: string;
    /** The same `wasmBinaryUrl` the app passes to createRppgSession. */
    wasmBinaryUrl?: string;
    /** The same `wasmImporter` the app passes to createRppgSession. */
    wasmImporter?: WasmImporter;
    /** Load the face model too (default true). Pass false for an app that runs with `faceMesh: "off"`. */
    faceMesh?: boolean;
};
type EngineKey = {
    importer: WasmImporter | undefined;
    jsUrl: string | undefined;
    binaryUrl: string | undefined;
};
/**
 * Start loading the engine and the face model now, with no camera. Safe to call more than once: a load already running
 * or done is not started again. Resolves once both have settled; it never rejects (a failure is left for the session's
 * own load to report through onError).
 */
export declare function preloadRppg(options?: PreloadRppgOptions): Promise<void>;
/**
 * The preloaded engine for these loader options: null at once when none was started or it was started with other
 * options (the session then loads exactly as without preload), else a promise of the engine, or of null if it failed.
 * The promise never rejects.
 */
export declare function preloadedEngine(key: EngineKey): Promise<Backend | null> | null;
/**
 * Take the preloaded face model (once: the next session loads its own): null at once when none was started (the
 * session then loads exactly as without preload), else a promise of the model, or of null if it failed or face tracking
 * is disabled. The promise never rejects.
 */
export declare function takePreloadedFaceModel(): Promise<FaceLandmarkerLike | null> | null;
/** Forget every preload (tests). */
export declare function resetPreloadForTests(): void;
export {};
//# sourceMappingURL=rppgPreload.d.ts.map