// The two indicators with a pane of their own, with Vela's own list of indicators and a pretend chart.
import {
    getNativeIndicator,
    type NativeIndicator,
    type NativeIndicatorContext,
    type NativeIndicatorOutput,
} from '@luxalgo/vela/plugin'
import { afterEach, describe, expect, it } from 'vitest'
import {
    parseHistory,
    STOCKS_DAY,
    TERM_INDEXES,
    type VolumeBar,
} from '../src/index.ts'
import {
    IN_PLAY_COLORS,
    IN_PLAY_INDICATOR,
    InPlayIndicator,
    TERM_STRUCTURE,
    TermStructureIndicator,
} from '../src/vela.ts'
import { chicago, fixture } from './helpers.ts'

const MINUTE = 60_000

/** A chart as an indicator sees it: its symbol, its bars, what its feed has of earlier ones, and what was last handed to it to draw. */
class FakeChart {
    emitted: NativeIndicatorOutput[] = []
    asked: { symbol: string; timeframe: string; from?: number; to?: number }[] =
        []
    statuses: string[] = []
    bars: VolumeBar[]
    #running: NativeIndicator
    #answers: (() => void)[] = []

    constructor(
        type: string,
        {
            symbol = 'SPY',
            timeframe = '30',
            bars,
            feed,
            inputs = {},
        }: {
            symbol?: string
            timeframe?: string
            bars: VolumeBar[]
            /** What the feed has. Without it the chart has no feed to ask. */
            feed?: VolumeBar[]
            inputs?: Record<string, string | number | boolean>
        },
    ) {
        const descriptor = getNativeIndicator(type)
        if (descriptor === undefined) {
            throw new Error('Vela does not know the indicator')
        }
        this.bars = bars
        this.#running = descriptor.create()
        // Only what the indicators use of a chart. The rest of the context is Vela's own.
        const context = {
            id: `${symbol} ${timeframe}`,
            symbol,
            timeframe,
            live: true,
            bars: () => this.bars,
            emit: (out: NativeIndicatorOutput) => {
                this.emitted.push(out)
            },
            setStatus: (status: string) => {
                this.statuses.push(status)
            },
            ...(feed === undefined
                ? {}
                : {
                      fetchSeries: (
                          asked: string,
                          length: string,
                          range: { from?: number; to?: number },
                      ) => {
                          this.asked.push({
                              symbol: asked,
                              timeframe: length,
                              ...range,
                          })

                          return new Promise<VolumeBar[]>(resolve => {
                              this.#answers.push(() =>
                                  resolve(
                                      feed.filter(
                                          ({ time }) =>
                                              time >= (range.from ?? 0) &&
                                              time < (range.to ?? Infinity),
                                      ),
                                  ),
                              )
                          })
                      },
                  }),
        } as unknown as NativeIndicatorContext
        this.#running.start(context, {
            ...descriptor.defaultInputs(),
            ...inputs,
        })
    }

    get running(): NativeIndicator {
        return this.#running
    }

    /** The feed answers what it was asked. */
    async answer(): Promise<void> {
        for (const give of this.#answers.splice(0)) {
            give()
        }
        await new Promise(resolve => setTimeout(resolve))
    }

    get last(): NativeIndicatorOutput {
        const out = this.emitted.at(-1)
        if (out === undefined) {
            throw new Error('Nothing was drawn')
        }

        return out
    }

    /** The points of a line as they were last drawn, one for each bar. */
    points(title: string): { value: number | null; color?: string }[] {
        const series = this.last.series?.find(one => one.title === title)
        if (series === undefined || !('points' in series)) {
            throw new Error(`No line ${title}`)
        }

        return series.points
    }
}

/** Days of stock hours in New York in winter: 13 bars of 30 minutes from 14:30 UTC. The last day trades twice as much and moves twice as far. */
function stockDays(count: number): VolumeBar[] {
    const made: VolumeBar[] = []
    // Monday 5 January 2026. Weekends are left out.
    let day = Date.UTC(2026, 0, 5)
    for (let number = 0; number < count; number++) {
        const size = number === count - 1 ? 2 : 1
        let price = 100
        for (let bar = 0; bar < 13; bar++) {
            const close = price + (bar % 2 === 0 ? size : -size)
            made.push({
                time: day + (14 * 60 + 30 + bar * 30) * MINUTE,
                open: price,
                high: Math.max(price, close),
                low: Math.min(price, close),
                close,
                volume: 1000 * size,
            })
            price = close
        }
        day += (new Date(day).getUTCDay() === 5 ? 3 : 1) * 86_400_000
    }

    return made
}

let made: { unregister: () => void }[] = []
const keep = <One extends { unregister: () => void }>(one: One): One => {
    made.push(one)

    return one
}

afterEach(() => {
    for (const one of made) {
        one.unregister()
    }
    made = []
})

