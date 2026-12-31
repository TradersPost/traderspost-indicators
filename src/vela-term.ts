// The term structure of the VIX in a pane of a Vela chart: a line for each index, as it closed before each trading day started.
import type { IndicatorHandle, Vela } from '@luxalgo/vela'
import {
    type InputValue,
    type NativeIndicator,
    type NativeIndicatorContext,
    registerNativeIndicator,
    stableSeriesId,
    timeframeToMs,
    unregisterNativeIndicator,
} from '@luxalgo/vela/plugin'
import type { IndexHistory } from './history.ts'
import { type Market, marketOf } from './markets.ts'
import { INDEX_FUTURES, type Session, SessionClock } from './session.ts'
import {
    TERM_CORE,
    TERM_INDEXES,
    type TermCurve,
    type TermIndex,
    type TermState,
    TermStructure,
} from './term.ts'
import { TITLES, termTitle } from './text.ts'
import { Shown } from './vela-shown.ts'

/** The name Vela knows the indicator by. */
export const TERM_STRUCTURE = 'traderspost.vix-term-structure'

/** The color of each line: the nearer the index, the warmer. */
export const TERM_COLORS: Record<TermIndex, string> = {
    VIX9D: '#FF5252',
    VIX: '#FF9800',
    VIX3M: '#FFD54F',
    VIX6M: '#4FC3F7',
    VIX1Y: '#7986CB',
}

/** What is behind the lines for each state. A stable curve has nothing behind it. */
export const TERM_SHADES: Record<TermState, string | null> = {
    stable: null,
    caution: 'rgba(255, 193, 7, 0.10)',
    stressed: 'rgba(255, 152, 0, 0.16)',
    risky: 'rgba(244, 67, 54, 0.20)',
}

const DAY = 86_400_000

type Inputs = Record<string, InputValue>

export interface TermStructureOptions {
    /** Another name for Vela, when a page has two of these with different options. */
    type?: string
    /** The market of the symbol of a chart, for its hours. `marketOf` when left out. */
    marketOf?: (symbol: string) => Market | null
    /** The hours of a symbol without a market. Those of the index futures when left out. */
    session?: Session
    colors?: Partial<Record<TermIndex, string>>
    /** What is behind the lines for each state, or null for nothing. */
    shades?: Partial<Record<TermState, string | null>>
}

/** What a chart shows of the term structure. */
export interface ShownTerm {
    symbol: string
    /** The curve of the newest bar: the one that was known when its trading day started. Null without one. */
    latest: TermCurve | null
    /** Why nothing is drawn, or null. `no history`: the closes of the four indices of the state were not all given yet. */
    missing: 'no history' | null
}

/**
 * The term structure of the VIX as an indicator of Vela, in a pane of its own. Make one before the charts are built, give it the closes of
 * VIX9D, VIX, VIX3M and VIX6M, and of VIX1Y when there are any, and add it to a chart, or let the person add it in the menu.
 */
export class TermStructureIndicator {
    readonly type: string
    #options: TermStructureOptions
    #histories = new Map<string, IndexHistory>()
    #term: TermStructure | null = null
    #running = new Set<() => void>()
    #shown = new Shown<ShownTerm>()

    constructor(options: TermStructureOptions = {}) {
        this.#options = options
        this.type = options.type ?? TERM_STRUCTURE
        registerNativeIndicator({
            type: this.type,
            title: TITLES.term,
            shortTitle: TITLES.term,
            paneHint: 'new',
            overlay: false,
            inputsSchema: () => [
                {
                    key: 'year',
                    title: TITLES.year,
                    type: 'bool',
                    defval: true,
                },
                {
                    key: 'shade',
                    title: TITLES.shade,
                    type: 'bool',
                    defval: true,
                },
            ],
            defaultInputs: () => ({ year: true, shade: true }),
            create: () => this.#create(),
        })
    }

