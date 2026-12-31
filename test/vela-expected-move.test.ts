import {
    getNativeIndicator,
    type NativeIndicator,
    type NativeIndicatorContext,
    type NativeIndicatorOutput,
} from '@luxalgo/vela/plugin'
import { afterEach, describe, expect, it } from 'vitest'
import { IndexHistory, type PriceBar } from '../src/index.ts'
import {
    BAND_COLOR,
    EXPECTED_MOVE,
    ExpectedMoveIndicator,
    type ExpectedMoveOptions,
} from '../src/vela.ts'
import { barsOf, chicago, recorded, reference } from './helpers.ts'

const days = reference.MNQH7.days.filter(({ day }) => day >= '2026-12-21')
const prices = barsOf(days)

/** A chart as the indicator sees it: its symbol, its bars, and what was last handed to it to draw. */
class FakeChart {
    emitted: NativeIndicatorOutput[] = []
    bars: PriceBar[]
    #running: NativeIndicator

    constructor(
        indicator: ExpectedMoveIndicator,
        {
            symbol = 'MNQH2027',
            timeframe = '1',
            bars = prices,
            inputs = {},
        }: {
            symbol?: string
            timeframe?: string
            bars?: PriceBar[]
            inputs?: Record<string, string | number | boolean>
        } = {},
    ) {
        const descriptor = getNativeIndicator(indicator.type)
        if (descriptor === undefined) {
            throw new Error('Vela does not know the indicator')
        }
        this.bars = bars
        this.#running = descriptor.create()
        // Only what the indicator uses of a chart. The rest of the context is Vela's own.
        const context = {
            id: `${symbol} ${timeframe}`,
            symbol,
            timeframe,
            live: true,
            bars: () =>
                this.bars.map(({ time, close }) => ({
                    time,
                    open: close,
                    high: close,
                    low: close,
                    close,
                })),
            emit: (out: NativeIndicatorOutput) => {
                this.emitted.push(out)
            },
        } as unknown as NativeIndicatorContext
        this.#running.start(context, {
            ...descriptor.defaultInputs(),
            ...inputs,
        })
    }

    get running(): NativeIndicator {
        return this.#running
    }

    /** The values of a line as they were last drawn, one for each bar. */
    line(title: 'Upper' | 'Lower'): (number | null)[] {
        const series = this.emitted
            .at(-1)
            ?.series?.find(one => one.title === title)
        if (series === undefined || !('points' in series)) {
            throw new Error(`No line ${title}`)
        }

        return series.points.map(({ value }) => value)
    }

    get labels(): { text: string | undefined; x: number; y: number }[] {
        return (this.emitted.at(-1)?.labels ?? []).map(({ text, x, y }) => ({
            text,
            x,
            y,
        }))
    }
}

let made: ExpectedMoveIndicator[] = []

const make = (options: ExpectedMoveOptions = {}): ExpectedMoveIndicator => {
    const indicator = new ExpectedMoveIndicator(options)
    made.push(indicator)

    return indicator
}

afterEach(() => {
    for (const indicator of made) {
        indicator.unregister()
    }
    made = []
})

