// A React component that starts a session and draws what PulseDisplay says.
// Run `npx elata-rppg-assets public` first, or the face finder never loads.
import rppgWasmJsUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm.js?url";
import rppgWasmBinaryUrl from "@elata-biosciences/rppg-web/pkg/rppg_wasm_bg.wasm?url";
import {
	createRppgSession,
	kindReadingDisplayOptions,
	PulseDisplay,
	type PulseDisplayView,
	type RppgSession,
} from "@elata-biosciences/rppg-web";
import { useEffect, useRef, useState } from "react";

/** The words for one view, as the README Quickstart writes them. */
function textOf(v: PulseDisplayView): string {
	if (v.kind === "measuring") {
		if (v.reason !== "noFace") return "Measuring";
		if (!v.held) return "No face in view";
		return `No face in view. Your last reading: ${Math.round(v.held.bpm)} bpm${v.held.showAge ? ` (${v.held.ageText})` : ""}`;
	}
	return `${Math.round(v.bpm)} bpm${v.showAge ? ` (${v.ageText})` : ""}`; // an age only on a number over 60 s old
}

export function HeartRate() {
	const videoRef = useRef<HTMLVideoElement>(null);
	const [view, setView] = useState<PulseDisplayView | null>(null);
	const [failure, setFailure] = useState<string | null>(null);

	useEffect(() => {
		// StrictMode runs this effect twice in development: the cleanup stops the first start, and a start that
		// finishes after its cleanup stops itself.
		let cancelled = false;
		let stream: MediaStream | null = null;
		let session: RppgSession | null = null;
		let timer: ReturnType<typeof setInterval> | undefined;

		const start = async () => {
			const video = videoRef.current;
			if (!video) return;
			stream = await navigator.mediaDevices.getUserMedia({ video: true });
			if (cancelled) return;
			video.srcObject = stream;
			await video.play();
			const s = await createRppgSession({
				video,
				wasmJsUrl: rppgWasmJsUrl,
				wasmBinaryUrl: rppgWasmBinaryUrl,
				onError: (e) => console.error(e.code, e.message),
			});
			if (cancelled) {
				await s.stop();
				return;
			}
			session = s;
			const kd = s.getKindDefaults();
			const display = new PulseDisplay(kd ? { ...kd.display, levelCuts: kd.levelCuts } : kindReadingDisplayOptions());
			timer = setInterval(() => {
				const now = Date.now();
				const m = s.getMetrics();
				const rd = m.reading ?? null;
				display.push(now, rd?.bpm ?? null, rd?.tier ?? null, rd?.bpm ?? null, rd?.source ?? null, m.trackerBpm);
				setView(display.view(now, m.faceInView));
			}, 250);
		};

		start().catch((e: unknown) => {
			if (!cancelled) setFailure(e instanceof Error ? e.message : String(e));
		});

		return () => {
			cancelled = true;
			clearInterval(timer);
			void session?.stop();
			for (const track of stream?.getTracks() ?? []) track.stop();
		};
	}, []);

	return (
		<div>
			<video ref={videoRef} muted playsInline width={640} height={480} />
			<p style={{ opacity: view?.kind === "recent" ? 0.5 : 1 }}>
				{failure ?? (view ? textOf(view) : "Starting camera")}
			</p>
		</div>
	);
}
