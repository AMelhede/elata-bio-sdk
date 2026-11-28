// Audit 2026-11-28 (patch 02): serve() sent the port, and so every heart-rate reading, to targetOrigin "*" by default,
// so an app frame that had navigated to another origin (a redirect, an injected link) received the readings.
// The default is now the origin of iframe.src; a frame with no http(s) src must name targetOrigin.
export {};
import { createRppgHost } from "../host";

// jsdom 20 has no MessageChannel: a stand-in whose ports accept the calls portPipe makes.
beforeAll(() => {
	const port = () => ({ addEventListener() {}, start() {}, postMessage() {}, close() {} });
	(globalThis as unknown as { MessageChannel: unknown }).MessageChannel ??= class {
		port1 = port();
		port2 = port();
	};
});

function frame(src: string | null) {
	const iframe = document.createElement("iframe");
	if (src != null) iframe.src = src;
	const post = jest.fn();
	Object.defineProperty(iframe, "contentWindow", { value: { postMessage: post } });
	return { iframe, post };
}
const host = () => createRppgHost({ mount: document.createElement("div"), openCamera: async () => { throw new Error("unused"); } });

it("sends the port only to the origin of the frame's src", () => {
	const { iframe, post } = frame("https://app.example.org/index.html");
	host().serve(iframe, { appId: "a" });
	expect(post).toHaveBeenCalledTimes(1);
	expect(post.mock.calls[0][1]).toBe("https://app.example.org");
});

it("keeps an explicit targetOrigin, including \"*\"", () => {
	const { iframe, post } = frame("https://app.example.org/");
	host().serve(iframe, { appId: "a", targetOrigin: "*" });
	expect(post.mock.calls[0][1]).toBe("*");
});

it("refuses a frame with no http(s) src unless targetOrigin is given", () => {
	const { iframe, post } = frame(null);
	expect(() => host().serve(iframe, { appId: "a" })).toThrow(/targetOrigin/);
	expect(post).not.toHaveBeenCalled();
});
