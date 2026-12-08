/**
 * The rPPG host: owns the camera, the engine, the pulse check and the display, and answers clients (client.ts) with
 * readings over a Pipe. Inline, the host and its clients share one page; serve() hands a client frame a MessagePort.
 * The host draws the camera preview and the guidance line in `mount`, and nothing else.
 */
import { keepScreenOn } from "./wakeLock";
import { watchCameraReturn } from "./cameraReturn";
import { kindDisplayOptions, resolveDeviceKind } from "./kindDefaults";
import type { LoadFaceLandmarkerOptions } from "./mediapipeLoader";
import {
	type Capabilities,
	type ClientMessage,
	type InlineHost,
	METRIC_NAMES,
	type MetricName,
	PROTOCOL,
	type Pipe,
	portPipe,
	type Reading,
	type ReadingState,
	readMessage,
	RppgClientError,
	type RppgErrorCode,
	type RppgMessage,
} from "./protocol";
import { PulseDisplay, type PulseDisplayView } from "./pulseDisplay";
import { type Advice, PulseGuide } from "./pulseGuide";
import { type CreateRppgSessionOptions, createRppgSession, type RppgSession } from "./rppgSession";

export { PROTOCOL, type Pipe, type InlineHost } from "./protocol";
export { serializePulseCheckRecording, parsePulseCheckRecording, type PulseCheckRecording } from "./pulseCheckRecording";

/** What the host uses of a session. */
export type HostSession = Pick<RppgSession, "start" | "dispose" | "getMetrics" | "getGuideInput" | "getLastReading" | "getKindDefaults"> & Partial<Pick<RppgSession, "cameraState" | "framesFrozenMs">>;

export type RppgHostOptions = {
	/** Where the host draws the camera preview and the guidance line. */
	mount: HTMLElement;
	/** Where the engine and the face finder load from; `nowebgl` is the WebGL-free face finder's folder, used only without WebGL. */
	assets?: { wasmJsUrl?: string; wasmBinaryUrl?: string; landmarker?: LoadFaceLandmarkerOptions; nowebgl?: { assetBase?: string } };
	/** The metrics this host gives, ["heart_rate"] by default (the only one it measures). */
	metrics?: MetricName[];
	/** How often a reading goes to the clients, 250 ms by default. */
	readEveryMs?: number;
	/** Opens the camera; getUserMedia with the front camera by default. */
	openCamera?: () => Promise<MediaStream>;
	/** Builds the session; createRppgSession by default. */
	createSession?: (options: CreateRppgSessionOptions) => Promise<HostSession>;
};

export interface RppgHost extends InlineHost {
	/**
	 * Hands `iframe` a MessagePort to this host; the frame's client takes it with connect(). Returns a function that ends it.
	 * The port goes only to `targetOrigin`, by default the origin of `iframe.src`, so a frame that has navigated elsewhere
	 * gets no readings. A frame with no http(s) src (srcdoc, about:blank) needs `targetOrigin`; pass "*" to accept any.
	 */
	serve(iframe: HTMLIFrameElement, options: { appId: string; metrics?: MetricName[]; targetOrigin?: string }): () => void;
	/** The same-page end of a connection, for connect({ inline: host }). */
	serveInline(): Pipe;
	/** Ends every connection and closes the camera. */
	stop(): Promise<void>;
	/** Whether the camera is open. */
	cameraOpen(): boolean;
}

/** The origin of an app frame's src, which serve() sends the port to; throws for a frame with no http(s) src. */
function frameOrigin(iframe: HTMLIFrameElement): string {
	let origin = "null";
	try {
		// The attribute, not the property: with no src attribute, iframe.src resolves to the page's own URL.
		const u = iframe.getAttribute("src") ? new URL(iframe.src) : null;
		if (u && (u.protocol === "http:" || u.protocol === "https:")) origin = u.origin;
	} catch {
		/* no usable src */
	}
	if (origin === "null") {
		throw new RppgClientError("failed", "serve(): the frame has no http(s) src to send the port to; pass targetOrigin");
	}
	return origin;
}

/** The message a shell posts to its app frame with the port (the same string as client.ts PORT_HANDSHAKE). */
const PORT_HANDSHAKE = "elata-rppg:port";

