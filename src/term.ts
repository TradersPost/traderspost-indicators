// The term structure of the VIX: what the options market expects over 9 days, 30 days, 3 months, 6 months and a year, and whether the near
// ones stand above the far ones.
import type { IndexHistory } from './history.ts'

/** The indices of the curve, the nearest first. */
export const TERM_INDEXES = ['VIX9D', 'VIX', 'VIX3M', 'VIX6M', 'VIX1Y'] as const
export type TermIndex = (typeof TERM_INDEXES)[number]

/** The four the state is made of. A day without one of them has no curve. The VIX1Y is drawn and nothing more. */
export const TERM_CORE = ['VIX9D', 'VIX', 'VIX3M', 'VIX6M'] as const

/** The neighbors that are compared, the near one first. */
export const TERM_PAIRS = [
    ['VIX9D', 'VIX'],
    ['VIX', 'VIX3M'],
    ['VIX3M', 'VIX6M'],
] as const

/** By how many of the three pairs have the near index above the far one: none, one, two or all. */
export const TERM_STATES = ['stable', 'caution', 'stressed', 'risky'] as const
export type TermState = (typeof TERM_STATES)[number]

/** How many earlier days the rank of a ratio needs before it is said. */
export const RANK_MIN_DAYS = 250

/** The curve as it closed on one day. */
export interface TermCurve {
    /** As `2026-12-30`. */
    day: string
    /** The close of each index. Only the VIX1Y can be missing. */
    closes: Record<TermIndex, number | null>
    /** How many of the three pairs have the near index above the far one. */
    inverted: 0 | 1 | 2 | 3
    state: TermState
    /** Whether the index of 9 days closed above that of 30 days: the first pair. */
    nearAbove: boolean
    /** The VIX divided by the VIX3M. Above 1 the nearer one is the higher. */
    ratio: number
    /** In percent, how many of the earlier days had a lower ratio. Null until there are `RANK_MIN_DAYS` earlier days. */
    rank: number | null
}

const stateOf = (inverted: number): TermState =>
    TERM_STATES[inverted] ?? 'risky'

/**
 * The curve of every day on which the four indices of the state closed, the oldest first. It is made of their histories, in any order, and
 * throws when one of the four is not among them.
 */
export class TermStructure {
    readonly curves: readonly TermCurve[]
    #days: string[]

    constructor(histories: readonly IndexHistory[]) {
        const of = new Map(histories.map(history => [history.index, history]))
        const core = TERM_CORE.map(index => {
            const history = of.get(index)
            if (history === undefined) {
                throw new Error(
                    `The term structure needs the closes of ${TERM_CORE.join(', ')}: ${index} is missing`,
                )
            }

            return history
        })
        const year = of.get('VIX1Y')
        const curves: TermCurve[] = []
        const ratios: number[] = []
        for (const { day } of core[0]?.closes ?? []) {
            const [near, month, quarter, half] = core.map(
                history => history.on(day)?.close,
            )
            if (
                near === undefined ||
                month === undefined ||
                quarter === undefined ||
                half === undefined
            ) {
                continue
            }
            const closes = {
                VIX9D: near,
                VIX: month,
                VIX3M: quarter,
                VIX6M: half,
                VIX1Y: year?.on(day)?.close ?? null,
            }
            const count = TERM_PAIRS.filter(
                ([first, second]) => closes[first] > closes[second],
            ).length
            const ratio = month / quarter
            curves.push({
                day,
                closes,
                inverted:
                    count === 3 ? 3 : count === 2 ? 2 : count === 1 ? 1 : 0,
                state: stateOf(count),
                nearAbove: near > month,
                ratio,
                rank:
                    ratios.length < RANK_MIN_DAYS
                        ? null
                        : (100 * ratios.filter(one => one < ratio).length) /
                          ratios.length,
            })
            ratios.push(ratio)
        }
        this.curves = curves
        this.#days = curves.map(({ day }) => day)
    }

    /** How many curves there are before a day, or up to and with it. */
    #count(day: string, withIt: boolean): number {
        let low = 0
        let high = this.#days.length
        while (low < high) {
            const middle = (low + high) >> 1
            const its = this.#days[middle] ?? ''
            if (its < day || (withIt && its === day)) {
                low = middle + 1
            } else {
                high = middle
            }
        }

        return low
    }

    get first(): TermCurve | null {
        return this.curves[0] ?? null
    }

    /** The newest curve. A day after it is not known yet. */
    get last(): TermCurve | null {
        return this.curves.at(-1) ?? null
    }

    /** The curve of exactly that day, or null when one of the four did not close on it. */
    on(day: string): TermCurve | null {
        const curve = this.curves[this.#count(day, true) - 1]

        return curve?.day === day ? curve : null
    }

    /**
     * The newest curve of a day before this one: what was known when this trading day started, and so all a test of that day may see. Its
     * `day` says how old it is. Null when there is none.
     */
    before(day: string): TermCurve | null {
        return this.curves[this.#count(day, false) - 1] ?? null
    }

    /** The curves from a day on, up to and with another one when it is given. */
    between(from: string, to?: string): readonly TermCurve[] {
        return this.curves.slice(
            this.#count(from, false),
            to === undefined ? undefined : this.#count(to, true),
        )
    }
}
