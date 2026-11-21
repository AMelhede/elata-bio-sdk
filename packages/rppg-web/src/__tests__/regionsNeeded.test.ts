import {
	OWN_PULSE_EDGE_BPM,
	OWN_PULSE_LOW_BAND_BPM,
	OWN_PULSE_REST_BAND_MIN_SNR_DB,
	type OwnPulseEstimate,
	ownPulseVerdict,
	regionsNeeded,
} from "../pulseCheckCore";

// How many regions must carry a window's line, by rate: one from the edge up, all three under it; a line in the low
// band that not every region carries also needs the rest-band SNR bar.
const est = (bpm: number, regions: number[], snrDb = 1): OwnPulseEstimate =>
	({ bpm, bpmFine: bpm, snrDb, agreeing: regions }) as unknown as OwnPulseEstimate;
const run = (bpm: number, regions: number[], snrDb = 1) => ownPulseVerdict(Array.from({ length: 10 }, () => est(bpm, regions, snrDb))).verdict;

describe("regionsNeeded", () => {
	it("one region from the edge up, every region under it", () => {
		expect([OWN_PULSE_EDGE_BPM, OWN_PULSE_LOW_BAND_BPM]).toEqual([52, 58]);
		expect(regionsNeeded(OWN_PULSE_EDGE_BPM)).toBe(1);
		expect(regionsNeeded(72)).toBe(1);
		expect(regionsNeeded(OWN_PULSE_EDGE_BPM - 0.1)).toBe(3);
	});
	it("a line one region carries is proven at the usual bar; no region, never", () => {
		expect(run(72, [0], -2.5)).toBe("measured");
		expect(run(72, [], -2.5)).not.toBe("measured");
	});
	it("a resting rate of 56 in two regions is proven, at the rest-band bar", () => {
		expect(OWN_PULSE_REST_BAND_MIN_SNR_DB).toBe(-2);
		expect(run(56, [0, 1])).toBe("measured");
		expect(run(56, [0, 1], -2)).toBe("measured");
		expect(run(56, [0, 1], -2.5)).not.toBe("measured");
		// Every region behind it, or at 58 and over, the usual bar applies.
		expect(run(56, [0, 1, 2], -2.5)).toBe("measured");
		expect(run(60, [0, 1], -2.5)).toBe("measured");
	});
	it("under 52 needs all three regions and the edge bar", () => {
		expect(run(50, [0, 1])).not.toBe("measured");
		expect(run(50, [0, 1, 2], -1)).not.toBe("measured");
		expect(run(50, [0, 1, 2], 1)).toBe("measured");
	});
});
