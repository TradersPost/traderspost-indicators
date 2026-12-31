// What the tests share: the recorded files, and bars made at known times in Chicago.
import { readFileSync } from 'node:fs'
import { type PriceBar, parseHistory } from '../src/index.ts'

const FIXTURES = new URL('./fixtures/', import.meta.url)

/** The text of a recorded file. */
export const fixture = (name: string): string =>
    readFileSync(new URL(name, FIXTURES), 'utf8')

/** The recorded part of a daily file of Cboe: 31 August to 30 December 2026. */
export const recorded = (index: 'VIX' | 'VXN') =>
    parseHistory(index, fixture(`${index}_History.csv`))

/** A day as Python worked it out. This package made none of these numbers. */
export interface ReferenceDay {
    day: string
    referenceDay: string
    reference: number
    indexDay: string
    index: number
    move: number
    upper: number
    lower: number
}

interface Reference {
    about: string
    MNQH7: { index: 'VXN'; days: ReferenceDay[] }
    MNQZ6: { index: 'VXN'; days: ReferenceDay[] }
    MESH7: { index: 'VIX'; days: ReferenceDay[] }
}

export const reference = JSON.parse(fixture('reference.json')) as Reference

/**
 * A time on the clock in Chicago in 2026, in milliseconds. The clocks there were an hour ahead from 8 March to 1 November, which is
 * written down here and not asked of `Intl`, so that a test does not check the package with itself.
 */
export function chicago(day: string, time: string): number {
    const hours = day >= '2026-03-08' && day < '2026-11-01' ? 5 : 6

    return Date.parse(`${day}T${time}:00Z`) + hours * 3_600_000
}

const weekdayOf = (day: string): number =>
    new Date(`${day}T00:00:00Z`).getUTCDay()

const dayBefore = (day: string): string =>
    new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000)
        .toISOString()
        .slice(0, 10)

/** Days on which the futures stopped at noon in Chicago. */
const HALF_DAYS = new Set(['2026-11-26', '2026-12-24'])

/**
 * Bars of one minute as a feed of futures has them, for the days of a reference: for each trading day one of the evening before and one of
 * the night, and for each regular session some up to its last minute, which closes at the price Python used, and some after it at other
 * prices.
 */
export function barsOf(days: readonly ReferenceDay[]): PriceBar[] {
    const bars: PriceBar[] = []
    const sessions = new Map(
        days.map(({ referenceDay, reference }) => [referenceDay, reference]),
    )
    for (const [day, close] of sessions) {
        const last = HALF_DAYS.has(day) ? '11:59' : '15:14'
        bars.push(
            { time: chicago(day, '08:30'), close: close - 40 },
            { time: chicago(day, '10:15'), close: close + 55.5 },
            { time: chicago(day, last), close },
        )
        if (!HALF_DAYS.has(day)) {
            // Not of the regular session any more.
            bars.push(
                { time: chicago(day, '15:15'), close: close + 7.25 },
                { time: chicago(day, '15:59'), close: close - 12.5 },
            )
        }
    }
    for (const { day, reference: close } of days) {
        const evening = dayBefore(day)
        // Nothing trades on the evening of a Friday or a Saturday. That of a Sunday belongs to the Monday.
        if (weekdayOf(evening) !== 5 && weekdayOf(evening) !== 6) {
            bars.push({ time: chicago(evening, '17:00'), close: close + 3 })
        }
        bars.push({ time: chicago(day, '03:00'), close: close - 21 })
    }

    return bars.sort((a, b) => a.time - b.time)
}
