// In Play in a pane of a Vela chart: the score with its two parts, and the range a normal day still has to come.
// A chart seldom holds the twenty sessions the normal is made of, so the bars before those of the chart are asked of its own feed.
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
import {
    IN_PLAY,
    type InPlayHours,
    type InPlayState,
    type InPlayValue,
    inPlay,
    inPlayHoursOf,
    LOOKBACK,
    QUIET,
    type ShownSession,
    type VolumeBar,
} from './in-play.ts'
import { inPlayTitle, TITLES } from './text.ts'
import { Shown } from './vela-shown.ts'

/** The name Vela knows the indicator by. */
export const IN_PLAY_INDICATOR = 'traderspost.in-play'

/** The color of the score in each state, and of its two parts. */
export const IN_PLAY_COLORS = {
    'in play': '#FF9800',
    normal: '#2962FF',
    quiet: '#787B86',
    rvol: '#26A69A',
    rvlt: '#AB47BC',
    level: 'rgba(120, 123, 134, 0.7)',
}

const MINUTE = 60_000
const DAY = 86_400_000
/** Bars longer than this have too few steps in a day to say how the day goes. */
const LONGEST_MINUTES = 30

type Inputs = Record<string, InputValue>

export interface InPlayIndicatorOptions {
    /** Another name for Vela, when a page has two of these with different options. */
    type?: string
    /**
     * The hours to count for a symbol. An app that knows the asset class of what it charts says them here. `inPlayHoursOf` when left out,
     * which goes by how the symbol is written.
     */
    hoursOf?: (symbol: string, session: ShownSession) => InPlayHours
    /**
     * The shortest step the score is worked out in, in minutes. On a chart with shorter bars a bar has the score of the last step that was
     * over, and the earlier bars are asked for in bars of this length, which is far fewer of them. 5 when left out.
     */
    stepMinutes?: number
    /** How many days of bars before those of the chart are asked of its feed. 45 when left out, which has the 20 sessions and some to spare. */
    historyDays?: number
    /** How many sessions the normal is made of. 20 when left out. */
    lookback?: number
    colors?: Partial<typeof IN_PLAY_COLORS>
}

/** What a chart shows of In Play. */
export interface ShownInPlay {
    symbol: string
    /** The numbers of the newest bar that has a score. Null without one. */
    latest: InPlayValue | null
    /** How many of the trading days the indicator has bars of count as normal ones. */
    sessions: number
    /**
     * Why nothing is drawn, or null. `long bars`: a bar is longer than 30 minutes. `loading`: the earlier bars were asked for and are not
     * there yet. `short history`: there are not as many sessions before the newest day as the normal needs.
     */
    missing: 'long bars' | 'loading' | 'short history' | null
}

/**
 * In Play as an indicator of Vela, in a pane of its own. Make one before the charts are built and add it to a chart, or let the person add
 * it in the menu. It needs nothing but the bars: those of the chart, and earlier ones from the feed of the chart.
 */
export class InPlayIndicator {
    readonly type: string
    #options: InPlayIndicatorOptions
    #shown = new Shown<ShownInPlay>()

    constructor(options: InPlayIndicatorOptions = {}) {
        this.#options = options
        this.type = options.type ?? IN_PLAY_INDICATOR
        registerNativeIndicator({
            type: this.type,
            title: TITLES.inPlay,
            shortTitle: TITLES.inPlay,
            paneHint: 'new',
            overlay: false,
            inputsSchema: () => [
                {
                    key: 'parts',
                    title: TITLES.parts,
                    type: 'bool',
                    defval: true,
                },
                {
                    key: 'inPlay',
                    title: TITLES.inPlayFrom,
                    type: 'float',
                    defval: IN_PLAY,
                    min: 1,
                    step: 0.05,
                },
                {
                    key: 'quiet',
                    title: TITLES.quietUnder,
                    type: 'float',
                    defval: QUIET,
                    min: 0,
                    max: 1,
                    step: 0.05,
                },
            ],
            defaultInputs: () => ({
                parts: true,
                inPlay: IN_PLAY,
                quiet: QUIET,
            }),
            create: () => this.#create(),
        })
    }

    /** Puts the pane on a chart. A second time gives the one that is there. */
    addTo(chart: Vela, inputs: Inputs = {}): IndicatorHandle {
        return chart.addNativeIndicator(this.type, { inputs })
    }

