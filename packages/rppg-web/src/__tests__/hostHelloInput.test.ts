// Audit 2026-11-28 (patch 03): a hello whose `want` is missing or not an array made the host throw inside its message
// handler (TypeError: m.want.filter is not a function), an unhandled rejection with no reply, so the client waited out
// its 10 s timeout. A frame the host serves is another origin's code: its messages are input, not trusted calls.
export {};
// Jest provides process; this package's tests carry no Node type declarations.
declare const process: { on(e: string, f: (x: unknown) => void): void; off(e: string, f: (x: unknown) => void): void };
import { createRppgHost } from "../host";
import { PROTOCOL } from "../protocol";

const flush = async () => {
	for (let i = 0; i < 20; i++) await Promise.resolve();
};

it.each([[undefined], ["heart_rate"], [{ length: 1 }], [[1, null, "heart_rate"]]])("a hello with want %p gets a welcome and no unhandled rejection", async (want) => {
	const unhandled: unknown[] = [];
	const onUnhandled = (e: unknown) => unhandled.push(e);
	process.on("unhandledRejection", onUnhandled);
	const host = createRppgHost({ mount: document.createElement("div"), openCamera: async () => { throw new Error("unused"); } });
	const pipe = host.serveInline();
	const got: Array<{ type: string; capabilities?: { metrics: Record<string, string> } }> = [];
	pipe.listen((m) => got.push(m as (typeof got)[number]));
	pipe.post({ protocol: PROTOCOL, type: "hello", appId: "a", ...(want === undefined ? {} : { want }) } as never);
	await flush();
	await new Promise((r) => setTimeout(r, 0));
	process.off("unhandledRejection", onUnhandled);
	expect(unhandled).toEqual([]);
	expect(got.map((m) => m.type)).toEqual(["welcome"]);
	const on = Array.isArray(want) && want.includes("heart_rate") ? "on" : "off";
	expect(got[0].capabilities?.metrics.heart_rate).toBe(on);
});
