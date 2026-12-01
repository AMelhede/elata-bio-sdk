// Fields of the face frame source that only createRppgSession sets are marked @internal and the build strips them from
// the published declarations, so they are not part of the public surface a 1.0.0 would freeze.

// Jest provides require and __dirname; this package's tests carry no Node type declarations.
declare const require: (id: string) => any;
declare const __dirname: string;
const fs = require("fs") as { readFileSync: (p: string, enc: string) => string };
const path = require("path") as { join: (...p: string[]) => string };

const source = fs.readFileSync(path.join(__dirname, "..", "mediaPipeFaceFrameSource.ts"), "utf8");
const tsconfig = fs.readFileSync(path.join(__dirname, "..", "..", "tsconfig.json"), "utf8");

describe("session-only fields of MediaPipeFaceFrameSource", () => {
	it.each(["landmarkEveryOther = true", "backgroundFrames = false"])("%s is marked @internal", (field) => {
		const at = source.indexOf(`public ${field}`);
		expect(at).toBeGreaterThan(0);
		expect(source.slice(source.lastIndexOf("/**", at), at)).toContain("@internal");
	});
	it("the build strips @internal members from the declarations", () => {
		expect(tsconfig).toMatch(/"stripInternal":\s*true/);
	});
});