    /** What each chart shows of it now. */
    get shown(): readonly ShownInPlay[] {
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
        // The bars before those of the chart, in bars of one step, and the time they were asked up to.
        let earlier: VolumeBar[] = []
        let askedTo: number | null = null
        let isAsking = false
        const colors = { ...IN_PLAY_COLORS, ...this.#options.colors }
        const idOf = (title: string): string =>
            stableSeriesId({
                instanceId: this.type,
                kind: 'line',
                title,
                ordinal: 0,
            })

        /** How long a bar of the chart is and how long a step: the bar itself, or a longer step the bars fit in. */
        const lengths = (): { bar: number; step: number } => {
            const bar = timeframeToMs(ctx?.timeframe ?? '') / MINUTE
            const least = this.#options.stepMinutes ?? 5

            return {
                bar,
                step:
                    bar < least && Number.isInteger(least / bar) ? least : bar,
            }
        }

        /** Asks the feed of the chart for the bars before those of the chart, once for each first bar. */
        const ask = (): void => {
            const context = ctx
            const first = context?.bars()[0]?.time
            const { bar, step } = lengths()
            if (
                context === null ||
                first === undefined ||
                context.fetchSeries === undefined ||
                bar > LONGEST_MINUTES ||
                isAsking ||
                // The chart got older bars by itself: only a day or more of them is worth asking again.
                (askedTo !== null && first > askedTo - DAY)
            ) {
                return
            }
            isAsking = true
            context.setStatus('loading')
            const days = this.#options.historyDays ?? 45
            context
                .fetchSeries(context.symbol, String(step), {
                    from: first - days * DAY,
                    to: first,
                })
                .then(
                    found => found,
                    () => [],
                )
                .then(found => {
                    isAsking = false
                    // The indicator was stopped while it waited, or started again for another symbol.
                    if (ctx !== context) {
                        return
                    }
                    askedTo = first
                    earlier = [...found].sort((a, b) => a.time - b.time)
                    context.setStatus(context.live ? 'live' : 'idle')
                    compute()
                })
        }

        const compute = (): void => {
            if (ctx === null) {
                return
            }
            const { symbol, id } = ctx
            const bars = ctx.bars()
            const { bar, step } = lengths()
            const isLong = !(bar > 0) || bar > LONGEST_MINUTES
            // The earlier bars end where the first whole step of the chart starts, so that nothing counts twice.
            const first = bars[0]?.time ?? 0
            const cut = Math.ceil(first / (step * MINUTE)) * step * MINUTE
            const before = earlier.filter(({ time }) => time < cut)
            const own = bars.filter(({ time }) => time >= cut)
            const hours = (this.#options.hoursOf ?? inPlayHoursOf)(
                symbol,
                ctx.session === 'extended' || ctx.session === 'all'
                    ? ctx.session
                    : 'regular',
            )
            const high = Number(inputs.inPlay ?? IN_PLAY)
            const quiet = Number(inputs.quiet ?? QUIET)
            const found = isLong
                ? null
                : inPlay([...before, ...own], {
                      hours,
                      barMinutes: step,
                      givenMinutes: bar,
                      lookback: this.#options.lookback ?? LOOKBACK,
                      inPlay: high,
                      quiet,
                  })
            // What is left of the numbers is one for each bar of the chart.
            const skipped = bars.length - own.length
            const values = bars.map((_, at) =>
                at < skipped
                    ? null
                    : (found?.values[before.length + at - skipped] ?? null),
            )
            const line = (
                title: string,
                of: (value: InPlayValue) => number | null,
                color: string,
                more: {
                    width?: number
                    colorOf?: (state: InPlayState) => string
                    isShown?: boolean
                    isOnlyTold?: boolean
                } = {},
            ) => ({
                id: idOf(title),
                title,
                paneId: '',
                kind: 'line' as const,
                points: bars.map(({ time }, at) => {
                    const value = values[at] ?? null
                    const state = value?.state ?? null

                    return {
                        time,
                        value: value === null ? null : of(value),
                        ...(more.colorOf === undefined || state === null
                            ? {}
                            : { color: more.colorOf(state) }),
                    }
                }),
                style: {
                    color,
                    width: more.width ?? 1,
                    lineStyle: 'solid' as const,
                },
                ...(more.isShown === false ? { visible: false } : {}),
                // It is in points, not around 1 as the others: it is said beside the name, and not drawn.
                ...(more.isOnlyTold === true
                    ? { display: { pane: false, priceScale: false } }
                    : {}),
            })
            const level = (price: number, title: string) => ({
                id: `${this.type}-${title}`,
                paneId: '',
                price,
                color: colors.level,
                lineStyle: 'dashed' as const,
                width: 1,
                title,
            })
            const latest = found?.latest ?? null
            ctx.emit({
                title: inPlayTitle(latest),
                series: [
                    line(TITLES.score, value => value.score, colors.normal, {
                        width: 2,
                        colorOf: state => colors[state],
                    }),
                    line(TITLES.rvol, value => value.rvol, colors.rvol, {
                        isShown: inputs.parts !== false,
                    }),
                    line(TITLES.rvlt, value => value.rvlt, colors.rvlt, {
                        isShown: inputs.parts !== false,
                    }),
                    line(
                        TITLES.normalLeft,
                        value => value.normalLeft,
                        colors.quiet,
                        { isOnlyTold: true },
                    ),
                ],
                priceLines: isLong
                    ? []
                    : [level(high, 'in play'), level(quiet, 'quiet')],
            })
            this.#shown.tell(id, {
                symbol,
                latest,
                sessions:
                    found?.days.filter(({ isComplete }) => isComplete).length ??
                    0,
                missing: isLong
                    ? 'long bars'
                    : latest !== null
                      ? null
                      : isAsking
                        ? 'loading'
                        : 'short history',
            })
        }

        return {
            start: (context, values) => {
                ctx = context
                inputs = values
                // Asked first, so that what is drawn meanwhile says that it waits.
                ask()
                compute()
            },
            onBars: () => {
                ask()
                compute()
            },
            onViewport: () => {},
            setInputs: values => {
                inputs = values
                compute()
            },
            suspend: () => {},
            resume: compute,
            stop: () => {
                if (ctx !== null) {
                    this.#shown.tell(ctx.id, null)
                }
                ctx = null
                earlier = []
                askedTo = null
            },
        }
    }
}
