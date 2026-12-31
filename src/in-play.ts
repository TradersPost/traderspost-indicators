// In play: whether a market trades more and moves more than it normally has by this time of the day, and how much range a normal day still
// has to come from here. Every number of a bar is made of that bar and earlier ones only.
import { addDays, wallClock } from './clock.ts'

/** What is needed of a bar: when it started, in milliseconds, its prices and how much traded. A bar of Vela is one. */
export interface VolumeBar {
    time: number
    open: number
    high: number
    low: number
    close: number
    /** What traded in it. A bar without one counts as nothing traded. */
    volume?: number
}

/** The part of a day that is counted, on the clock of the time zone of the market. Minutes are counted from `from`. */
export interface InPlayHours {
    /** As `America/Chicago`. */
    timezone: string
    /** When the counting of a trading day starts, as `17:00`. A day that starts at noon or later is the trading day of the day after. */
    from: string
    /** How many minutes are counted from then on. */
    minutes: number
    /** After how many minutes the regular session opens. Before it, the range left is that of the whole regular session. */
    open: number
    /** Up to how many minutes the range left is measured: the close of the regular session. */
    until: number
    /** A session is one of the normal ones only when its first bar started within this many minutes. */
    startBy: number
    /** And only when it still traded this many minutes in or later, which leaves out a day that ended early. */
    tradesAt: number
}

/** Futures of the CME: from 17:00 in Chicago to 16:00 the day after, with the regular session from 8:30 to 15:15. */
export const FUTURES_DAY: InPlayHours = {
    timezone: 'America/Chicago',
    from: '17:00',
    minutes: 1380,
    open: 930,
    until: 1335,
    startBy: 10,
    tradesAt: 1320,
}

/** Stocks and funds in the United States, the regular session only: 9:30 to 16:00 in New York. */
export const STOCKS_DAY: InPlayHours = {
    timezone: 'America/New_York',
    from: '09:30',
    minutes: 390,
    open: 0,
    until: 390,
    startBy: 10,
    tradesAt: 380,
}

/** The same with the hours before and after the market: 4:00 to 20:00 in New York. Few stocks trade at 4:00, so a session only has to have started by 9:40. */
export const STOCKS_LONG_DAY: InPlayHours = {
    timezone: 'America/New_York',
    from: '04:00',
    minutes: 960,
    open: 330,
    until: 720,
    startBy: 340,
    tradesAt: 710,
}

/** What trades around the clock, as crypto: the day of the calendar in UTC. */
export const WHOLE_DAY: InPlayHours = {
    timezone: 'UTC',
    from: '00:00',
    minutes: 1440,
    open: 0,
    until: 1440,
    startBy: 10,
    tradesAt: 1430,
}

/** How many sessions the normal is made of. */
export const LOOKBACK = 20
/** From this score on a market is in play. */
export const IN_PLAY = 1.25
/** Under this one it is quiet. */
export const QUIET = 0.75

export type InPlayState = 'in play' | 'normal' | 'quiet'

export interface InPlayOptions {
    /** The hours that are counted. Those of the futures of the CME when left out. */
    hours?: InPlayHours
    /**
     * How long a step of the day is, in minutes: the numbers are worked out once for each step. Bars that are shorter are put together.
     * The open and the end of the hours count from the step they are in.
     */
    barMinutes: number
    /**
     * How long the bars themselves are, when they are shorter than a step. A bar then has the numbers of the last step that was over when
     * the bar was, so that it never shows what came after it. The length of a step when left out.
     */
    givenMinutes?: number
    /** How many sessions the normal is made of. `LOOKBACK` when left out. */
    lookback?: number
    inPlay?: number
    quiet?: number
}

/** The numbers at one bar. Null where they are not known: a bar outside of the hours, or a day without enough sessions before it. */
export interface InPlayValue {
    /** What traded so far today, divided by what normally has by this time. */
    rvol: number | null
    /** How much the price moved so far today, as the root of its summed squared moves, divided by what it normally has by this time. */
    rvlt: number | null
    /** The root of the two multiplied: 1 is a normal day so far. */
    score: number | null
    state: InPlayState | null
    /** The range a normal day still has to come from this time to the close of the regular session, in points. It is not adjusted by the score. */
    normalLeft: number | null
}

export interface InPlayDay {
    /** As `2026-12-31`. */
    day: string
    /** Whether it started on time and traded to the end, so that later days count it as a normal one. */
    isComplete: boolean
}

export interface InPlay {
    /** One for each bar, in the order of the bars. */
    values: InPlayValue[]
    /** The trading days the bars have, the oldest first. */
    days: InPlayDay[]
    /** The numbers of the newest bar that has a score, or null. */
    latest: InPlayValue | null
}

const NOTHING: InPlayValue = {
    rvol: null,
    rvlt: null,
    score: null,
    state: null,
    normalLeft: null,
}

const TIME_FORMAT = /^(\d{2}):(\d{2})$/

