// The daily closes of a volatility index, as the VIX or the VXN.
import { isDay } from './clock.ts'

/** The close of an index on a day. */
export interface IndexClose {
    /** As `2026-12-30`. */
    day: string
    /** In percent a year, as 23.05. */
    close: number
}

/** A history as it goes from a server to a page: each close is a day and a number. */
export interface HistoryJSON {
    index: string
    closes: [day: string, close: number][]
}

const NAME_FORMAT = /^[A-Z][A-Z0-9]{1,11}$/

/** The name of an index as Cboe writes it, as `VXN`. It throws for what can not be one. */
export function indexName(name: string): string {
    const upper = name.trim().toUpperCase()
    if (!NAME_FORMAT.test(upper)) {
        throw new Error(`Not the name of an index as VIX or VXN: ${name}`)
    }

    return upper
}

/** The closes of one index, the oldest first, with one close a day. */
export class IndexHistory {
    readonly index: string
    readonly closes: readonly IndexClose[]
    #days: string[]

    /** The closes can come in any order. Of two for the same day the first one is kept. */
    constructor(index: string, closes: readonly IndexClose[]) {
        this.index = indexName(index)
        const seen = new Set<string>()
        const kept: IndexClose[] = []
        for (const { day, close } of closes) {
            if (!isDay(day)) {
                throw new Error(
                    `A close of ${this.index} has no day as 2026-12-31: ${day}`,
                )
            }
            if (!Number.isFinite(close) || close <= 0) {
                throw new Error(
                    `The close of ${this.index} on ${day} is not a number above zero: ${close}`,
                )
            }
            if (!seen.has(day)) {
                seen.add(day)
                kept.push({ day, close })
            }
        }
        this.closes = kept.sort((a, b) => (a.day < b.day ? -1 : 1))
        this.#days = this.closes.map(({ day }) => day)
    }

    get first(): IndexClose | null {
        return this.closes[0] ?? null
    }

    /** The newest close. A day after it is not known yet. */
    get last(): IndexClose | null {
        return this.closes.at(-1) ?? null
    }

    /** How many closes there are up to and with a day. */
    #through(day: string): number {
        let low = 0
        let high = this.#days.length
        while (low < high) {
            const middle = (low + high) >> 1
            if ((this.#days[middle] ?? '') <= day) {
                low = middle + 1
            } else {
                high = middle
            }
        }

        return low
    }

    /** The close of exactly that day, or null when the index has none for it. */
    on(day: string): IndexClose | null {
        const close = this.onOrBefore(day)

        return close?.day === day ? close : null
    }

    /** The newest close that is not after a day, or null when there is none. */
    onOrBefore(day: string): IndexClose | null {
        return this.closes[this.#through(day) - 1] ?? null
    }

    /** The closes after one day and before another, without those two days. */
    between(after: string, before: string): readonly IndexClose[] {
        return this.closes
            .slice(this.#through(after))
            .filter(({ day }) => day < before)
    }

    /** The same from a day on, for a page that does not need all the years. */
    since(day: string): IndexHistory {
        return new IndexHistory(
            this.index,
            this.closes.filter(close => close.day >= day),
        )
    }

    toJSON(): HistoryJSON {
        return {
            index: this.index,
            closes: this.closes.map(({ day, close }) => [day, close]),
        }
    }

    /** Reads what `toJSON` wrote, as a page gets it from a server. It throws for anything else. */
    static fromJSON(value: unknown): IndexHistory {
        if (
            typeof value !== 'object' ||
            value === null ||
            !('index' in value) ||
            typeof value.index !== 'string' ||
            !('closes' in value) ||
            !Array.isArray(value.closes)
        ) {
            throw new Error(
                'A history has the name of an index and its closes: { index, closes }',
            )
        }
        const rows: unknown[] = value.closes

        return new IndexHistory(
            value.index,
            rows.map(row => {
                if (
                    !Array.isArray(row) ||
                    typeof row[0] !== 'string' ||
                    typeof row[1] !== 'number'
                ) {
                    throw new Error(
                        'Each close of a history is a day and a number: ["2026-12-30", 23.05]',
                    )
                }

                return { day: row[0], close: row[1] }
            }),
        )
    }
}
