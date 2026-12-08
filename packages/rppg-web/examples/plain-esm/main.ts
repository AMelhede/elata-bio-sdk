// The README Quickstart as a whole page. Run `npx elata-rppg-assets public` first, or the face finder never loads.
import rppgWasmJsUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm.js?url";
import rppgWasmBinaryUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm_bg.wasm?url";
import { createRppgSession, kindReadingDisplayOptions, PulseDisplay } from "@elata-biosciences/rppg-web";

const video = document.querySelector("video")!; // muted, playsInline
video.srcObject = await navigator.mediaDevices.getUserMedia({ video: true });
await video.play();
const session = await createRppgSession({
	video,
	wasmJsUrl: rppgWasmJsUrl,
	wasmBinaryUrl: rppgWasmBinaryUrl,
	onError: (e) => console.error(e.code, e.message),
});
const kd = session.getKindDefaults();
const display = new PulseDisplay(kd ? { ...kd.display, levelCuts: kd.levelCuts } : kindReadingDisplayOptions());
const timer = setInterval(() => {
	const now = Date.now();
	const m = session.getMetrics();
	const rd = m.reading ?? null;
	display.push(now, rd?.bpm ?? null, rd?.tier ?? null, rd?.bpm ?? null, rd?.source ?? null, m.trackerBpm);
	const v = display.view(now, m.faceInView);
	document.getElementById("hr")!.textContent =
		v.kind === "measuring"
			? v.reason === "noFace"
				? `No face in view${v.held ? `. Your last reading: ${Math.round(v.held.bpm)} bpm${v.held.showAge ? ` (${v.held.ageText})` : ""}` : ""}`
				: "Measuring"
			: `${Math.round(v.bpm)} bpm${v.showAge ? ` (${v.ageText})` : ""}`; // an age only on a number over 60 s old
}, 250);

// Is it working? backendMode "wasm", faceTrackingMode "face_mesh", and the state below.
console.info(session.backendMode, session.faceTrackingMode, JSON.stringify(session.getState()));

export async function stop() {
	clearInterval(timer);
	await session.stop();
}
