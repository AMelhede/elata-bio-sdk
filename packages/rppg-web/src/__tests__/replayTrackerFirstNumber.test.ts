import { kindDefaults } from "../kindDefaults";
import { type PulseCheckRules } from "../pulseCheck";
import { RecordingPulseCheck, parsePulseCheckRecording, replayPulseCheck, serializePulseCheckRecording } from "../pulseCheckRecording";

// Review 1.0.0 F6: a recording made with rule trackerFirstNumber on replays with it when no rules are given (the
// "Exactness" promise: the recording's own rules give back every read the live session handed out).
const rules: PulseCheckRules = { ...kindDefaults({ deviceClass: "windows", browser: "chrome", kind: "windows-chromium" }).rules, trackerFirstNumber: true };

function record() {
	let wall = 1_700_000_000_000;
	const rec = new RecordingPulseCheck({ rules, now: () => wall });
	let seed = 12345;
	const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
	let phase = 0;
	const live: { bpm: number | null; tracker: number | null | undefined }[] = [];
	// A weak 66 bpm stream the check never proves (trackerFirstNumber.test.ts U2): the tracker's rate is handed out.
	for (let i = 0; i < 90 * 30; i++) {
		const t = (i * 1000) / 30;
		wall = 1_700_000_000_000 + t;
		phase += (2 * Math.PI * 66) / 60 / 30;
		const p = Math.sin(phase) * 0.0005;
		const region = (k: number) => {
			const q = p * (1 - 0.1 * k) + rnd() * 0.012;
			return { r: 0.6 - q * 0.3, g: 0.4 + q, b: 0.35 - q * 0.2 };
		};
		rec.push(t, [region(0), region(1), region(2)]);
		if (i % 12 !== 0) continue;
		const r = rec.readingWith(null);
		rec.noteRead(r ? r.bpm : null, null, null);
		live.push({ bpm: r ? r.bpm : null, tracker: rec.getState().unprovenTrackerBpm });
	}
	return { recording: parsePulseCheckRecording(serializePulseCheckRecording(rec.getRecording())), live };
}

describe("review F6: replayPulseCheck keeps trackerFirstNumber from the recording's own rules", () => {
	it("the recording names the rule, and the replay with no rules option hands out the live reads", () => {
		const { recording, live } = record();
		expect(recording.rules.trackerFirstNumber).toBe(true);
		// The live session handed out tracker rates in place of the window's number at some reads.
		expect(live.some((x) => x.tracker != null)).toBe(true);
		const replay = replayPulseCheck(recording);
		expect(replay.reads.map((r) => (r.reading ? r.reading.bpm : null))).toEqual(live.map((x) => x.bpm));
		expect(replay.reads.map((r) => r.state.unprovenTrackerBpm)).toEqual(live.map((x) => x.tracker));
	}, 60_000);
});
