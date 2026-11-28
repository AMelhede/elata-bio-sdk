// Audit 2026-11-28 (patch 01): the documented cleanup must close the camera. The app opens the camera in the
// Quickstart, so the session cannot close it; a cleanup that only calls session.stop() leaves the track live and the
// camera light on after the app says it stopped (measured in Chromium: live tracks 1 after the old stop()).
// Runs the Quickstart's own stop() on a fake session and stream and checks every track ends and the session is disposed.
export {};
declare const require: (id: string) => any;
declare const __dirname: string;
const fs = require("fs") as { readFileSync: (p: string, enc: string) => string };
const path = require("path") as { join: (...p: string[]) => string };
const pkg = (f: string) => fs.readFileSync(path.join(__dirname, "..", "..", f), "utf8");

function quickstartStop(): string {
	const readme = pkg("README.md");
	const block = (readme.slice(readme.indexOf("## Quickstart")).match(/```ts\n([\s\S]*?)```/) ?? [])[1] ?? "";
	const m = block.match(/export async function stop\(\) \{([\s\S]*?)\n\}/);
	if (!m) throw new Error("README Quickstart has no stop() function");
	return m[1].replace(/ as MediaStream/g, "");
}

it("the README Quickstart stop() ends every camera track and disposes the session", async () => {
	const tracks = [{ readyState: "live", stop() { this.readyState = "ended"; } }];
	const video = { srcObject: { getTracks: () => tracks } as unknown };
	const session = { stop: jest.fn(async () => {}), dispose: jest.fn(async () => {}) };
	const stop = new Function("video", "session", "timer", `return (async () => {${quickstartStop()}})();`);
	await stop(video, session, 0);
	expect(tracks.every((t) => t.readyState === "ended")).toBe(true);
	expect(session.dispose).toHaveBeenCalled();
	expect(video.srcObject).toBeNull();
});

it.each(["llms.txt", "SKILL.md"])("%s tells the reader to stop the camera tracks, not only the session", (f) => {
	const t = pkg(f);
	expect(t).toMatch(/session\.dispose\(\)/);
	expect(t).toMatch(/getTracks\(\)|every track/);
});