    /** Gives the closes of one of its indices, or newer ones. Others are left alone. The curve is there once the four of the state are. */
    setHistory(history: IndexHistory): void {
        const names: readonly string[] = TERM_INDEXES
        if (!names.includes(history.index)) {
            return
        }
        this.#histories.set(history.index, history)
        if (TERM_CORE.every(index => this.#histories.has(index))) {
            this.#term = new TermStructure([...this.#histories.values()])
            this.draw()
        }
    }

    /** The curves as they were given, or null until the four of the state are there. */
    get term(): TermStructure | null {
        return this.#term
    }

    /** Draws every chart again. */
    draw(): void {
        for (const compute of this.#running) {
            compute()
        }
    }

    /** Puts the pane on a chart. A second time gives the one that is there. */
    addTo(chart: Vela, inputs: Inputs = {}): IndicatorHandle {
        return chart.addNativeIndicator(this.type, { inputs })
    }

    /** What each chart shows of it now. */
    get shown(): readonly ShownTerm[] {
        return this.#shown.all
    }

    /** Calls back when what a chart shows has changed. What comes back ends that. */
    subscribe(listener: () => void): () => void {
        return this.#shown.subscribe(listener)
    }

    /** Takes the indicator away from Vela. Charts that are open keep theirs until it is removed there. */
    unregister(): void {
        unregisterNativeIndicator(this.type)
    }

    #create(): NativeIndicator {
        let ctx: NativeIndicatorContext | null = null
        let inputs: Inputs = {}
        const idOf = (index: string): string =>
            stableSeriesId({
                instanceId: this.type,
                kind: 'step',
                title: index,
                ordinal: 0,
            })
        const compute = (): void => {
            if (ctx === null) {
                return
            }
            const { symbol, timeframe, id } = ctx
            const bars = ctx.bars()
            const term = this.#term
            const market = (this.#options.marketOf ?? marketOf)(symbol)
            const clock = new SessionClock(
                market?.session ?? this.#options.session ?? INDEX_FUTURES,
            )
            // A bar of a day or more has the day of the calendar it starts on. A shorter one has its trading day.
            const isLong = timeframeToMs(timeframe) >= DAY
            const dayOf = (time: number): string =>
                isLong
                    ? new Date(time).toISOString().slice(0, 10)
                    : clock.dayOf(time)
            const known = new Map<string, TermCurve | null>()
            const curves = bars.map(({ time }) => {
                const day = dayOf(time)
                let curve = known.get(day)
                if (curve === undefined) {
                    curve = term?.before(day) ?? null
                    known.set(day, curve)
                }

                return curve
            })
            const shown = TERM_INDEXES.filter(
                index => index !== 'VIX1Y' || inputs.year !== false,
            )
            const shades = { ...TERM_SHADES, ...this.#options.shades }
            // One shade from the first bar of a state to the first bar of the next one.
            const backgrounds: {
                id: string
                paneId: string
                from: number
                to: number
                color: string
            }[] = []
            if (inputs.shade !== false) {
                let from = 0
                for (let at = 1; at <= bars.length; at++) {
                    const state = curves[from]?.state
                    if (at < bars.length && curves[at]?.state === state) {
                        continue
                    }
                    const color = state === undefined ? null : shades[state]
                    const start = bars[from]?.time
                    const last = bars[at - 1]?.time
                    if (
                        color != null &&
                        start !== undefined &&
                        last !== undefined
                    ) {
                        backgrounds.push({
                            id: `${this.type}-shade-${start}`,
                            paneId: '',
                            from: start,
                            to:
                                bars[at]?.time ??
                                last + timeframeToMs(timeframe),
                            color,
                        })
                    }
                    from = at
                }
            }
            const latest = curves.at(-1) ?? null
            ctx.emit({
                title: termTitle(latest),
                series: shown.map(index => ({
                    id: idOf(index),
                    title: index,
                    paneId: '',
                    kind: 'step' as const,
                    points: bars.map(({ time }, bar) => ({
                        time,
                        value: curves[bar]?.closes[index] ?? null,
                    })),
                    style: {
                        color:
                            this.#options.colors?.[index] ?? TERM_COLORS[index],
                        width: index === 'VIX' ? 2 : 1,
                        lineStyle: 'solid' as const,
                    },
                })),
                backgrounds,
            })
            this.#shown.tell(id, {
                symbol,
                latest,
                missing: term === null ? 'no history' : null,
            })
        }
        // The curve of a day does not change with the price of the bar that forms, so it is drawn again only for other bars.
        let drawn = ''
        const onBars = (): void => {
            const bars = ctx?.bars() ?? []
            const now = `${bars.length} ${bars[0]?.time} ${bars.at(-1)?.time}`
            if (now !== drawn) {
                drawn = now
                compute()
            }
        }

        return {
            start: (context, values) => {
                ctx = context
                inputs = values
                this.#running.add(compute)
                onBars()
            },
            onBars,
            onViewport: () => {},
            setInputs: values => {
                inputs = values
                compute()
            },
            suspend: () => {},
            resume: compute,
            stop: () => {
                this.#running.delete(compute)
                if (ctx !== null) {
                    this.#shown.tell(ctx.id, null)
                }
                ctx = null
            },
        }
    }
}
