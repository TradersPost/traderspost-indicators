// Everything of `@traderspost/indicators/vela`: each indicator as one of Vela. The numbers come from the calculations. These files only
// hand them to Vela.
export { Indicators, type IndicatorsOptions } from './vela-all.ts'
export {
    BAND_COLOR,
    EXPECTED_MOVE,
    ExpectedMoveIndicator,
    type ExpectedMoveOptions,
    type ShownBand,
} from './vela-expected-move.ts'
export {
    IN_PLAY_COLORS,
    IN_PLAY_INDICATOR,
    InPlayIndicator,
    type InPlayIndicatorOptions,
    type ShownInPlay,
} from './vela-in-play.ts'
export {
    type ShownTerm,
    TERM_COLORS,
    TERM_SHADES,
    TERM_STRUCTURE,
    TermStructureIndicator,
    type TermStructureOptions,
} from './vela-term.ts'
