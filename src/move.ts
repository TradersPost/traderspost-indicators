// The expected move of a trading day: the last price of the regular session before it, and the close of the index on that same day.
import type { IndexClose, IndexHistory } from './history.ts'
import {
    areInOrder,
    type PriceBar,
    SessionClock,
    type SessionClose,
    type SessionOptions,
    sessionCloses,
} from './session.ts'

/** An index is in percent a year. Divided by 16, about the square root of the 252 trading days of a year, it is the percent of one day. */
export const DAY_DIVISOR = 16

/** How far the options market expects a price to go in one day, as one standard deviation. */
export interface Band {
    /** The move in percent of the price, as 1.44. */
    percent: number
    /** The same in points of the price. */
    move: number
    upper: number
    lower: number
}

/** The band around a price for the close of an index: the price times 1 plus and minus the index divided by 1600. */
export function bandOf(price: number, index: number): Band {
    const move = (price * index) / (DAY_DIVISOR * 100)

    return {
        percent: index / DAY_DIVISOR,
        move,
        upper: price + move,
        lower: price - move,
    }
}

/** The index has no close for the day of the reference. */
export interface Stale {
    /** The day it has none for, as `2026-11-26`. */
    missing: string
    /**
     * `behind`: the history ends before that day, so a newer file may have it. `gap`: the history goes on after that day without it, as on a
     * holiday of the options market on which the futures traded.
     */
    reason: 'behind' | 'gap'
}

/** The expected move of one trading day. All of it was known before that day started. */
export interface ExpectedMove {
    /** The trading day it is for, as `2026-12-31`. */
    day: string
    /** The regular session before that day, and its last price. */
    reference: SessionClose
    /**
     * The close of the index the band is made of: that of the day of the reference, or an older one when `stale` says so. Null when there is
     * none to use.
     */
    index: IndexClose | null
    /** Null when there is no close of the index to use. */
    band: Band | null
    /** Why the close of the index is not that of the day of the reference. Null when it is. */
    stale: Stale | null
    /**
     * Days after the reference and before this day on which the index closed, although the prices have no regular session for them. The
     * reference is then older than the session before the day, as with a hole in the bars. Mostly empty.
     */
    skipped: readonly string[]
}

export interface MoveOptions {
    /**
     * What to do when the index has no close for the day of the reference. `earlier` uses the newest one before it and says so in `stale`,
     * which is what happens when nothing is said. `nothing` gives no band for that day.
     */
    whenMissing?: 'earlier' | 'nothing'
}

function lastBefore(
    closes: readonly SessionClose[],
    day: string,
): SessionClose | null {
    let low = 0
    let high = closes.length
    while (low < high) {
        const middle = (low + high) >> 1
        if ((closes[middle]?.day ?? '') < day) {
            low = middle + 1
        } else {
            high = middle
        }
    }

    return closes[low - 1] ?? null
}

function moveOf(
    day: string,
    reference: SessionClose,
    history: IndexHistory,
    whenMissing: 'earlier' | 'nothing',
): ExpectedMove {
    const exact = history.on(reference.day)
    const last = history.last
    const stale: Stale | null =
        exact === null
            ? {
                  missing: reference.day,
                  reason:
                      last === null || last.day < reference.day
                          ? 'behind'
                          : 'gap',
              }
            : null
    const index =
        exact ??
        (whenMissing === 'earlier' ? history.onOrBefore(reference.day) : null)

    return {
        day,
        reference,
        index,
        band: index === null ? null : bandOf(reference.close, index.close),
        stale,
        skipped: history.between(reference.day, day).map(close => close.day),
    }
}

function inOrder(closes: readonly SessionClose[]): readonly SessionClose[] {
    if (!areInOrder(closes)) {
        throw new Error(
            'The closes of the sessions have to be in order, the oldest first, with one a day',
        )
    }

    return closes
}

/**
 * The expected move of a trading day from the last prices of the regular sessions, the oldest first. Only a session before that day is used,
 * never the one of the day itself. Null when there is no session before it.
 */
export function expectedMove(
    day: string,
    closes: readonly SessionClose[],
    history: IndexHistory,
    { whenMissing = 'earlier' }: MoveOptions = {},
): ExpectedMove | null {
    const reference = lastBefore(inOrder(closes), day)

    return reference === null
        ? null
        : moveOf(day, reference, history, whenMissing)
}

/** The expected moves of the trading days of some bars. */
export class ExpectedMoves {
    /** The name of the index, as `VXN`. */
    readonly index: string
    /** One for each trading day that has a regular session before it, the oldest first. */
    readonly days: readonly ExpectedMove[]
    #byDay: Map<string, ExpectedMove>
    #clock: SessionClock

    constructor(
        index: string,
        days: readonly ExpectedMove[],
        clock: SessionClock,
    ) {
        this.index = index
        this.days = days
        this.#byDay = new Map(days.map(move => [move.day, move]))
        this.#clock = clock
    }

    /** That of a trading day, as `2026-12-31`, or null. */
    of(day: string): ExpectedMove | null {
        return this.#byDay.get(day) ?? null
    }

    /** That of the trading day a moment belongs to, or null. */
    at(time: number): ExpectedMove | null {
        return this.of(this.#clock.dayOf(time))
    }

    /** The trading day of a moment in the hours of these bars. */
    dayOf(time: number): string {
        return this.#clock.dayOf(time)
    }

    /** That of the newest trading day, or null when there is none. */
    get latest(): ExpectedMove | null {
        return this.days.at(-1) ?? null
    }
}

export interface MovesOptions extends SessionOptions, MoveOptions {
    /**
     * The last prices of the regular sessions from elsewhere, the oldest first, when the bars can not tell them: daily bars, or bars that are
     * not over when the session is. The bars then only say which trading days there are.
     */
    closes?: readonly SessionClose[]
}

/**
 * The expected move of each trading day the bars have. The last price of a regular session comes from the bars, so they should be over when
 * the session is: bars of 1, 5 or 15 minutes are for a session that ends at 15:15.
 */
export function expectedMoves(
    bars: readonly PriceBar[],
    history: IndexHistory,
    options: MovesOptions = {},
): ExpectedMoves {
    const { session, whenMissing = 'earlier' } = options
    const clock = new SessionClock(session)
    const closes = inOrder(options.closes ?? sessionCloses(bars, options))
    const days = new Set<string>()
    for (const { time } of bars) {
        days.add(clock.dayOf(time))
    }
    const moves: ExpectedMove[] = []
    for (const day of [...days].sort()) {
        const reference = lastBefore(closes, day)
        if (reference !== null) {
            moves.push(moveOf(day, reference, history, whenMissing))
        }
    }

    return new ExpectedMoves(history.index, moves, clock)
}
