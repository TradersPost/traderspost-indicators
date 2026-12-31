// What a chart draws of the expected moves: the upper and the lower edge at each bar, and from where to where each day goes.
import type { Band, ExpectedMove, ExpectedMoves } from './move.ts'
import type { PriceBar } from './session.ts'

/** The band of one trading day on a chart. */
export interface BandSpan {
    move: ExpectedMove
    band: Band
    /** The time of the first bar of the trading day, in milliseconds. A chart names the band there. */
    from: number
    /** The time of its last bar. */
    to: number
}

/** The two lines, with one value for each bar in the order of the bars. Null where a bar has no band. */
export interface BandLines {
    upper: (number | null)[]
    lower: (number | null)[]
    /** One for each trading day with a band, the oldest first. */
    spans: BandSpan[]
}

/** The edges of the band at each bar. Every bar of a trading day has the same two prices, as they were known before the day started. */
export function bandLines(
    bars: readonly PriceBar[],
    moves: ExpectedMoves,
): BandLines {
    const lines: BandLines = { upper: [], lower: [], spans: [] }
    let span: BandSpan | null = null
    let day = ''
    for (const { time } of bars) {
        const its = moves.dayOf(time)
        if (its !== day) {
            const move = moves.of(its)
            const band = move?.band ?? null
            span =
                move === null || band === null
                    ? null
                    : { move, band, from: time, to: time }
            if (span !== null) {
                lines.spans.push(span)
            }
            day = its
        }
        if (span !== null) {
            span.to = time
        }
        lines.upper.push(span?.band.upper ?? null)
        lines.lower.push(span?.band.lower ?? null)
    }

    return lines
}