describe('TermStructureIndicator', () => {
    const bars = (days: string[]): VolumeBar[] =>
        days.flatMap(day =>
            ['09:00', '09:30'].map(time => ({
                time: chicago(day, time),
                open: 1,
                high: 1,
                low: 1,
                close: 1,
                volume: 1,
            })),
        )

    it('is an indicator of Vela with a pane of its own', () => {
        const indicator = keep(new TermStructureIndicator())
        const descriptor = getNativeIndicator(TERM_STRUCTURE)

        expect(indicator.type).toBe('traderspost.vix-term-structure')
        expect(descriptor?.title).toBe('VIX term structure')
        expect(descriptor?.paneHint).toBe('new')
        expect(descriptor?.overlay).toBe(false)
        indicator.unregister()
        expect(getNativeIndicator(TERM_STRUCTURE)).toBeUndefined()
    })

    it('draws nothing until it has the four indices of the state, and says so', () => {
        const indicator = keep(new TermStructureIndicator())
        const chart = new FakeChart(indicator.type, {
            bars: bars(['2026-12-31']),
        })

        expect(chart.points('VIX').every(({ value }) => value === null)).toBe(
            true,
        )
        expect(indicator.shown).toEqual([
            { symbol: 'SPY', latest: null, missing: 'no history' },
        ])
        for (const index of ['VIX9D', 'VIX', 'VIX3M'] as const) {
            indicator.setHistory(
                parseHistory(index, fixture(`${index}_History.csv`)),
            )
        }
        expect(indicator.term).toBeNull()
        indicator.setHistory(
            parseHistory('VIX6M', fixture('VIX6M_History.csv')),
        )
        expect(indicator.term?.last?.day).toBe('2026-12-30')
        expect(chart.points('VIX').map(({ value }) => value)).toEqual([
            16.82, 16.82,
        ])
        // The VIX1Y was not given: its line is there and empty.
        expect(chart.points('VIX1Y').every(({ value }) => value === null)).toBe(
            true,
        )
    })

    it('gives each trading day the closes of the day before, and never its own', () => {
        const indicator = keep(new TermStructureIndicator())
        for (const index of TERM_INDEXES) {
            indicator.setHistory(
                parseHistory(index, fixture(`${index}_History.csv`)),
            )
        }
        // The VXN is not one of its indices.
        indicator.setHistory(parseHistory('VXN', fixture('VXN_History.csv')))
        const chart = new FakeChart(indicator.type, {
            symbol: 'MNQH2027',
            timeframe: '30',
            bars: bars(['2026-12-29', '2026-12-30', '2026-12-31']),
        })
        const term = indicator.term

        expect(chart.points('VIX').map(({ value }) => value)).toEqual([
            term?.on('2026-12-28')?.closes.VIX,
            term?.on('2026-12-28')?.closes.VIX,
            term?.on('2026-12-29')?.closes.VIX,
            term?.on('2026-12-29')?.closes.VIX,
            16.82,
            16.82,
        ])
        expect(chart.points('VIX9D').at(-1)?.value).toBe(14.8)
        expect(chart.points('VIX1Y').at(-1)?.value).toBe(22.56)
        expect(chart.last.title).toBe('VIX term structure, Stable')
        expect(indicator.shown[0]?.latest?.day).toBe('2026-12-30')
        // A stable curve has nothing behind it.
        expect(chart.last.backgrounds).toEqual([])
    })

    it('shades the days whose curve is not stable, and leaves the VIX1Y out when asked', () => {
        const indicator = keep(new TermStructureIndicator())
        for (const index of TERM_INDEXES) {
            indicator.setHistory(
                parseHistory(index, fixture(`${index}_History.csv`)),
            )
        }
        const term = indicator.term
        const stressed = term?.curves.find(({ state }) => state !== 'stable')
        const after = term?.curves.find(
            ({ day }) => day > (stressed?.day ?? ''),
        )
        const chart = new FakeChart(indicator.type, {
            bars: bars([after?.day ?? '']),
            inputs: { year: false },
        })

        expect(chart.last.backgrounds).toHaveLength(1)
        expect(chart.last.backgrounds?.[0]?.from).toBe(chart.bars[0]?.time)
        expect(chart.last.series?.map(({ title }) => title)).toEqual([
            'VIX9D',
            'VIX',
            'VIX3M',
            'VIX6M',
        ])
        chart.running.setInputs({ year: true, shade: false })
        expect(chart.last.backgrounds).toEqual([])
    })
})

