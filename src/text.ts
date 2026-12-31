// What is said of an expected move, in English. An app with words of its own leaves this out.
import type { InPlayValue } from './in-play.ts'
import type { ExpectedMove } from './move.ts'
import type { TermCurve } from './term.ts'

/** The name of the indicator on a chart, and of its settings. */
export const TITLES = {
    indicator: 'Expected move',
    short: 'Expected move',
    upper: 'Upper',
    lower: 'Lower',
    index: 'Index',
    auto: 'Auto',
    color: 'Color',
    width: 'Width',
    labels: 'Labels',
    term: 'VIX term structure',
    year: 'VIX1Y',
    shade: 'Shade by state',
    inPlay: 'In Play',
    score: 'Score',
    rvol: 'Relative volume',
    rvlt: 'Relative volatility',
    normalLeft: 'Normal range left',
    parts: 'Volume and volatility',
    inPlayFrom: 'In play from',
    quietUnder: 'Quiet under',
}

/** The states of the term structure of the VIX, and those of In Play. */
export const STATES = {
    stable: 'Stable',
    caution: 'Caution',
    stressed: 'Stressed',
    risky: 'Risky',
    'in play': 'In play',
    normal: 'Normal',
    quiet: 'Quiet',
}

/** The name of the band of one index in a list of indicators, as "Expected move, VIX". */
export const indicatorOf = (index: string): string =>
    `${TITLES.indicator}, ${index}`

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
]

/** `2026-11-26` as `Thu Nov 26 2026`. */
export function dayText(day: string): string {
    const date = new Date(`${day}T00:00:00Z`)
    if (Number.isNaN(date.getTime())) {
        return day
    }

    return `${WEEKDAYS[date.getUTCDay()]} ${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()} ${date.getUTCFullYear()}`
}

/** A move in points: whole from 100 on, with one decimal from 10 on, and with two below that. */
export function moveText(move: number, digits?: number): string {
    const size = Math.abs(move)

    return size.toFixed(digits ?? (size >= 100 ? 0 : size >= 10 ? 1 : 2))
}

/** What stands at an edge of the band: `VXN +597` at the upper one and `VXN -597` at the lower one. */
export function bandText(
    index: string,
    move: number,
    side: 'upper' | 'lower',
    digits?: number,
): string {
    return `${index} ${side === 'upper' ? '+' : '-'}${moveText(move, digits)}`
}

/** Why the band of a day is not made of the close it should be, or null when it is. */
export function staleText(index: string, move: ExpectedMove): string | null {
    const { stale } = move
    if (stale === null) {
        return null
    }
    const why =
        stale.reason === 'behind'
            ? `The history of ${index} ends before ${dayText(stale.missing)}`
            : `${index} has no close for ${dayText(stale.missing)}`

    return move.index === null
        ? `${why}: no band`
        : `${why}: the close of ${dayText(move.index.day)} is used`
}

/** In one line: the day, the index, the move and the band, and what is wrong with it. */
export function moveLine(index: string, move: ExpectedMove): string {
    const { band, reference } = move
    const stale = staleText(index, move)
    const skipped =
        move.skipped.length === 0
            ? null
            : `The prices have no regular session for ${move.skipped.map(dayText).join(', ')}`
    const main =
        band === null || move.index === null
            ? `${dayText(move.day)}: no expected move`
            : `${dayText(move.day)}: ${index} ${move.index.close.toFixed(2)}, ${moveText(band.move)} points around ${reference.close} of ${dayText(reference.day)}, ${band.lower.toFixed(2)} to ${band.upper.toFixed(2)}`

    const early =
        reference.early === undefined || reference.early <= 0
            ? null
            : `That price is from ${reference.early} minutes before the close of the session`

    return [main, stale, skipped, early]
        .filter(part => part !== null)
        .join('. ')
}

/** The title of the pane of the term structure: its state, and that the index of 9 days is above that of 30 when it is. */
export function termTitle(curve: TermCurve | null): string {
    return curve === null
        ? TITLES.term
        : `${TITLES.term}, ${STATES[curve.state]}${curve.nearAbove ? ', VIX9D above VIX' : ''}`
}

/** In one line: the day, the state and the closes, the nearest first. */
export function termLine(curve: TermCurve): string {
    const closes = Object.entries(curve.closes)
        .filter(([, close]) => close !== null)
        .map(([index, close]) => `${index} ${close?.toFixed(2)}`)
        .join(', ')

    return `${dayText(curve.day)}: ${STATES[curve.state]}, ${curve.inverted} of 3 pairs inverted. ${closes}. VIX / VIX3M ${curve.ratio.toFixed(3)}${curve.rank === null ? '' : `, above ${curve.rank.toFixed(0)}% of the earlier days`}`
}

/** The title of the pane of In Play: the state, and the range a normal day still has to come. */
export function inPlayTitle(value: InPlayValue | null): string {
    return value === null || value.state === null
        ? TITLES.inPlay
        : `${TITLES.inPlay}, ${STATES[value.state].toLowerCase()}${value.normalLeft === null ? '' : `, normal range left ${moveText(value.normalLeft)}`}`
}