type Conn = { pipe: Pipe; appId: string | null; allowed: MetricName[] | null; on: Set<MetricName>; started: boolean };

type Camera = {
	stream: MediaStream;
	video: HTMLVideoElement;
	guideLine: HTMLElement;
	session: HostSession;
	display: PulseDisplay;
	guide: PulseGuide;
	release: (() => void)[];
	/** Face-in-view milliseconds counted since this camera opened (Reading.faceMs), from its first frame (firstFrameMs). */
	faceMs: number;
	/** When the camera's first frame was there (loadeddata), or null if unknown; credited as face time at the first tick with a face. */
	firstFrameMs: number | null;
	/** The time of the last tick, or null before the first. */
	lastTickMs: number | null;
};

/** The longest gap between two ticks that still counts toward faceMs. */
const FACE_GAP_MS = 1500;

/** The reading of `view` at `nowMs`. `guidance` is the advice code when the person must act, else left out. */
export function readingOf(view: PulseDisplayView, nowMs: number, guidance: Advice | null): Reading {
	let value: number | null = null;
	let atMs: number | null = null;
	let state: ReadingState;
	if (view.kind === "measuring") {
		if (view.held) {
			value = view.held.bpm;
			atMs = view.held.atMs;
		}
		state = view.state ?? (view.reason ? "noFace" : "measuring");
	} else {
		value = view.bpm;
		atMs = view.atMs ?? (view.kind === "live" ? nowMs : nowMs - view.agoS * 1000);
		state = view.state ?? (view.kind === "live" ? "live" : "held");
	}
	const level = view.kind === "measuring" ? null : (view.level ?? null);
	return {
		metric: "heart_rate",
		value,
		unit: "bpm",
		state,
		ageMs: value == null || atMs == null ? 0 : Math.max(0, nowMs - atMs),
		level,
		...(guidance ? { guidance } : {}),
	};
}

/** The error code of a failed camera open. */
export function cameraErrorCode(e: unknown): RppgErrorCode {
	if (e instanceof RppgClientError) return e.code;
	const name = (e as { name?: unknown } | null)?.name;
	if (name === "NotAllowedError" || name === "SecurityError") return "denied";
	if (name === "NotFoundError" || name === "OverconstrainedError" || name === "NotReadableError") return "no_camera";
	if (name === "TypeError") return "not_supported";
	return "failed";
}

function defaultOpenCamera(): Promise<MediaStream> {
	const md = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
	if (!md || typeof md.getUserMedia !== "function") return Promise.reject(new RppgClientError("not_supported", "no camera API"));
	return md.getUserMedia({ video: { facingMode: "user" }, audio: false });
}

function stopStream(stream: MediaStream): void {
	for (const t of stream.getTracks()) t.stop();
}

/** The two ends of a same-page connection; each delivers to the other after the current task step. */
function pipePair(): { client: Pipe; host: Pipe; onClientClose: (f: () => void) => void } {
	const listeners: [((d: unknown) => void) | null, ((d: unknown) => void) | null] = [null, null];
	let open = true;
	let clientClosed: (() => void) | null = null;
	const end = (self: 0 | 1): Pipe => ({
		post: (message: RppgMessage) => {
			if (!open) return;
			queueMicrotask(() => {
				if (open) listeners[(1 - self) as 0 | 1]?.(message);
			});
		},
		listen: (cb) => {
			listeners[self] = cb;
		},
		close: () => {
			if (!open) return;
			open = false;
			if (self === 0) clientClosed?.();
		},
	});
	return { client: end(0), host: end(1), onClientClose: (f) => {
			clientClosed = f;
		},
	};
}

