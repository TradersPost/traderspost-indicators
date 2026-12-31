// The band on a Vela chart: an upper and a lower line for each trading day, each named with the index and the move.
// The numbers come from `expectedMoves` and `bandLines`. This file only hands them to Vela.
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
import { bandLines } from './lines.ts'
import { type Market, marketOf } from './markets.ts'
import { type ExpectedMove, expectedMoves, type MoveOptions } from './move.ts'
import type { Session, SessionClose } from './session.ts'
import { bandText, indicatorOf, TITLES } from './text.ts'

/** The name Vela knows the indicator by. It has no `traderspost-` in front, so that the kit lists it with the other indicators. */
export const EXPECTED_MOVE = 'traderspost.expected-move'
export const BAND_COLOR = '#FF9800'

const AUTO = 'auto'
const SIDES = ['upper', 'lower'] as const
const DAY = 86_400_000

type Inputs = Record<string, InputValue>

export interface ExpectedMoveOptions extends MoveOptions {
    /** Another name for Vela, when a page has two of these with different options. */
    type?: string
    /** The market of the symbol of a chart: its index and its hours. `marketOf` when left out. */
    marketOf?: (symbol: string) => Market | null
    /** The hours to use for a symbol without a market, when its index was chosen in the settings. Those of the index futures when left out. */
    session?: Session
    /**
     * The last prices of the regular sessions of a symbol from a source of your own, the oldest first, for a chart whose bars can not tell
     * them. Those of the bars of the chart when left out or null.
     */
    closesOf?: (symbol: string) => readonly SessionClose[] | null
    /**
     * The indices a person can choose instead of the one of the symbol, in the settings and in the list of indicators, where each is an
     * indicator of its own, as "Expected move, VIX". The VIX and the VXN when left out.
     */
    indexes?: readonly string[]
    /** The color of the lines when the person has chosen none. */
    color?: string
    /** The decimals of the move in a label. By its size when left out. */
    digits?: number
}

/** What a chart shows of the band, for an app that says so beside it. */
export interface ShownBand {
    /** The symbol of the chart. */
    symbol: string
    /** The index it is made of, or null when the symbol has none. */
    index: string | null
    /** The newest trading day of the chart. Its `stale` says when the close of the index is not the one it should be. Null without a band. */
    latest: ExpectedMove | null
    /**
     * Why nothing is drawn, or null. `no index`: the symbol is not known and none was chosen. `no history`: the closes of the index were not
     * given yet. `daily bars`: a bar is a day or more. `no sessions`: the bars have no day with a regular session before it.
     */
    missing: 'no index' | 'no history' | 'daily bars' | 'no sessions' | null
}

/**
 * The expected move as an indicator of Vela. Make one before the charts are built, give it the closes of each index when they are there,
 * and add it to a chart, or let the person add it in the menu.
 */
export class ExpectedMoveIndicator {
    /** The name of the one that takes the index of the symbol of the chart. */
    readonly type: string
    /** The indices that have an indicator of their own. */
    readonly indexes: readonly string[]
    #options: ExpectedMoveOptions
    #histories = new Map<string, IndexHistory>()
    #running = new Set<(again: boolean) => void>()
    #shown = new Map<string, ShownBand>()
    #listeners = new Set<() => void>()

    constructor(options: ExpectedMoveOptions = {}) {
        this.#options = options
        this.type = options.type ?? EXPECTED_MOVE
        this.indexes = (options.indexes ?? ['VIX', 'VXN']).map(index =>
            index.toUpperCase(),
        )
        this.#register(this.type, TITLES.indicator, AUTO)
        for (const index of this.indexes) {
            this.#register(this.typeOf(index), indicatorOf(index), index)
        }
    }

    /**
     * The name Vela knows the band of one index by, as `traderspost.expected-move.vxn`, for a chart that shows it whatever its symbol is.
     * Without an index it is the one that goes by the symbol.
     */
    typeOf(index?: string): string {
        return index === undefined
            ? this.type
            : `${this.type}.${index.toLowerCase()}`
    }

    /** Every name Vela knows of this: the one that goes by the symbol, and one for each index. */
    get types(): readonly string[] {
        return [this.type, ...this.indexes.map(index => this.typeOf(index))]
    }

