/**
 * The messages between an rPPG host (camera, engine, pulse check) and its clients (apps that ask for metrics), and the
 * reading a client receives. One integer protocol in every message; within a protocol, fields are only added. A message
 * carries numbers, strings, booleans and plain objects or arrays of them, never pixels or binary data.
 */
import type { Advice } from "./pulseGuide";

/** The protocol of every message. A message with another protocol is refused. */
export const PROTOCOL = 1;

/** The metrics a client can ask for. The default host answers `heart_rate` only. */
export type MetricName = "heart_rate" | "hrv" | "eeg";
export const METRIC_NAMES: readonly MetricName[] = ["heart_rate", "hrv", "eeg"];

/** Whether the host gives a metric to this client. */
export type MetricStatus = "on" | "off";

/** The state of the number on screen, as PulseDisplayView gives it. */
export type ReadingState = "measuring" | "live" | "held" | "noFace" | "paused";

/** How far a value can be trusted. A field only: the host draws nothing from it. */
export type ReadingLevel = "low" | "medium" | "high";

/** One reading of one metric. */
export type Reading = {
	metric: MetricName;
	/** The number to show, or null while there is none. */
	value: number | null;
	unit: "bpm";
	state: ReadingState;
	/** How old `value` is in milliseconds; 0 when `value` is null. */
	ageMs: number;
	level: ReadingLevel | null;
	/** The instruction for the person (a `./guide` advice code), present only when the person must act. */
	guidance?: Advice;
	/**
	 * Face-in-view milliseconds the host has counted since the camera opened: only the time between ticks with a face in
	 * view counts, and a gap of more than 1500 ms between two ticks counts nothing. It never decreases while the camera is
	 * open and starts again from 0 when the camera is opened again. An app can draw a bar toward the first number from it.
	 */
	faceMs?: number;
};

/** What the host gives this client, answered to its hello. */
export type Capabilities = {
	protocol: number;
	/** The device kind the host runs on, e.g. "windows-chromium". */
	kind: string;
	metrics: Record<MetricName, MetricStatus>;
};

/** Why start() or connect() was refused. */
export type RppgErrorCode = "denied" | "no_camera" | "not_supported" | "protocol" | "failed";

export type HelloMessage = { protocol: number; type: "hello"; appId: string; want: MetricName[] };
export type WelcomeMessage = { protocol: number; type: "welcome"; capabilities: Capabilities };
export type RefusedMessage = { protocol: number; type: "refused"; code: RppgErrorCode };
export type StartMessage = { protocol: number; type: "start"; id: number };
export type StopMessage = { protocol: number; type: "stop"; id: number };
export type DoneMessage = { protocol: number; type: "done"; id: number };
/** `message` (added within protocol 1, so a client may not get one): why, e.g. the WASM engine that did not load. */
export type FailedMessage = { protocol: number; type: "failed"; id: number; code: RppgErrorCode; message?: string };
export type ReadingMessage = { protocol: number; type: "reading"; reading: Reading };

export type ClientMessage = HelloMessage | StartMessage | StopMessage;
export type HostMessage = WelcomeMessage | RefusedMessage | DoneMessage | FailedMessage | ReadingMessage;
export type RppgMessage = ClientMessage | HostMessage;

export const MESSAGE_TYPES: readonly RppgMessage["type"][] = ["hello", "welcome", "refused", "start", "stop", "done", "failed", "reading"];

/** One end of a connection: a MessagePort, or the same-page pipe of an inline host. */
export interface Pipe {
	post(message: RppgMessage): void;
	listen(onMessage: (data: unknown) => void): void;
	close(): void;
}

/** A host a client can connect to on the same page. */
export interface InlineHost {
	serveInline(): Pipe;
}

/** True for a number, string, boolean, null, or a plain object or array holding only those. */
export function isPlainData(value: unknown, depth = 0): boolean {
	if (depth > 8) return false;
	if (value === null) return true;
	const t = typeof value;
	if (t === "string" || t === "boolean") return true;
	if (t === "number") return Number.isFinite(value as number);
	if (t !== "object") return false;
	if (Array.isArray(value)) return value.every((v) => isPlainData(v, depth + 1));
	const proto = Object.getPrototypeOf(value);
	if (proto !== Object.prototype && proto !== null) return false;
	return Object.values(value as Record<string, unknown>).every((v) => isPlainData(v, depth + 1));
}

/**
 * The message in `data`, or a reason it is refused: "protocol" when it carries another protocol, "invalid" when it is
 * not a known message of plain data. Fields this protocol does not name are kept.
 */
export function readMessage(data: unknown): { message: RppgMessage } | { refused: "protocol" | "invalid" } {
	if (data === null || typeof data !== "object" || Array.isArray(data)) return { refused: "invalid" };
	const m = data as Record<string, unknown>;
	if (m.protocol !== PROTOCOL) return { refused: typeof m.protocol === "number" ? "protocol" : "invalid" };
	if (!MESSAGE_TYPES.includes(m.type as RppgMessage["type"])) return { refused: "invalid" };
	if (!isPlainData(data)) return { refused: "invalid" };
	return { message: data as RppgMessage };
}

/** A Pipe over a MessagePort. */
export function portPipe(port: Pick<MessagePort, "postMessage" | "addEventListener" | "start" | "close">): Pipe {
	return {
		post: (message) => port.postMessage(message),
		listen: (onMessage) => {
			port.addEventListener("message", (e) => onMessage((e as MessageEvent).data));
			port.start();
		},
		close: () => port.close(),
	};
}

/** An error with one of the codes above. */
export class RppgClientError extends Error {
	readonly code: RppgErrorCode;
	constructor(code: RppgErrorCode, message?: string) {
		super(message ?? code);
		this.name = "RppgClientError";
		this.code = code;
	}
}
