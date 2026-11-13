import type { FaceLandmarkPoint } from "./frameSource.js";
/**
 * Record-only (evidence repo SPEC-LIVE-1 T4): how open each eye is by the face mesh itself, the lid distance over the eye's
 * width, both measured in the head's own frame, so a head tilted back or turned does not change it. The landmarker's blink
 * score is biased by pitch (a face seen from below starts half shut, about 0.43 at -30 degrees); the mesh
 * is a 3D fit, so its lids can be read along the head's own up axis. No rule reads it; an app may record it beside the
 * blink score (LastBlendshapes.eyeOpen) so recordings can show whether it tells a blink at any angle.
 *
 * Head frame: x from the right eye's outer corner (33) to the left eye's outer corner (263); up from the chin (152) to the
 * top of the forehead (10), made square to x. Lids: left eye 386 over 374, corners 263 and 362; right eye 159 over 145,
 * corners 33 and 133 (MediaPipe face mesh indices; "left" is the person's own left). Landmarks are normalised (x by width,
 * y by height, z on x's scale), so they are put back in pixels first.
 */
export declare const EYE_MESH: {
    left: {
        upper: number;
        lower: number;
        outer: number;
        inner: number;
    };
    right: {
        upper: number;
        lower: number;
        outer: number;
        inner: number;
    };
    axisX: readonly [33, 263];
    axisUp: readonly [152, 10];
};
/** [left, right] eye opening (lid distance over eye width, about 0.3 open and under 0.1 shut), or null without a full mesh. */
export declare function eyeOpening(landmarks: readonly FaceLandmarkPoint[] | null | undefined, width: number, height: number): [number, number] | null;
//# sourceMappingURL=eyeOpening.d.ts.map