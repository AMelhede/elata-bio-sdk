import { AnalysisGovernor, GOV_UNIT_MS } from "../governor";
import { RppgSession } from "../rppgSession";

// S3-2 (S3-SPEC section 5 row 1, u-t20-1core and u-t40-1core): work on the page thread that no governed job timed.
describe("S3-2 K63, superseded by S6 F24 (S6-SPEC 2: the held() wall-time window is deleted)", () => {
	it("the start is recorded as a one-off; with F24 off no wall-time window follows it; with F24 a turn of the queue does", () => {
		const g = new AnalysisGovernor();
		expect((g as unknown as { held?: unknown }).held).toBeUndefined();
		g.piece("start", 1000, 2200);
		expect(g.take(2201)).toBe(true);
		expect(g.check().oneOffs?.map((o) => o.name)).toEqual(["start"]);
		const posted: (() => void)[] = [];
		const h = new AnalysisGovernor({ f24: "W1", postTurn: (fn) => void posted.push(fn) });
		h.numberSet(); // S7 F28 (restated 2026-11-20): the turn after a piece is asked from the session's first number on
		h.piece("start", 0, 200);
		expect(h.take(200 + GOV_UNIT_MS * 10)).toBe(false);
		posted.shift()?.();
		expect(h.take(201)).toBe(true);
	});
});

describe("S3-2 K64: the light meter reads the analysed picture, not the camera frame a second time", () => {
	it("getGuideInput draws the frame source's picture when it has one, the video before it", () => {
		const drawn: unknown[] = [];
		const ctx = { drawImage: (src: unknown) => drawn.push(src), getImageData: () => ({ data: new Uint8ClampedArray(16 * 16 * 4).fill(100) }) };
		const realCreate = document.createElement.bind(document);
		const spy = jest.spyOn(document, "createElement").mockImplementation(((tag: string) => {
			if (tag === "canvas") return { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
			return realCreate(tag);
		}) as typeof document.createElement);
		const video = { videoWidth: 640, videoHeight: 480 } as unknown as HTMLVideoElement;
		const pic = { width: 160, height: 120 } as unknown as HTMLCanvasElement;
		let have: HTMLCanvasElement | null = null;
		const internals = { video, meterPicture: () => have } as never;
		const s = new RppgSession({} as never, { getMetrics: () => ({}) } as never, { fixes: undefined, faceAbsentMs: () => 0 } as never, "wasm", "face_mesh", internals);
		try {
			(s as unknown as { meterVideo: (n: number) => unknown }).meterVideo(1000);
			have = pic;
			(s as unknown as { meterVideo: (n: number) => unknown }).meterVideo(2000);
		} finally {
			spy.mockRestore();
		}
		expect(drawn).toEqual([video, pic]);
	});
});
