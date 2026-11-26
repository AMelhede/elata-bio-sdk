// The client contract over a scripted host end: what connect() sends, what it resolves to, and how start, subscribe and
// stop map onto messages. Also that client.ts and protocol.ts import no engine, camera or face finder code.
export {};
declare const require: (id: string) => any;
declare const __dirname: string;
const fs = require("fs") as { readFileSync: (p: string, enc: string) => string };
const path = require("path") as { join: (...p: string[]) => string };

import { connect, RppgClientError } from "../client";
import type { Capabilities, Pipe, Reading, RppgMessage } from "../protocol";

const flush = async () => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** A host end that records what the client posts and answers with `answer`. */
function scriptedHost(answer: (m: RppgMessage, reply: (x: unknown) => void) => void) {
	const sent: RppgMessage[] = [];
	let toClient: ((d: unknown) => void) | null = null;
	let closed = false;
	const reply = (x: unknown) => queueMicrotask(() => toClient?.(x));
	const pipe: Pipe = {
		post: (m) => {
			sent.push(m);
			answer(m, reply);
		},
		listen: (cb) => {
			toClient = cb;
		},
		close: () => {
			closed = true;
		},
	};
	return { host: { serveInline: () => pipe }, sent, reply, isClosed: () => closed };
}

const CAPS: Capabilities = { protocol: 1, kind: "windows-chromium", metrics: { heart_rate: "on", hrv: "off", eeg: "off" } };

function normalHost() {
	return scriptedHost((m, reply) => {
		if (m.type === "hello") reply({ protocol: 1, type: "welcome", capabilities: CAPS });
		if (m.type === "start" || m.type === "stop") reply({ protocol: 1, type: "done", id: m.id });
	});
}

const READING: Reading = { metric: "heart_rate", value: 71, unit: "bpm", state: "live", ageMs: 0, level: "high" };

describe("client contract", () => {
	it("says hello with protocol 1, the app and the metrics it wants, and resolves to the host's capabilities", async () => {
		const h = normalHost();
		const c = await connect({ inline: h.host, appId: "app-1", want: ["heart_rate", "hrv"] });
		expect(h.sent[0]).toEqual({ protocol: 1, type: "hello", appId: "app-1", want: ["heart_rate", "hrv"] });
		expect(c.capabilities).toEqual(CAPS);
	});

	it("start and stop are requests the host answers by id; stop closes the pipe", async () => {
		const h = normalHost();
		const c = await connect({ inline: h.host });
		await c.start();
		expect(h.sent[1]).toEqual({ protocol: 1, type: "start", id: 1 });
		await c.stop();
		expect(h.sent[2]).toEqual({ protocol: 1, type: "stop", id: 2 });
		expect(h.isClosed()).toBe(true);
		await expect(c.start()).rejects.toMatchObject({ code: "failed" });
	});

	it("a refused start rejects with the host's code", async () => {
		const h = scriptedHost((m, reply) => {
			if (m.type === "hello") reply({ protocol: 1, type: "welcome", capabilities: CAPS });
			if (m.type === "start") reply({ protocol: 1, type: "failed", id: m.id, code: "denied" });
		});
		const c = await connect({ inline: h.host });
		const e = await c.start().catch((x) => x);
		expect(e).toBeInstanceOf(RppgClientError);
		expect(e.code).toBe("denied");
	});

	it("a failed start carries the host's reason as its message", async () => {
		const h = scriptedHost((m, reply) => {
			if (m.type === "hello") reply({ protocol: 1, type: "welcome", capabilities: CAPS });
			if (m.type === "start") reply({ protocol: 1, type: "failed", id: m.id, code: "failed", message: "Unable to load rPPG WASM backend." });
		});
		const c = await connect({ inline: h.host });
		const e = await c.start().catch((x) => x);
		expect(e).toBeInstanceOf(RppgClientError);
		expect(e.code).toBe("failed");
		expect(e.message).toBe("Unable to load rPPG WASM backend.");
	});

	it("subscribe gets each reading of its metric until its off function is called", async () => {
		const h = normalHost();
		const c = await connect({ inline: h.host });
		const got: Reading[] = [];
		const off = c.subscribe("heart_rate", (r) => got.push(r));
		h.reply({ protocol: 1, type: "reading", reading: READING });
		h.reply({ protocol: 1, type: "reading", reading: { ...READING, metric: "hrv" } });
		await flush();
		expect(got).toEqual([READING]);
		off();
		h.reply({ protocol: 1, type: "reading", reading: READING });
		await flush();
		expect(got).toHaveLength(1);
	});

	it("subscribing to a metric the host gives as off throws not_supported", async () => {
		const c = await connect({ inline: normalHost().host });
		expect(() => c.subscribe("hrv", () => {})).toThrow(expect.objectContaining({ code: "not_supported" }));
	});

	it("a reading with faceMs is delivered with it unchanged", async () => {
		const h = normalHost();
		const c = await connect({ inline: h.host });
		const got: Reading[] = [];
		c.subscribe("heart_rate", (r) => got.push(r));
		const withFace: Reading = { ...READING, value: null, state: "measuring", level: null, faceMs: 12_250 };
		h.reply({ protocol: 1, type: "reading", reading: withFace });
		await flush();
		expect(got).toEqual([withFace]);
		expect(got[0].faceMs).toBe(12_250);
	});

	it("a reading without faceMs is still accepted", async () => {
		const h = normalHost();
		const c = await connect({ inline: h.host });
		const got: Reading[] = [];
		c.subscribe("heart_rate", (r) => got.push(r));
		h.reply({ protocol: 1, type: "reading", reading: READING });
		await flush();
		expect(got).toEqual([READING]);
		expect("faceMs" in got[0]).toBe(false);
	});

	it("a reading carrying binary data is dropped", async () => {
		const h = normalHost();
		const c = await connect({ inline: h.host });
		const got: Reading[] = [];
		c.subscribe("heart_rate", (r) => got.push(r));
		h.reply({ protocol: 1, type: "reading", reading: { ...READING, pixels: new Uint8ClampedArray(4) } });
		await flush();
		expect(got).toEqual([]);
	});
});

