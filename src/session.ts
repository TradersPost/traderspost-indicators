// The hours of a market: which trading day a moment belongs to, and what the last price of each regular session was.
import { addDays, wallClock } from './clock.ts'

/** The hours of a market, on the clock of its time zone. */
export interface Session {
    /** As `America/Chicago`. */
    timezone: string
    /** When the regular session opens, as `08:30`. */
    open: string
    /** When it is over, as `15:15`. A bar that starts then is not part of it. */
    close: string
    /**
     * When the next trading day starts, as `17:00`: what trades from then on belongs to the day after. `24:00` for a market whose trading day
     * is the day of the calendar.
     */
    dayStart: string
}

/**
 * Index futures of the CME, as ES, MES, NQ and MNQ: the regular session is 8:30 to 15:15 in Chicago, and the trading day starts at 17:00 the
 * evening before.
 */
export const INDEX_FUTURES: Session = {
    timezone: 'America/Chicago',
    open: '08:30',
    close: '15:15',
    dayStart: '17:00',
}

/** Stocks, funds and the cash indices in the United States: 9:30 to 16:00 in New York. What trades from 20:00 on belongs to the day after. */
export const STOCKS: Session = {
    timezone: 'America/New_York',
    open: '09:30',
    close: '16:00',
    dayStart: '20:00',
}

/** What is needed of a bar: when it started, in milliseconds, and its last price. A bar of Vela is one. */
export interface PriceBar {
    time: number
    close: number
}

/** The last price of the regular session of a day. */
export interface SessionClose {
    /** As `2026-12-30`. */
    day: string
    close: number
    /** When the bar it is from started, in milliseconds. A feed that stopped before the close shows here. Not there for a price from elsewhere. */
    time?: number
    /**
     * How many minutes before the close of the session that bar was over, when the length of the bars is known. More than nothing when the
     * bars are longer than what was left to the close, when the feed stopped, or when the session ended early, as before a holiday.
     */
    early?: number
}

const TIME_FORMAT = /^(\d{2}):(\d{2})$/

function minuteOf(text: string, name: string): number {
    const found = TIME_FORMAT.exec(text)
    const minute =
        found === null ? Number.NaN : Number(found[1]) * 60 + Number(found[2])
    if (found === null || Number(found[2]) > 59 || minute > 24 * 60) {
        throw new Error(`The ${name} of a session is a time as 08:30: ${text}`)
    }

    return minute
}

/** Tells the trading day of a moment and whether a bar is in the regular session. Make it once for many bars. */
export class SessionClock {
    readonly session: Session
    #clock: ReturnType<typeof wallClock>
    #open: number
    #close: number
    #dayStart: number

    constructor(session: Session = INDEX_FUTURES) {
        this.session = session
        this.#clock = wallClock(session.timezone)
        this.#open = minuteOf(session.open, 'open')
        this.#close = minuteOf(session.close, 'close')
        this.#dayStart = minuteOf(session.dayStart, 'day start')
        if (this.#open >= this.#close || this.#close > this.#dayStart) {
            throw new Error(
                `A session opens before it closes, and the next day starts no earlier: ${session.open}, ${session.close}, ${session.dayStart}`,
            )
        }
    }

    /**
     * The trading day of a moment, as `2026-12-31`. What trades after the start of the next day belongs to that one, and what would fall on a
     * Saturday or a Sunday belongs to the Monday.
     */
    dayOf(time: number): string {
        const { day, minute, weekday } = this.#clock(time)
        const late = minute >= this.#dayStart ? 1 : 0
        // 6 is a Saturday and 7 a Sunday. 8 is the evening of a Sunday, which is the Monday already.
        const its = weekday + late
        const more = its === 6 ? 2 : its === 7 ? 1 : 0

        return late + more === 0 ? day : addDays(day, late + more)
    }

    /**
     * The day whose regular session a bar is part of, or null. With the length of the bar it also has to be over when the session is, so that
     * its last price is one of the session.
     */
    regularDayOf(time: number, barMinutes = 0): string | null {
        const { day, minute, weekday } = this.#clock(time)

        return weekday <= 5 &&
            minute >= this.#open &&
            minute < this.#close &&
            minute + barMinutes <= this.#close
            ? day
            : null
    }

    /** How many minutes after a moment the regular session of its day is over. */
    minutesToClose(time: number): number {
        return this.#close - this.#clock(time).minute
    }
}

export interface SessionOptions {
    /** The hours of the market. Those of the index futures of the CME when left out. */
    session?: Session
    /**
     * How long a bar is. With it, a bar that is not over when the regular session is does not count, as the one of 15:00 on a chart of 30
     * minutes. Without it every bar that starts in the session counts.
     */
    barMinutes?: number
}

/**
 * The last price of each regular session the bars have, the oldest first. A day without a bar in those hours has none: nothing is made up
 * for a holiday.
 */
export function sessionCloses(
    bars: readonly PriceBar[],
    { session, barMinutes }: SessionOptions = {},
): SessionClose[] {
    const clock = new SessionClock(session)
    const last = new Map<string, PriceBar>()
    for (const bar of bars) {
        if (!Number.isFinite(bar.close)) {
            continue
        }
        const day = clock.regularDayOf(bar.time, barMinutes)
        if (day !== null) {
            const before = last.get(day)
            if (before === undefined || bar.time >= before.time) {
                last.set(day, bar)
            }
        }
    }

    return [...last]
        .map(([day, { close, time }]) => ({
            day,
            close,
            time,
            ...(barMinutes === undefined
                ? {}
                : { early: clock.minutesToClose(time) - barMinutes }),
        }))
        .sort((a, b) => (a.day < b.day ? -1 : 1))
}

/** Whether the days are in order, the oldest first, and none is there twice. */
export function areInOrder(days: readonly { day: string }[]): boolean {
    return days.every(
        ({ day }, at) => at === 0 || (days[at - 1]?.day ?? '') < day,
    )
}