function minuteOf(text: string): number {
    const found = TIME_FORMAT.exec(text)
    if (found === null || Number(found[1]) > 23 || Number(found[2]) > 59) {
        throw new Error(`The start of the hours is a time as 17:00: ${text}`)
    }

    return Number(found[1]) * 60 + Number(found[2])
}

const known = (value: number): number | null =>
    Number.isFinite(value) ? value : null

/** What one trading day has at each step. */
interface Day {
    day: string
    volume: Float64Array
    open: Float64Array
    high: Float64Array
    low: Float64Array
    close: Float64Array
    has: Uint8Array
}

/** For each step, the mean of a number over the last sessions that count, as it was known before each day started. */
class Normal {
    #lookback: number
    #recent: Float64Array
    #count = 0
    #known: Float64Array
    #steps: number

    constructor(steps: number, lookback: number) {
        this.#steps = steps
        this.#lookback = lookback
        this.#recent = new Float64Array(steps * lookback)
        this.#known = new Float64Array(steps).fill(Number.NaN)
    }

    /** What is known before a day: one mean for each step. The array is only good until the next `add`. */
    get now(): Float64Array {
        return this.#known
    }

    /** A session that counts is over. A step whose mean can not be made keeps the one it had. */
    add(values: Float64Array): void {
        const at = this.#count % this.#lookback
        this.#count += 1
        for (let step = 0; step < this.#steps; step++) {
            this.#recent[step * this.#lookback + at] =
                values[step] ?? Number.NaN
        }
        if (this.#count < this.#lookback) {
            return
        }
        for (let step = 0; step < this.#steps; step++) {
            let sum = 0
            const start = step * this.#lookback
            for (let one = 0; one < this.#lookback; one++) {
                sum += this.#recent[start + one] ?? Number.NaN
            }
            if (!Number.isNaN(sum)) {
                this.#known[step] = sum / this.#lookback
            }
        }
    }
}

/**
 * The numbers at each bar. The bars are of one market, the oldest first, and go back far enough: a day has numbers only when the bars
 * have as many sessions that count before it as `lookback` says. It throws when the hours and the length of a step do not fit.
 */
