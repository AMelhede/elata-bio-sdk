/**
 * `@elata-biosciences/rppg-web/experimental`: reading while the page is hidden and the passive reading (session
 * options `backgroundFrames`, `backgroundEveryMs`, `passive`).
 *
 * Outside the stability promise: any name here, and those session options, may change or go in a minor release.
 */
export {
	BACKGROUND_HOLD_MS,
	BACKGROUND_MAX_BURST_MS,
	type BackgroundBurst,
} from "./backgroundFrames";
export {
	type PassiveOptions,
	type PassiveReading,
} from "./passiveReader";