describe('InPlayIndicator', () => {
    it('is an indicator of Vela with a pane of its own', () => {
        const indicator = keep(new InPlayIndicator())
        const descriptor = getNativeIndicator(IN_PLAY_INDICATOR)

        expect(indicator.type).toBe('traderspost.in-play')
        expect(descriptor?.title).toBe('In Play')
        expect(descriptor?.paneHint).toBe('new')
        expect(descriptor?.defaultInputs()).toEqual({
            parts: true,
            inPlay: 1.25,
            quiet: 0.75,
        })
    })

    it('asks the feed of the chart for the bars before its own, and scores the day with them', async () => {
        const indicator = keep(new InPlayIndicator())
        const all = stockDays(22)
        // The chart has the last two days, and the feed has all of them.
        const own = all.slice(20 * 13)
        const chart = new FakeChart(indicator.type, { bars: own, feed: all })

        expect(chart.asked).toEqual([
            {
                symbol: 'SPY',
                timeframe: '30',
                from: (own[0]?.time ?? 0) - 45 * 86_400_000,
                to: own[0]?.time,
            },
        ])
        expect(chart.statuses).toEqual(['loading'])
        expect(chart.points('Score').every(({ value }) => value === null)).toBe(
            true,
        )
        expect(indicator.shown[0]).toMatchObject({
            latest: null,
            missing: 'loading',
        })

        await chart.answer()
        const score = chart.points('Score')
        // The day before the last is like the twenty before it, and the last has twice the volume and twice the moves.
        expect(score[0]).toMatchObject({
            value: 1,
            color: IN_PLAY_COLORS.normal,
        })
        expect(score.at(-1)).toMatchObject({
            value: 2,
            color: IN_PLAY_COLORS['in play'],
        })
        expect(chart.points('Relative volume').at(-1)?.value).toBe(2)
        expect(chart.points('Relative volatility').at(-1)?.value).toBe(2)
        expect(chart.points('Normal range left').at(-1)?.value).toBe(1)
        expect(chart.last.title).toBe(
            'In Play, in play, normal range left 1.00',
        )
        expect(chart.last.priceLines?.map(({ price }) => price)).toEqual([
            1.25, 0.75,
        ])
        expect(chart.statuses).toEqual(['loading', 'live'])
        expect(indicator.shown[0]).toMatchObject({
            symbol: 'SPY',
            sessions: 22,
            missing: null,
        })
        // The same first bar is not asked for again.
        chart.running.onBars()
        expect(chart.asked).toHaveLength(1)
    })

    it('says when there are too few sessions, and when the bars are too long', async () => {
        const indicator = keep(new InPlayIndicator())
        const few = new FakeChart(indicator.type, { bars: stockDays(5) })

        expect(few.asked).toEqual([])
        expect(indicator.shown[0]).toMatchObject({
            sessions: 5,
            missing: 'short history',
        })
        few.running.stop()

        const long = new FakeChart(indicator.type, {
            timeframe: '60',
            bars: stockDays(22),
            feed: [],
        })
        expect(long.asked).toEqual([])
        expect(indicator.shown[0]).toMatchObject({ missing: 'long bars' })
        expect(long.last.priceLines).toEqual([])
    })

    it('works a chart of one minute out in steps of five, from bars of five minutes', async () => {
        const indicator = keep(
            new InPlayIndicator({ hoursOf: () => STOCKS_DAY, lookback: 2 }),
        )
        const day = (number: number, minutes: number, size = 1): VolumeBar[] =>
            Array.from({ length: 390 / minutes }, (_, at) => ({
                time: Date.UTC(2026, 0, 5 + number, 14, 30 + at * minutes),
                open: 100,
                high: 100 + size,
                low: 100,
                close: 100,
                volume: 100 * minutes * size,
            }))
        const chart = new FakeChart(indicator.type, {
            timeframe: '1',
            bars: day(2, 1, 3),
            feed: [...day(0, 5), ...day(1, 5)],
        })
        await chart.answer()

        expect(chart.asked[0]).toMatchObject({ timeframe: '5' })
        const volume = chart.points('Relative volume').map(({ value }) => value)
        // The first four minutes are in a step that is not over. From the fifth on the day has three times the volume.
        expect(volume.slice(0, 4)).toEqual([null, null, null, null])
        expect(volume[4]).toBe(3)
        expect(volume[8]).toBe(3)
        expect(volume.at(-1)).toBe(3)
    })

    it('hides the two parts when asked, and takes other levels', async () => {
        const indicator = keep(new InPlayIndicator())
        const chart = new FakeChart(indicator.type, {
            bars: stockDays(22),
            inputs: { parts: false, inPlay: 2.5, quiet: 0.5 },
        })
        const parts = chart.last.series?.filter(({ title }) =>
            title.startsWith('Relative'),
        )

        expect(parts?.map(({ visible }) => visible)).toEqual([false, false])
        expect(chart.last.priceLines?.map(({ price }) => price)).toEqual([
            2.5, 0.5,
        ])
        // With the level at 2.5 a score of 2 is not in play.
        expect(chart.points('Score').at(-1)?.color).toBe(IN_PLAY_COLORS.normal)
    })
})
