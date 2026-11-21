/**
 * `@elata-biosciences/rppg-web/internal`: the pulse check's rules per device kind, its cause and progress, and the
 * recording of what it was fed with its replay, for hosts, test pages and replay tools.
 *
 * Outside the stability promise: any name here may change or go in a minor release. An app reads the reading and
 * the display from the root entry instead.
 */
export {
	type BrowserName,
	browserName,
	DISPLAY_BY_KIND,
	DISPLAY_TODAY,
	type DeviceClass,
	deviceClass,
	type Engine,
	engineOf,
	kindLevelCuts,
	localSpreadByDefault,
	trackerByDefault,
} from "./kindDefaults";
export {
	ADVICE_TEXT,
	type Advice,
	adviceFor,
	cameraStarved,
	type GuideCause,
	needsYou,
	PulseGuide,
	shownAfter,
} from "./pulseGuide";
export {
	type PulseCheckCause,
	pulseCheckCause,
	pulseCheckColourDamaged,
	pulseProgress,
	streakNeeded,
} from "./pulseCheck";
export {
	type PulseCheckInputEvent,
	type PulseCheckRecording,
	parsePulseCheckRecording,
	RecordingPulseCheck,
	replayPulseCheck,
	serializePulseCheckRecording,
} from "./pulseCheckRecording";
