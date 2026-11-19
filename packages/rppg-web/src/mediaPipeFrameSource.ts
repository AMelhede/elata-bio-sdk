import { frameAdvanceGate } from "./frameAdvance";
import { frameLoopFor } from "./videoFrameLoop";
import {
	FrameSource,
	Frame,
	type FrameSourceError,
} from "./frameSource";

type Options = { fps?: number };

export class MediaPipeFrameSource implements FrameSource {
	public onFrame: ((frame: Frame) => void) | null = null;
	public onError: ((error: FrameSourceError) => void) | null = null;
	private running = false;
	private timer: any = null;
	private loopTaken = false;
	private canvas: HTMLCanvasElement;
	private ctx: CanvasRenderingContext2D;
	private lastError: FrameSourceError | null = null;

	constructor(
		private video: HTMLVideoElement,
		private opts: Options = {},
	) {
		// create an offscreen canvas
		this.canvas = document.createElement("canvas") as HTMLCanvasElement;
		this.canvas.width = video.videoWidth || (video as any).width || 320;
		this.canvas.height = video.videoHeight || (video as any).height || 240;
		const ctx = this.canvas.getContext("2d", {
			willReadFrequently: true,
		});
		if (!ctx) throw new Error("2D context unavailable");
		this.ctx = ctx;
	}

	async start(): Promise<void> {
		if (this.running) return;
		this.running = true;
		const fps = this.opts.fps || 30;
		const interval = 1000 / fps;
		const loop = frameLoopFor(this.video);
		if (loop.supported) {
			// S4-SPEC L3: the library's one frame loop; this source has no governor, so its taker takes every frame.
			this.loopTaken = true;
			loop.setTaker({
				nextAtMs: () => -Infinity,
				frame: (now, meta) => {
					if (!this.running) return false;
					this.captureFrame(now, meta);
					return true;
				},
				settle: () => {},
			});
		} else {
			// A camera slower than the timer is read once per frame it presents, not once per tick (frameAdvance.ts).
			const advanced = frameAdvanceGate(this.video);
			this.timer = setInterval(
				// performance.now(), the clock requestVideoFrameCallback gives (Date.now() here froze the page).
				() => {
					if (advanced()) this.captureFrame(performance.now(), null);
				},
				interval,
			);
		}
	}

	async stop(): Promise<void> {
		this.running = false;
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
		if (this.loopTaken) frameLoopFor(this.video).setTaker(null);
		this.loopTaken = false;
	}

	getLastError(): FrameSourceError | null {
		return this.lastError;
	}

	private captureFrame(now?: number, metadata?: any) {
		try {
			this.ctx.drawImage(
				this.video as CanvasImageSource,
				0,
				0,
				this.canvas.width,
				this.canvas.height,
			);
			const img = this.ctx.getImageData(
				0,
				0,
				this.canvas.width,
				this.canvas.height,
			);
			// Live MediaStream sources always report mediaTime: 0; prefer now for accurate windowing.
			const ts =
				typeof metadata?.mediaTime === "number" && metadata.mediaTime > 0
					? metadata.mediaTime * 1000
					: typeof now === "number"
						? now
						: performance.now();
			const frame: Frame = {
				data: img.data,
				width: this.canvas.width,
				height: this.canvas.height,
				timestampMs: ts,
			};
			if (this.onFrame) this.onFrame(frame);
		} catch (error) {
			this.reportError("capture_failed", "capture", error);
		}
	}

	private reportError(
		code: FrameSourceError["code"],
		stage: FrameSourceError["stage"],
		cause: unknown,
	) {
		const message =
			cause instanceof Error
				? cause.message
				: "Failed to capture a browser video frame.";
		const error: FrameSourceError = {
			code,
			stage,
			message,
			timestampMs: Date.now(),
			cause,
		};
		this.lastError = error;
		this.onError?.(error);
	}
}
