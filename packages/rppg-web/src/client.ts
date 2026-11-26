/**
 * The app side of an rPPG host: ask for metrics, start and stop the host's camera, receive readings. Holds no engine,
 * no camera code and no face finder.
 */
import {
	type Capabilities,
	type HostMessage,
	type InlineHost,
	type MetricName,
	PROTOCOL,
	type Pipe,
	portPipe,
	type Reading,
	readMessage,
	RppgClientError,
} from "./protocol";

export {
	type Capabilities,
	type InlineHost,
	type MetricName,
	type MetricStatus,
	PROTOCOL,
	type Reading,
	type ReadingLevel,
	type ReadingState,
	RppgClientError,
	type RppgErrorCode,
} from "./protocol";

/** The message a shell posts to its app frame, with the port as its one transferred port. */
export const PORT_HANDSHAKE = "elata-rppg:port";

export type ConnectOptions =
	| {
			appId: string;
			want: MetricName[];
			/** The port to the host. Left out: the port the parent window posts with PORT_HANDSHAKE. */
			port?: MessagePort;
			/** How long to wait for the host's answer, 10 000 ms by default. */
			timeoutMs?: number;
	  }
	| { inline: InlineHost; appId?: string; want?: MetricName[]; timeoutMs?: number };

export interface RppgClient {
	readonly capabilities: Capabilities;
	/**
	 * The host opens the camera (if it is not open). Rejects with an RppgClientError: denied, no_camera, not_supported,
	 * failed (also when the host's WASM engine did not load; its `message` then names the URLs tried).
	 */
	start(): Promise<void>;
	/** Calls `onReading` with each reading of `metric`; the returned function stops it. Throws for a metric that is off. */
	subscribe(metric: MetricName, onReading: (reading: Reading) => void): () => void;
	/** This client is done; the host closes the camera when its last client stops. */
	stop(): Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/** Connects to a host and resolves once the host has said what it gives this client. */
export async function connect(options: ConnectOptions): Promise<RppgClient> {
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const appId = options.appId ?? "inline";
	const want = options.want ?? ["heart_rate"];
	const pipe =
		"inline" in options
			? options.inline.serveInline()
			: portPipe(options.port ?? (await portFromParent(timeoutMs)));
	return openClient(pipe, appId, want, timeoutMs);
}

function portFromParent(timeoutMs: number): Promise<MessagePort> {
	return new Promise((resolve, reject) => {
		if (typeof window === "undefined" || window.parent === window) {
			reject(new RppgClientError("not_supported", "no parent window to take a port from"));
			return;
		}
		const timer = setTimeout(() => {
			window.removeEventListener("message", onMessage);
			reject(new RppgClientError("not_supported", "no port from the parent window"));
		}, timeoutMs);
		function onMessage(e: MessageEvent) {
			if (e.source !== window.parent || (e.data as { type?: unknown } | null)?.type !== PORT_HANDSHAKE || !e.ports[0]) return;
			clearTimeout(timer);
			window.removeEventListener("message", onMessage);
			resolve(e.ports[0]);
		}
		window.addEventListener("message", onMessage);
	});
}

function openClient(pipe: Pipe, appId: string, want: MetricName[], timeoutMs: number): Promise<RppgClient> {
	const listeners = new Map<MetricName, Set<(r: Reading) => void>>();
	const pending = new Map<number, { resolve: () => void; reject: (e: Error) => void }>();
	let nextId = 1;
	let closed = false;
	let welcome: ((c: Capabilities) => void) | null = null;
	let refuse: ((e: Error) => void) | null = null;

	pipe.listen((data) => {
		const read = readMessage(data);
		if ("refused" in read) {
			if (read.refused === "protocol") refuse?.(new RppgClientError("protocol", "the host speaks another protocol"));
			return;
		}
		const m = read.message as HostMessage;
		if (m.type === "welcome") welcome?.(m.capabilities);
		else if (m.type === "refused") refuse?.(new RppgClientError(m.code));
		else if (m.type === "done" || m.type === "failed") {
			const p = pending.get(m.id);
			pending.delete(m.id);
			if (m.type === "done") p?.resolve();
			else p?.reject(new RppgClientError(m.code, typeof m.message === "string" ? m.message : undefined));
		} else if (m.type === "reading") {
			for (const cb of [...(listeners.get(m.reading.metric) ?? [])]) cb(m.reading);
		}
	});

	const request = (type: "start" | "stop"): Promise<void> =>
		new Promise((resolve, reject) => {
			if (closed) {
				if (type === "stop") resolve();
				else reject(new RppgClientError("failed", "this client has stopped"));
				return;
			}
			const id = nextId++;
			pending.set(id, { resolve, reject });
			pipe.post({ protocol: PROTOCOL, type, id });
		});

	return new Promise<RppgClient>((resolve, reject) => {
		const timer = setTimeout(() => {
			refuse?.(new RppgClientError("not_supported", "the host did not answer"));
		}, timeoutMs);
		const settle = () => {
			clearTimeout(timer);
			welcome = null;
			refuse = null;
		};
		refuse = (e) => {
			settle();
			pipe.close();
			reject(e);
		};
		welcome = (capabilities) => {
			settle();
			resolve({
				capabilities,
				start: () => request("start"),
				subscribe(metric, onReading) {
					if (capabilities.metrics[metric] !== "on")
						throw new RppgClientError("not_supported", `the host gives no ${metric} to this client`);
					const set = listeners.get(metric) ?? new Set<(r: Reading) => void>();
					listeners.set(metric, set);
					set.add(onReading);
					return () => {
						set.delete(onReading);
					};
				},
				async stop() {
					await request("stop");
					closed = true;
					listeners.clear();
					pipe.close();
				},
			});
		};
		pipe.post({ protocol: PROTOCOL, type: "hello", appId, want });
	});
}
