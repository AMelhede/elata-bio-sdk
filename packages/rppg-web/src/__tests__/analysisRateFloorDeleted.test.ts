import * as lib from "../index";
import { MediaPipeFaceFrameSource } from "../mediaPipeFaceFrameSource";
import { RppgSession } from "../rppgSession";

// Session option analysisRateFloor is deleted (2026-11-13): it had no lab replay and no blind check, no page turned it on,
// and the owner removed it with the 14 deletions of test.68 (evidence repo lane/shiplist/SHIPLIST.md A9). The slow-device
// switch (slowSwitch, the finder in its worker plus the tracker) is what the testers' page uses on slow Chromium devices.
describe("session option analysisRateFloor is deleted", () => {
	it("leaves no export, no session method and no frame-source hook", () => {
		const names = Object.keys(lib);
		for (const n of ["ANALYSIS_RATE_FLOOR_FPS", "FACE_HOLD_KEEP_SHIFT", "FACE_HOLD_MAX_MS", "FINDER_COST_RUNS", "landmarkShift", "resolveAnalysisRateFloor"])
			expect(names).not.toContain(n);
		expect((RppgSession.prototype as unknown as Record<string, unknown>).getRateFloor).toBeUndefined();
		expect((MediaPipeFaceFrameSource.prototype as unknown as Record<string, unknown>).rateFloorRecord).toBeUndefined();
	});
});
