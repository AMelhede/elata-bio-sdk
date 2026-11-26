// The client and host entry points, both inline in one page (README "Client and host").
// Run `npx elata-rppg-assets public` first, or the face finder never loads.
import rppgWasmJsUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm.js?url";
import rppgWasmBinaryUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm_bg.wasm?url";
import { connect, RppgClientError } from "@elata-biosciences/rppg-web/client";
import { createRppgHost } from "@elata-biosciences/rppg-web/host";

// The host owns the camera, the engine and the pulse check, and draws the preview and the guidance line in `mount`.
const host = createRppgHost({
	mount: document.getElementById("camera")!,
	// Without these the host loads /pkg/...; under another path start() rejects with code failed.
	assets: { wasmJsUrl: rppgWasmJsUrl, wasmBinaryUrl: rppgWasmBinaryUrl },
});

const elata = await connect({ inline: host });
console.info(elata.capabilities); // { protocol: 1, kind, metrics: { heart_rate: "on", hrv: "off", eeg: "off" } }

const out = document.getElementById("hr")!;
try {
	await elata.start(); // opens the camera
} catch (e) {
	// RppgClientError codes: denied, no_camera, not_supported, failed
	out.textContent = e instanceof RppgClientError ? `Camera: ${e.code}` : String(e);
	throw e;
}

const off = elata.subscribe("heart_rate", (r) => {
	if (r.value != null) out.textContent = `${Math.round(r.value)} bpm`;
	else if (r.faceMs != null) out.textContent = `Measuring (${Math.round(Math.min(1, r.faceMs / 30000) * 100)}%)`;
});

export async function stop() {
	off();
	await elata.stop(); // the camera closes when the last client stops
}
