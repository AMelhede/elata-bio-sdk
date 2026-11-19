import { AnalysisGovernor, GOV_UNIT_MS } from "../governor";
import { RppgSession } from "../rppgSession";

// S3-2 (S3-SPEC section 5 row 1, u-t20-1core and u-t40-1core): work on the page thread that no governed job timed.
describe("S3-2 K63: rule 2 holds over a synchronous one-off (the session's start)", () => {
	it("a 1200 ms hold: no frame for GOV_UNIT_MS after it; a 200 ms hold: none for 200 ms; an asynchronous load span holds nothing", () => {
		const g = new AnalysisGovernor();
		expect(typeof (g as unknown as { held?: unknown }).held).toBe("function");
		g.held("start", 1000, 2200);
		expect(g.take(2201)).toBe(false);
		expect(g.take(2200 + GOV_UNIT_MS - 1)).toBe(false);
		expect(g.take(2200 + GOV_UNIT_MS)).toBe(true);
		const h = new AnalysisGovernor();
		h.held("start", 0, 200);
		expect(h.take(399)).toBe(false);
		expect(h.take(400)).toBe(true);
		const l = new AnalysisGovernor();
		l.oneOff("load:A", 0, 4000);
		expect(l.take(4001)).toBe(true);
		expect(g.check().oneOffs?.map((o) => o.name)).toEqual(["start"]);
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