describe('ExpectedMoveIndicator', () => {
    it('is an indicator of Vela that the kit lists with the others', () => {
        const indicator = make()
        const descriptor = getNativeIndicator(EXPECTED_MOVE)

        expect(indicator.type).toBe('traderspost.expected-move')
        expect(indicator.type.startsWith('traderspost-')).toBe(false)
        expect(descriptor?.title).toBe('Expected move')
        expect(descriptor?.overlay).toBe(true)
        expect(descriptor?.paneHint).toBe('price')
        expect(descriptor?.defaultInputs()).toEqual({
            index: 'auto',
            color: '#FF9800',
            width: 1,
            labels: true,
        })
        expect(descriptor?.inputsSchema().map(({ key }) => key)).toEqual(
            Object.keys(descriptor?.defaultInputs() ?? {}),
        )
        indicator.unregister()
        expect(getNativeIndicator(EXPECTED_MOVE)).toBeUndefined()
    })

    it('offers each index as an indicator of its own, which starts with that index', () => {
        const indicator = make()

        expect(indicator.indexes).toEqual(['VIX', 'VXN'])
        expect(indicator.types).toEqual([
            'traderspost.expected-move',
            'traderspost.expected-move.vix',
            'traderspost.expected-move.vxn',
        ])
        expect(indicator.typeOf()).toBe(EXPECTED_MOVE)
        const vxn = getNativeIndicator(indicator.typeOf('VXN'))
        expect(vxn?.title).toBe('Expected move, VXN')
        expect(vxn?.defaultInputs()).toMatchObject({ index: 'VXN' })
        expect(
            getNativeIndicator(indicator.typeOf('vix'))?.defaultInputs(),
        ).toMatchObject({ index: 'VIX' })
        indicator.unregister()
        for (const type of indicator.types) {
            expect(getNativeIndicator(type)).toBeUndefined()
        }
    })

    it('draws nothing until it has the closes of the index, and says so', () => {
        const indicator = make()
        const chart = new FakeChart(indicator)

        expect(chart.line('Upper')).toEqual(prices.map(() => null))
        expect(chart.labels).toEqual([])
        expect(indicator.shown).toEqual([
            {
                symbol: 'MNQH2027',
                index: 'VXN',
                latest: null,
                missing: 'no history',
            },
        ])
    })

    it('draws the band of each trading day as Python has it', () => {
        const indicator = make()
        const chart = new FakeChart(indicator)
        let told = 0
        indicator.subscribe(() => {
            told += 1
        })
        indicator.setHistory(recorded('VXN'))

        const upper = chart.line('Upper')
        const lower = chart.line('Lower')
        expect(upper).toHaveLength(prices.length)
        for (const expected of days) {
            // The first bar of a trading day is that of 17:00 the evening before, or of the night after a day without one.
            const at = prices.findIndex(
                ({ time }) => time >= chicago(expected.referenceDay, '17:00'),
            )

            expect(upper[at], expected.day).toBe(expected.upper)
            expect(lower[at], expected.day).toBe(expected.lower)
        }
        expect(told).toBe(1)
        expect(indicator.shown[0]).toMatchObject({
            symbol: 'MNQH2027',
            index: 'VXN',
            missing: null,
            latest: { day: '2026-12-31', stale: null },
        })
        expect(indicator.historyOf('vxn')?.last?.day).toBe('2026-12-30')
    })

    it('names both edges of each day with the index and the move', () => {
        const indicator = make()
        indicator.setHistory(recorded('VXN'))
        const chart = new FakeChart(indicator)
        const last = days.at(-1)

        expect(chart.labels).toHaveLength(2 * days.length)
        expect(chart.labels.slice(-2)).toEqual([
            {
                text: 'VXN +403',
                x: chicago('2026-12-30', '17:00'),
                y: last?.upper,
            },
            {
                text: 'VXN -403',
                x: chicago('2026-12-30', '17:00'),
                y: last?.lower,
            },
        ])
        const [series] = chart.emitted.at(-1)?.series ?? []
        expect(series).toMatchObject({
            kind: 'step',
            style: { color: BAND_COLOR, width: 1, lineStyle: 'solid' },
        })
    })

    it('takes the settings of the person', () => {
        const indicator = make()
        indicator.setHistory(recorded('VXN'))
        const chart = new FakeChart(indicator)
        chart.running.setInputs({
            index: 'auto',
            color: '#00E5FF',
            width: 2,
            labels: false,
        })
        const [series] = chart.emitted.at(-1)?.series ?? []

        expect(chart.labels).toEqual([])
        expect(series).toMatchObject({
            style: { color: '#00E5FF', width: 2 },
        })
        expect(chart.line('Upper').at(-1)).toBe(days.at(-1)?.upper)
    })

    it('uses the VIX for what follows the S&P 500', () => {
        const mes = reference.MESH7.days
        const indicator = make()
        indicator.setHistory(recorded('VXN'))
        indicator.setHistory(recorded('VIX'))
        const chart = new FakeChart(indicator, {
            symbol: 'MESH7',
            bars: barsOf(mes),
        })

        expect(chart.line('Upper').at(-1)).toBe(mes.at(-1)?.upper)
        expect(chart.line('Lower').at(-1)).toBe(mes.at(-1)?.lower)
        expect(chart.labels.at(-1)?.text).toBe('VIX -72.9')
        expect(indicator.shown[0]?.index).toBe('VIX')
    })

    it('draws nothing for a symbol without an index, unless one is chosen', () => {
        const indicator = make()
        indicator.setHistory(recorded('VXN'))
        const unknown = new FakeChart(indicator, { symbol: 'AAPL' })
        const chosen = new FakeChart(indicator, {
            symbol: 'MYFEED:NQ-MAR27',
            inputs: { index: 'VXN' },
        })

        expect(unknown.line('Upper')).toEqual(prices.map(() => null))
        expect(indicator.shown[0]).toMatchObject({
            symbol: 'AAPL',
            index: null,
            missing: 'no index',
        })
        expect(chosen.line('Upper').at(-1)).toBe(days.at(-1)?.upper)
    })

    it('takes the market of a symbol from the app', () => {
        const indicator = make({
            marketOf: symbol =>
                symbol === 'MYFEED:NQ-MAR27'
                    ? {
                          root: 'NQ',
                          kind: 'future',
                          index: 'VXN',
                          session: {
                              timezone: 'America/Chicago',
                              open: '08:30',
                              close: '15:15',
                              dayStart: '17:00',
                          },
                      }
                    : null,
        })
        indicator.setHistory(recorded('VXN'))
        const chart = new FakeChart(indicator, { symbol: 'MYFEED:NQ-MAR27' })

        expect(chart.line('Upper').at(-1)).toBe(days.at(-1)?.upper)
    })

    it('draws nothing on daily bars, whose last price is not that of 15:15', () => {
        const indicator = make()
        indicator.setHistory(recorded('VXN'))
        const chart = new FakeChart(indicator, { timeframe: '1D' })

        expect(chart.line('Upper')).toEqual(prices.map(() => null))
        expect(indicator.shown[0]?.missing).toBe('daily bars')
    })

    it('draws on daily bars with the prices of the sessions from the app', () => {
        const indicator = make({
            closesOf: () =>
                days.map(({ referenceDay, reference: close }) => ({
                    day: referenceDay,
                    close,
                })),
        })
        indicator.setHistory(recorded('VXN'))
        const chart = new FakeChart(indicator, { timeframe: '1D' })

        expect(chart.line('Upper').at(-1)).toBe(days.at(-1)?.upper)
        expect(indicator.shown[0]?.missing).toBeNull()
    })

    it('says when the close of the index is an older one', () => {
        const indicator = make()
        indicator.setHistory(
            new IndexHistory(
                'VXN',
                recorded('VXN').closes.filter(({ day }) => day < '2026-12-30'),
            ),
        )
        const chart = new FakeChart(indicator)

        expect(indicator.shown[0]?.latest).toMatchObject({
            day: '2026-12-31',
            index: { day: '2026-12-29' },
            stale: { missing: '2026-12-30', reason: 'behind' },
        })
        // With the newer file the last day is drawn again, and the days before stay.
        const before = chart.line('Upper')
        indicator.setHistory(recorded('VXN'))
        const after = chart.line('Upper')

        expect(after.at(-1)).toBe(days.at(-1)?.upper)
        expect(after.at(-1)).not.toBe(before.at(-1))
        expect(after.slice(0, 20)).toEqual(before.slice(0, 20))
        expect(indicator.shown[0]?.latest?.stale).toBeNull()
    })

    it('leaves a day without a band when an older close is not wanted', () => {
        const indicator = make({ whenMissing: 'nothing' })
        indicator.setHistory(
            new IndexHistory(
                'VXN',
                recorded('VXN').closes.filter(({ day }) => day < '2026-12-30'),
            ),
        )
        const chart = new FakeChart(indicator)

        expect(chart.line('Upper').at(-1)).toBeNull()
        // The last label is that of the day before, which has its close.
        expect(chart.labels).toHaveLength(2 * (days.length - 1))
        expect(chart.labels.at(-1)?.text).toBe(
            `VXN -${days.at(-2)?.move.toFixed(0)}`,
        )
        expect(indicator.shown[0]?.latest).toMatchObject({
            band: null,
            stale: { missing: '2026-12-30', reason: 'behind' },
        })
    })

    it('does not work the band out again for a price of the bar that forms', () => {
        const indicator = make()
        indicator.setHistory(recorded('VXN'))
        const chart = new FakeChart(indicator)
        const last = chart.bars.at(-1)
        if (last === undefined) {
            throw new Error('The chart has bars')
        }

        expect(chart.emitted).toHaveLength(1)
        chart.bars = [...chart.bars.slice(0, -1), { ...last, close: 1 }]
        chart.running.onBars()
        expect(chart.emitted).toHaveLength(1)
        // A new bar is drawn, with the band of its day.
        chart.bars = [...chart.bars, { time: last.time + 60_000, close: 2 }]
        chart.running.onBars()
        expect(chart.emitted).toHaveLength(2)
        expect(chart.line('Upper')).toHaveLength(prices.length + 1)
        expect(chart.line('Upper').at(-1)).toBe(days.at(-1)?.upper)
    })

    it('forgets a chart that is gone', () => {
        const indicator = make()
        const chart = new FakeChart(indicator)
        chart.running.stop()
        indicator.setHistory(recorded('VXN'))

        expect(indicator.shown).toEqual([])
        expect(chart.emitted).toHaveLength(1)
    })
})