describe("protocol version", () => {
	it("connect rejects with code protocol when the host answers in another protocol", async () => {
		const h = scriptedHost((m, reply) => {
			if (m.type === "hello") reply({ protocol: 2, type: "welcome", capabilities: { ...CAPS, protocol: 2 } });
		});
		const e = await connect({ inline: h.host }).catch((x) => x);
		expect(e).toBeInstanceOf(RppgClientError);
		expect(e.code).toBe("protocol");
		expect(h.isClosed()).toBe(true);
	});

	it("connect rejects with the host's refusal code", async () => {
		const h = scriptedHost((m, reply) => {
			if (m.type === "hello") reply({ protocol: 1, type: "refused", code: "protocol" });
		});
		await expect(connect({ inline: h.host })).rejects.toMatchObject({ code: "protocol" });
	});

	it("a welcome with fields this protocol does not name is accepted (fields are only added)", async () => {
		const h = scriptedHost((m, reply) => {
			if (m.type === "hello") reply({ protocol: 1, type: "welcome", capabilities: { ...CAPS, later: "x" }, alsoLater: 3 });
		});
		const c = await connect({ inline: h.host });
		expect(c.capabilities.metrics.heart_rate).toBe("on");
	});
});

describe("what the client holds", () => {
	const valueImports = (file: string) =>
		[...fs.readFileSync(path.join(__dirname, "..", file), "utf8").matchAll(/^import\s+(type\s+)?[^;]*?from\s+"([^"]+)"/gms)]
			.filter((m) => !m[1] && !/^import\s+\{\s*(type\s+\w+\s*,?\s*)+\}/.test(m[0]))
			.map((m) => m[2]);

	it("client.ts imports only the protocol, and the protocol imports no code", () => {
		expect(valueImports("client.ts")).toEqual(["./protocol"]);
		expect(valueImports("protocol.ts")).toEqual([]);
	});
});
