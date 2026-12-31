// All the indicators of this package for an app with a Vela chart, in one call. The closes of Cboe that two of them need are asked of the
// server of the app when a chart first shows one of the two, and not before.
import { IndexHistory } from './history.ts'
import { TERM_INDEXES } from './term.ts'
import {
    ExpectedMoveIndicator,
    type ExpectedMoveOptions,
} from './vela-expected-move.ts'
import { InPlayIndicator, type InPlayIndicatorOptions } from './vela-in-play.ts'
import {
    TermStructureIndicator,
    type TermStructureOptions,
} from './vela-term.ts'

const DAY = 86_400_000

export interface IndicatorsOptions {
    /**
     * Where the server of the app answers with the closes of an index, as the handler of `@traderspost/indicators/node` does. `/volatility`
     * when left out. Null for an app that gives the closes itself, with `setHistory` of the two indicators.
     */
    closes?: string | null
    /** How many years of closes are asked for. 3 when left out. */
    years?: number
    /** After how long the closes of an index a chart still shows are asked for again, in milliseconds. An hour when left out. */
    freshFor?: number
    /** After how long closes that could not be had are asked for again, in milliseconds. Five minutes when left out. */
    retryAfter?: number
    expectedMove?: ExpectedMoveOptions
    termStructure?: TermStructureOptions
    inPlay?: InPlayIndicatorOptions
    /** What asks the server, for a test. That of the browser when left out. */
    fetch?: typeof fetch
    /** The time now in milliseconds, for a test. */
    now?: () => number
}

/**
 * The expected move, the term structure of the VIX and In Play, all told to Vela. Make one before the charts are built: then each is in
 * the list of indicators of a chart, and a chart that had one gets it back. Nothing is asked of the server until a chart shows the
 * expected move or the term structure, and then only the indices that chart needs.
 */
export class Indicators {
    readonly expectedMove: ExpectedMoveIndicator
    readonly termStructure: TermStructureIndicator
    readonly inPlay: InPlayIndicator
    #options: IndicatorsOptions
    /** When each index was last asked for, and whether the answer is still awaited or was none. */
    #asked = new Map<
        string,
        { at: number; isWaiting: boolean; isFailed: boolean }
    >()
    #stops: (() => void)[] = []

    constructor(options: IndicatorsOptions = {}) {
        this.#options = options
        this.expectedMove = new ExpectedMoveIndicator(options.expectedMove)
        this.termStructure = new TermStructureIndicator(options.termStructure)
        this.inPlay = new InPlayIndicator(options.inPlay)
        if (options.closes !== null) {
            this.#stops = [
                this.expectedMove.subscribe(() => this.#look()),
                this.termStructure.subscribe(() => this.#look()),
            ]
        }
    }

    /** The names Vela knows them by. */
    get types(): readonly string[] {
        return [
            ...this.expectedMove.types,
            this.termStructure.type,
            this.inPlay.type,
        ]
    }

    /** Takes them away from Vela, and asks the server for nothing more. */
    unregister(): void {
        for (const stop of this.#stops) {
            stop()
        }
        this.#stops = []
        this.expectedMove.unregister()
        this.termStructure.unregister()
        this.inPlay.unregister()
    }

    /** Asks for the closes of each index a chart shows now, when they were not asked for yet or not for a long time. */
    #look(): void {
        const needed = new Set<string>()
        for (const { index } of this.expectedMove.shown) {
            if (index !== null) {
                needed.add(index)
            }
        }
        if (this.termStructure.shown.length > 0) {
            for (const index of TERM_INDEXES) {
                needed.add(index)
            }
        }
        const now = (this.#options.now ?? Date.now)()
        const { freshFor = 3_600_000, retryAfter = 300_000 } = this.#options
        for (const index of needed) {
            const asked = this.#asked.get(index)
            if (
                asked === undefined ||
                (!asked.isWaiting &&
                    now - asked.at >= (asked.isFailed ? retryAfter : freshFor))
            ) {
                this.#ask(index, now)
            }
        }
    }

    #ask(index: string, now: number): void {
        const asked = { at: now, isWaiting: true, isFailed: false }
        this.#asked.set(index, asked)
        const base = (this.#options.closes ?? '/volatility').replace(/\/+$/, '')
        const from = new Date(now - (this.#options.years ?? 3) * 365 * DAY)
            .toISOString()
            .slice(0, 10)
        const ask = this.#options.fetch ?? fetch
        ask(`${base}/${encodeURIComponent(index)}?from=${from}`)
            .then(async answer => {
                if (!answer.ok) {
                    throw new Error(`The server answered ${answer.status}`)
                }
                const history = IndexHistory.fromJSON(await answer.json())
                asked.isWaiting = false
                this.expectedMove.setHistory(history)
                this.termStructure.setHistory(history)
            })
            .catch(() => {
                // Without the closes there is no band and no curve, and the chart is as it was. They are asked for again later.
                asked.isWaiting = false
                asked.isFailed = true
            })
    }
}
