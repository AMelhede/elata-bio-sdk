import { PULSE_CHECK_RULE_NAMES, PulseCheck, resolvePulseCheckRules } from "../pulseCheck";
import {
	OWN_PULSE_DARK_MIN_SNR_DB,
	OWN_PULSE_DARK_STREAK,
	OWN_PULSE_MIN_SNR_DB,
	OWN_PULSE_STREAK,
	type OwnPulseEstimate,
	ownPulseVerdict,
} from "../pulseCheckCore";

// the dark entry proves from fewer windows at a lower mean, and a streak longer than
// the proof's is judged on its newest OWN_PULSE_STREAK windows too.
const win = (bpm: number, snrDb: number, fps: number, regions = [0, 1]): OwnPulseEstimate =>
	({ bpm, bpmFine: bpm, snrDb, agreeing: regions, fps }) as unknown as OwnPulseEstimate;
const verdict = (history: OwnPulseEstimate[]) =>
	ownPulseVerdict(history);

describe("quickerProof", () => {
	it("the bars", () => {
		expect([OWN_PULSE_DARK_STREAK, OWN_PULSE_DARK_MIN_SNR_DB]).toEqual([12, -5]);
	});
	// A camera slowed for light (16 fps): every window under the slowed bar, so only the dark entry can prove.
	const dark = (n: number, snrDb: number) => Array.from({ length: n }, () => win(70, snrDb, 16));
	it("twelve windows at a mean of -5 dB prove it, eleven do not, nor a mean under -5", () => {
		expect(verdict(dark(12, -4.8)).path).toBe("dark");
		expect(verdict(dark(11, -4.8)).verdict).not.toBe("measured");
		expect(verdict(dark(12, -5.2)).verdict).not.toBe("measured");
	});
	// Full-rate camera: four older weak windows of the same rate, then the newest eight at the proof's bar.
	const long = [...Array.from({ length: 4 }, () => win(70, -6, 30)), ...Array.from({ length: OWN_PULSE_STREAK }, () => win(70, OWN_PULSE_MIN_SNR_DB + 0.5, 30))];
	it("the newest eight prove it; the streak's own windows still give the rate", () => {
		const v = verdict(long);
		expect(v.verdict).toBe("measured");
		expect(v.path).toBe("proof");
		expect(v.streak).toBe(12);
		// Newest eight under the bar: no proof.
		const weak = [...long.slice(0, 4), ...Array.from({ length: OWN_PULSE_STREAK }, () => win(70, OWN_PULSE_MIN_SNR_DB - 0.5, 30))];
		expect(verdict(weak).verdict).not.toBe("measured");
	});
});