export function createRppgHost(options: RppgHostOptions): RppgHost {
	const provided = new Set<MetricName>(options.metrics ?? ["heart_rate"]);
	const readEveryMs = options.readEveryMs ?? 250;
	const openStream = options.openCamera ?? defaultOpenCamera;
	const buildSession = options.createSession ?? createRppgSession;
	const kind = resolveDeviceKind().kind;
	const conns = new Set<Conn>();
	let camera: Camera | null = null;
	let opening: Promise<Camera> | null = null;
	let timer: ReturnType<typeof setInterval> | null = null;

	const anyStarted = () => [...conns].some((c) => c.started);

	const capabilitiesOf = (c: Conn): Capabilities => {
		const metrics = {} as Capabilities["metrics"];
		for (const m of METRIC_NAMES) metrics[m] = c.on.has(m) ? "on" : "off";
		return { protocol: PROTOCOL, kind, metrics };
	};

	const tick = () => {
		const cam = camera;
		if (!cam) return;
		const now = Date.now();
		const m = cam.session.getMetrics();
		const rd = m.reading ?? null;
		cam.display.push(now, rd?.bpm ?? null, rd?.tier ?? null, rd?.bpm ?? null, rd?.source ?? null, m.trackerBpm);
		// The first tick: the start-up since the camera's first frame is face time when a face is in view (PulseDisplay.faceFrom).
		const gapMs = cam.lastTickMs == null ? (cam.firstFrameMs != null && m.faceInView !== false ? Math.max(0, now - cam.firstFrameMs) : 0) : now - cam.lastTickMs;
		const startup = cam.lastTickMs == null;
		if (gapMs > 0 && (startup || gapMs <= FACE_GAP_MS) && m.faceInView !== false) cam.faceMs += gapMs;
		cam.lastTickMs = now;
		const view = cam.display.view(now, m.faceInView ?? true, cam.session.cameraState?.(), cam.session.framesFrozenMs?.());
		const g = cam.guide.next(now, cam.session.getGuideInput(now), view.kind === "live");
		cam.guideLine.textContent = g.text ?? "";
		const reading: Reading = { ...readingOf(view, now, g.text != null ? g.advice : null), faceMs: cam.faceMs };
		for (const c of conns) if (c.started && c.on.has("heart_rate")) c.pipe.post({ protocol: PROTOCOL, type: "reading", reading });
	};

	const closeCamera = async () => {
		const cam = camera;
		camera = null;
		if (timer != null) clearInterval(timer);
		timer = null;
		if (!cam) return;
		for (const f of cam.release) f();
		stopStream(cam.stream);
		cam.video.srcObject = null;
		cam.video.remove();
		cam.guideLine.remove();
		await cam.session.dispose();
	};

	const openCamera = async (): Promise<Camera> => {
		const stream = await openStream();
		const video = document.createElement("video");
		video.muted = true;
		video.autoplay = true;
		video.setAttribute("playsinline", "");
		// The face clock starts at the camera's first frame, not when the face finder and engine are ready (their loading
		// is the device's start-up, not the person's wait): the forced first number comes by 30 s from this moment.
		const frame: { atMs: number | null } = { atMs: null };
		const onFrame = () => {
			frame.atMs ??= Date.now();
		};
		video.addEventListener("loadeddata", onFrame, { once: true });
		video.srcObject = stream;
		const guideLine = document.createElement("p");
		guideLine.setAttribute("data-rppg-guide", "");
		options.mount.append(video, guideLine);
		let session: HostSession | null = null;
		try {
			await Promise.resolve(video.play()).catch(() => {});
			if (video.readyState >= 2) onFrame();
			// backend "wasm": an engine that did not load fails the start (start() rejects with code failed and the
			// loader's reason) instead of a session that runs and never gives a number.
			session = await buildSession({
				video,
				backend: "wasm",
				wasmJsUrl: options.assets?.wasmJsUrl,
				wasmBinaryUrl: options.assets?.wasmBinaryUrl,
				landmarkerAssets: options.assets?.landmarker,
				...(options.assets?.nowebgl ? { noWebglAssets: options.assets.nowebgl } : {}),
			});
			await session.start();
		} catch (e) {
			stopStream(stream);
			video.remove();
			guideLine.remove();
			if (session) await session.dispose().catch(() => {});
			throw e;
		}
		const kd = session.getKindDefaults();
		const display = new PulseDisplay(kd ? { ...kd.display, levelCuts: kd.levelCuts } : kindDisplayOptions(kind));
		video.removeEventListener("loadeddata", onFrame);
		if (frame.atMs != null) display.faceFrom(frame.atMs);
		const last = session.getLastReading();
		if (last) display.setLast({ bpm: last.bpm, atMs: last.atEpochMs });
		const cam: Camera = { stream, video, guideLine, session, display, guide: new PulseGuide(), release: [], faceMs: 0, firstFrameMs: frame.atMs, lastTickMs: null };
		if (typeof navigator !== "undefined" && typeof document !== "undefined") {
			cam.release.push(keepScreenOn(navigator, document, () => {}));
			cam.release.push(
				watchCameraReturn(
					() => cam.stream.getVideoTracks()[0],
					() => {
						void openStream().then(
							(s) => {
								if (camera !== cam) return stopStream(s);
								stopStream(cam.stream);
								cam.stream = s;
								cam.video.srcObject = s;
							},
							() => {},
						);
					},
					document,
					{ onVisible: () => cam.display.markReturn(Date.now()) },
				),
			);
		}
		return cam;
	};

	const ensureCamera = async (): Promise<void> => {
		if (camera) return;
		if (!opening) {
			opening = openCamera().then(
				(cam) => {
					opening = null;
					camera = cam;
					timer = setInterval(tick, readEveryMs);
					return cam;
				},
				(e) => {
					opening = null;
					throw e;
				},
			);
		}
		try {
			await opening;
		} catch (e) {
			throw new RppgClientError(cameraErrorCode(e), (e as Error)?.message);
		}
		// Every client stopped while the camera was opening.
		if (!anyStarted()) await closeCamera();
	};

	const drop = async (c: Conn) => {
		if (!conns.delete(c)) return;
		if (!anyStarted() && !opening) await closeCamera();
	};

	const handle = async (c: Conn, data: unknown) => {
		const read = readMessage(data);
		if ("refused" in read) {
			if (read.refused === "protocol") c.pipe.post({ protocol: PROTOCOL, type: "refused", code: "protocol" });
			return;
		}
		const m = read.message as ClientMessage;
		if (m.type === "hello") {
			c.appId = c.appId ?? m.appId;
			// A hello from another frame is untrusted: a missing or non-array `want` asks for nothing (it threw here before).
			const want: unknown[] = Array.isArray(m.want) ? m.want : [];
			c.on = new Set(want.filter((w): w is MetricName => typeof w === "string" && provided.has(w as MetricName) && (c.allowed == null || c.allowed.includes(w as MetricName))));
			c.pipe.post({ protocol: PROTOCOL, type: "welcome", capabilities: capabilitiesOf(c) });
		} else if (m.type === "start") {
			c.started = true;
			try {
				await ensureCamera();
				c.pipe.post({ protocol: PROTOCOL, type: "done", id: m.id });
			} catch (e) {
				c.started = false;
				if (!anyStarted() && camera) await closeCamera();
				const message = (e as Error)?.message;
				c.pipe.post({
					protocol: PROTOCOL,
					type: "failed",
					id: m.id,
					code: (e as RppgClientError).code ?? "failed",
					...(typeof message === "string" && message ? { message } : {}),
				});
			}
		} else if (m.type === "stop") {
			c.started = false;
			if (!anyStarted() && !opening) await closeCamera();
			c.pipe.post({ protocol: PROTOCOL, type: "done", id: m.id });
		}
	};

	const attach = (pipe: Pipe, appId: string | null, allowed: MetricName[] | null): Conn => {
		const c: Conn = { pipe, appId, allowed, on: new Set(), started: false };
		conns.add(c);
		pipe.listen((data) => void handle(c, data));
		return c;
	};

	return {
		serveInline() {
			const pair = pipePair();
			const c = attach(pair.host, null, null);
			pair.onClientClose(() => void drop(c));
			return pair.client;
		},
		serve(iframe, o) {
			const targetOrigin = o.targetOrigin ?? frameOrigin(iframe);
			const channel = new MessageChannel();
			const c = attach(portPipe(channel.port1), o.appId, o.metrics ?? null);
			iframe.contentWindow?.postMessage({ type: PORT_HANDSHAKE }, targetOrigin, [channel.port2]);
			return () => {
				channel.port1.close();
				void drop(c);
			};
		},
		async stop() {
			for (const c of [...conns]) c.pipe.close();
			conns.clear();
			if (opening) await opening.catch(() => {});
			await closeCamera();
		},
		cameraOpen: () => camera != null,
	};
}
