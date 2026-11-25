/**
 * Which face finder a session can run, decided once at start from what the browser gives.
 *
 * MediaPipe tasks-vision takes every picture in as a WebGL texture, even on its CPU delegate, so with no WebGL context
 * (hardware acceleration off, a GPU on the browser's blocklist, some virtual machines and remote desktops, headless
 * Firefox) it loads but every frame fails and no face is ever found. The probe asks for a context exactly where the
 * landmarker makes one (an OffscreenCanvas when the browser has it, else a canvas element), WebGL 2 then WebGL 1.
 * Any context: the landmarker path, unchanged. None: the WebGL-free box finder (boxFinder.ts), which needs a 2d canvas
 * to read the picture; with no 2d canvas either, nothing can run it and the landmarker path stays as it was.
 */

type ContextSource = { getContext(kind: string): unknown };

export type WebglProbe = { webgl: boolean; canvas2d: boolean };

/** Whether `make()` gives a canvas with a context of `kind`. Never throws. */
function hasContext(make: () => ContextSource | null, kind: string): boolean {
	try {
		const c = make();
		return !!c && !!c.getContext(kind);
	} catch {
		return false;
	}
}

/** The canvases the landmarker could make: an OffscreenCanvas where the browser has one, and a canvas element. */
function defaultCanvases(): (() => ContextSource | null)[] {
	const out: (() => ContextSource | null)[] = [];
	const g = globalThis as { OffscreenCanvas?: new (w: number, h: number) => ContextSource };
	if (typeof g.OffscreenCanvas === "function") out.push(() => new (g.OffscreenCanvas as new (w: number, h: number) => ContextSource)(1, 1));
	if (typeof document !== "undefined") out.push(() => document.createElement("canvas"));
	return out;
}

/** Whether any canvas the landmarker could use gives WebGL 2 or WebGL 1, and whether a canvas element gives 2d. */
export function probeWebgl(
	canvases: (() => ContextSource | null)[] = defaultCanvases(),
	element: (() => ContextSource | null) | null = typeof document !== "undefined" ? () => document.createElement("canvas") : null,
): WebglProbe {
	const webgl = canvases.some((make) => hasContext(make, "webgl2") || hasContext(make, "webgl"));
	const canvas2d = element != null && hasContext(element, "2d");
	return { webgl, canvas2d };
}

/** The finder for a probe: the landmarker with any WebGL context; the box finder only with no WebGL and a 2d canvas. */
export function faceFinderFor(p: WebglProbe): "landmarks" | "box" {
	return !p.webgl && p.canvas2d ? "box" : "landmarks";
}