export function inPlay(
    bars: readonly VolumeBar[],
    {
        hours = FUTURES_DAY,
        barMinutes,
        givenMinutes = barMinutes,
        lookback = LOOKBACK,
        inPlay: high = IN_PLAY,
        quiet = QUIET,
    }: InPlayOptions,
): InPlay {
    const from = minuteOf(hours.from)
    const steps = Math.floor(hours.minutes / barMinutes)
    const open = Math.floor(hours.open / barMinutes)
    const until = Math.floor(hours.until / barMinutes)
    if (
        !(barMinutes > 0) ||
        hours.minutes > 1440 ||
        until > steps ||
        open >= until
    ) {
        throw new Error(
            `The hours do not fit steps of ${barMinutes} minutes: ${hours.minutes} counted, open after ${hours.open}, until ${hours.until}`,
        )
    }
    if (!(lookback >= 1) || !Number.isInteger(lookback)) {
        throw new Error(`The lookback is a number of sessions: ${lookback}`)
    }
    const clock = wallClock(hours.timezone)
    const startsLate = from >= 720 ? 1 : 0

    // Where each bar is: its trading day, its step, and whether its step is over when the bar is.
    const days = new Map<string, Day>()
    const places: ({ day: Day; step: number; isLast: boolean } | null)[] = []
    for (const bar of bars) {
        const { day, minute } = clock(bar.time)
        const since = (minute - from + 1440) % 1440
        if (
            since >= steps * barMinutes ||
            !Number.isFinite(bar.close) ||
            !Number.isFinite(bar.high) ||
            !Number.isFinite(bar.low) ||
            !Number.isFinite(bar.open)
        ) {
            places.push(null)
            continue
        }
        // The day on which the counting started, and the one after it for a day that starts in the evening.
        const started = minute < from ? addDays(day, -1) : day
        const name = startsLate === 1 ? addDays(started, 1) : started
        let its = days.get(name)
        if (its === undefined) {
            its = {
                day: name,
                volume: new Float64Array(steps),
                open: new Float64Array(steps).fill(Number.NaN),
                high: new Float64Array(steps).fill(Number.NaN),
                low: new Float64Array(steps).fill(Number.NaN),
                close: new Float64Array(steps).fill(Number.NaN),
                has: new Uint8Array(steps),
            }
            days.set(name, its)
        }
        const step = Math.floor(since / barMinutes)
        if (its.has[step] === 1) {
            its.high[step] = Math.max(its.high[step] ?? bar.high, bar.high)
            its.low[step] = Math.min(its.low[step] ?? bar.low, bar.low)
        } else {
            its.has[step] = 1
            its.open[step] = bar.open
            its.high[step] = bar.high
            its.low[step] = bar.low
        }
        its.close[step] = bar.close
        const traded = bar.volume ?? 0
        its.volume[step] =
            (its.volume[step] ?? 0) + (Number.isFinite(traded) ? traded : 0)
        places.push({
            day: its,
            step,
            isLast: since + givenMinutes >= (step + 1) * barMinutes,
        })
    }

    const ordered = [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1))
    const normalVolume = new Normal(steps, lookback)
    const normalMoved = new Normal(steps, lookback)
    const normalLeft = new Normal(steps, lookback)
    const results = new Map<Day, InPlayValue[]>()
    const told: InPlayDay[] = []
    for (const day of ordered) {
        const traded = new Float64Array(steps)
        const moved = new Float64Array(steps)
        let volume = 0
        let squares = 0
        let before = Number.NaN
        let first = -1
        let last = -1
        for (let step = 0; step < steps; step++) {
            if (day.has[step] === 1) {
                if (first === -1) {
                    first = step
                    // The first bar of a session moves from its own open.
                    before = day.open[step] ?? Number.NaN
                }
                last = step
                const close = day.close[step] ?? Number.NaN
                squares += (close - before) ** 2
                before = close
            }
            volume += day.volume[step] ?? 0
            traded[step] = volume
            moved[step] = Math.sqrt(squares)
        }
        // The range from each step to the close of the regular session.
        const left = new Float64Array(steps).fill(Number.NaN)
        let highest = Number.NEGATIVE_INFINITY
        let lowest = Number.POSITIVE_INFINITY
        for (let step = until - 1; step >= 0; step--) {
            if (day.has[step] === 1) {
                highest = Math.max(highest, day.high[step] ?? highest)
                lowest = Math.min(lowest, day.low[step] ?? lowest)
            }
            left[step] =
                highest > lowest || highest === lowest
                    ? highest - lowest
                    : Number.NaN
        }
        for (let step = 0; step < open; step++) {
            left[step] = left[open] ?? Number.NaN
        }

        const volumes = normalVolume.now
        const moves = normalMoved.now
        const lefts = normalLeft.now
        const values: InPlayValue[] = []
        for (let step = 0; step < steps; step++) {
            const rvol = known(
                (traded[step] ?? 0) / (volumes[step] ?? Number.NaN),
            )
            const rvlt = known((moved[step] ?? 0) / (moves[step] ?? Number.NaN))
            const score =
                rvol === null || rvlt === null
                    ? null
                    : known(Math.sqrt(rvol * rvlt))
            values.push({
                rvol,
                rvlt,
                score,
                state:
                    score === null
                        ? null
                        : score >= high
                          ? 'in play'
                          : score < quiet
                            ? 'quiet'
                            : 'normal',
                normalLeft: known(lefts[step] ?? Number.NaN),
            })
        }
        results.set(day, values)

        const isComplete =
            first !== -1 &&
            first <= Math.floor(hours.startBy / barMinutes) &&
            last >= Math.floor(hours.tradesAt / barMinutes)
        told.push({ day: day.day, isComplete })
        if (isComplete) {
            normalVolume.add(traded)
            normalMoved.add(moved)
            normalLeft.add(left)
        }
    }

    const values = places.map(place => {
        if (place === null) {
            return NOTHING
        }
        const ofDay = results.get(place.day)
        const step = place.isLast ? place.step : place.step - 1

        return ofDay?.[step] ?? NOTHING
    })

    return {
        values,
        days: told,
        latest: values.findLast(value => value.score !== null) ?? null,
    }
}

/** Futures of the CME that trade from 17:00 to 16:00 in Chicago, by their root. The grains have other hours and are not here. */
const FUTURES_ROOTS = new Set(
    'ES MES NQ MNQ RTY M2K YM MYM CL MCL QM GC MGC SI SIL HG MHG NG PL PA ZB ZN ZF ZT UB 6E 6J 6B 6A 6C 6S M6E BTC MBT ETH MET'.split(
        ' ',
    ),
)
/** The month of a future and its year, as `H7`, `H27` or `H2027`, or the number of a continuous one, as `1!`. */
const CONTRACT = /^(?:[FGHJKMNQUVXZ](?:\d{1,2}|\d{4})|\d!)$/

/** What the chart of a symbol shows of a day, as Vela says it: only the regular session, or more. */
export type ShownSession = 'regular' | 'extended' | 'all' | undefined

/**
 * The hours to count for a symbol, by how it is written: a future of the CME as `MNQH2027`, `/ES` or `NQ1!`, what trades around the clock
 * as `BTC-USD` or `EUR/USD`, and a stock for anything else. An app that knows the asset class of a symbol says the hours itself.
 */
export function inPlayHoursOf(
    symbol: string,
    session?: ShownSession,
): InPlayHours {
    const name = symbol
        .trim()
        .toUpperCase()
        .replace(/^.*:/, '')
        .replace(/^[/$^]/, '')
    const root = [...FUTURES_ROOTS].find(
        one =>
            name === one ||
            (name.startsWith(one) && CONTRACT.test(name.slice(one.length))),
    )
    if (root !== undefined && !/^(?:BTC|ETH)$/.test(name)) {
        return FUTURES_DAY
    }
    if (/^[A-Z0-9]{2,10}[-/][A-Z]{3,4}$/.test(name)) {
        return WHOLE_DAY
    }

    return session === 'extended' || session === 'all'
        ? STOCKS_LONG_DAY
        : STOCKS_DAY
}