    /** `index` is what the setting starts with: one of the indices, or the one of the symbol. */
    #register(type: string, title: string, index: string): void {
        const color = this.#options.color ?? BAND_COLOR
        registerNativeIndicator({
            type,
            title,
            shortTitle: title,
            paneHint: 'price',
            overlay: true,
            inputsSchema: () => [
                {
                    key: 'index',
                    title: TITLES.index,
                    type: 'string',
                    defval: index,
                    options: [AUTO, ...this.indexes],
                    display: { options: { [AUTO]: TITLES.auto } },
                },
                {
                    key: 'color',
                    title: TITLES.color,
                    type: 'color',
                    defval: color,
                },
                {
                    key: 'width',
                    title: TITLES.width,
                    type: 'int',
                    defval: 1,
                    min: 1,
                    max: 4,
                },
                {
                    key: 'labels',
                    title: TITLES.labels,
                    type: 'bool',
                    defval: true,
                },
            ],
            defaultInputs: () => ({
                index,
                color,
                width: 1,
                labels: true,
            }),
            create: () => this.#create(type, index),
        })
    }

    /** Gives the closes of an index, or newer ones. Every chart that shows the band of that index draws it again. */
    setHistory(history: IndexHistory): void {
        this.#histories.set(history.index, history)
        this.draw()
    }

    /** The closes of an index as they were given, or null. */
    historyOf(index: string): IndexHistory | null {
        return this.#histories.get(index.toUpperCase()) ?? null
    }

    /** Works the bands out again, as after the closes of `closesOf` changed. */
    draw(): void {
        for (const compute of this.#running) {
            compute(true)
        }
    }

    /**
     * Puts the band on a chart: that of the index of its symbol, or with `index` that of one index. A second time gives the one that is
     * there.
     */
    addTo(chart: Vela, inputs: Inputs = {}, index?: string): IndicatorHandle {
        return chart.addNativeIndicator(this.typeOf(index), { inputs })
    }

    /** What each chart shows of it now. */
    get shown(): readonly ShownBand[] {
        return [...this.#shown.values()]
    }

    /** Calls back when what a chart shows has changed. What comes back ends that. */
    subscribe(listener: () => void): () => void {
        this.#listeners.add(listener)

        return () => {
            this.#listeners.delete(listener)
        }
    }

    /** Takes the indicators away from Vela. Charts that are open keep theirs until it is removed there. */
    unregister(): void {
        for (const type of this.types) {
            unregisterNativeIndicator(type)
        }
    }

    #tell(id: string, shown: ShownBand | null): void {
        if (shown === null) {
            this.#shown.delete(id)
        } else {
            this.#shown.set(id, shown)
        }
        for (const listener of this.#listeners) {
            listener()
        }
    }

    #create(type: string, start: string): NativeIndicator {
        let ctx: NativeIndicatorContext | null = null
        let inputs: Inputs = {}
        const ids = SIDES.map(side =>
            stableSeriesId({
                instanceId: type,
                kind: 'step',
                title: TITLES[side],
                ordinal: 0,
            }),
        )
        // The band of a day does not change with the price of the bar that forms, so it is worked out again only for other bars.
        let drawn = ''
        const compute = (again: boolean): void => {
            if (ctx === null) {
                return
            }
            const { symbol, timeframe, id } = ctx
            const bars = ctx.bars()
            const now = `${bars.length} ${bars[0]?.time} ${bars.at(-1)?.time}`
            if (now === drawn && !again) {
                return
            }
            drawn = now
            const market = (this.#options.marketOf ?? marketOf)(symbol)
            const chosen = String(inputs.index ?? start)
            const index =
                chosen === AUTO || chosen === ''
                    ? (market?.index ?? null)
                    : chosen.toUpperCase()
            const history = index === null ? null : this.#histories.get(index)
            const barMinutes = timeframeToMs(timeframe) / 60_000
            const closes = this.#options.closesOf?.(symbol) ?? null
            const session = market?.session ?? this.#options.session
            const { whenMissing } = this.#options
            const moves =
                history == null ||
                (barMinutes * 60_000 >= DAY && closes === null)
                    ? null
                    : expectedMoves(bars, history, {
                          barMinutes,
                          ...(session === undefined ? {} : { session }),
                          ...(closes === null ? {} : { closes }),
                          ...(whenMissing === undefined ? {} : { whenMissing }),
                      })
            const lines = moves === null ? null : bandLines(bars, moves)
            const spans = index === null ? [] : (lines?.spans ?? [])
            const color = String(
                inputs.color ?? this.#options.color ?? BAND_COLOR,
            )
            const width = Number(inputs.width ?? 1)
            ctx.emit({
                series: SIDES.map((side, at) => ({
                    id: ids[at] ?? side,
                    title: TITLES[side],
                    paneId: '',
                    kind: 'step' as const,
                    points: bars.map(({ time }, bar) => ({
                        time,
                        value: lines?.[side][bar] ?? null,
                    })),
                    style: { color, width, lineStyle: 'solid' as const },
                })),
                labels:
                    inputs.labels === false || index === null
                        ? []
                        : spans.flatMap(span =>
                              SIDES.map(side => ({
                                  id: stableSeriesId({
                                      instanceId: type,
                                      kind: 'label',
                                      title: `${side} ${span.move.day}`,
                                      ordinal: 0,
                                  }),
                                  paneId: '',
                                  xloc: 'bar_time' as const,
                                  x: span.from,
                                  y: span.band[side],
                                  yloc: 'price' as const,
                                  text: bandText(
                                      index,
                                      span.band.move,
                                      side,
                                      this.#options.digits,
                                  ),
                                  // The name of the upper edge stands on its line, and that of the lower one hangs from it.
                                  style:
                                      side === 'upper'
                                          ? ('label_lower_left' as const)
                                          : ('label_upper_left' as const),
                                  textColor: color,
                                  size: 'small' as const,
                                  textAlign: 'left' as const,
                                  fontFamily: 'default' as const,
                                  noFill: true,
                              })),
                          ),
            })
            this.#tell(id, {
                symbol,
                index,
                latest: moves?.latest ?? null,
                missing:
                    index === null
                        ? 'no index'
                        : history == null
                          ? 'no history'
                          : moves === null
                            ? 'daily bars'
                            : moves.days.length === 0
                              ? 'no sessions'
                              : null,
            })
        }

        return {
            start: (context, values) => {
                ctx = context
                inputs = values
                this.#running.add(compute)
                compute(true)
            },
            onBars: () => compute(false),
            onViewport: () => {},
            setInputs: values => {
                inputs = values
                compute(true)
            },
            suspend: () => {},
            resume: () => compute(true),
            stop: () => {
                this.#running.delete(compute)
                if (ctx !== null) {
                    this.#tell(ctx.id, null)
                }
                ctx = null
            },
        }
    }
}
