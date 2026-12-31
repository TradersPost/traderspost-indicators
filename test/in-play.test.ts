import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
    FUTURES_DAY,
    type InPlayHours,
    inPlay,
    STOCKS_DAY,
    type VolumeBar,
} from '../src/in-play.ts'

interface Fixture {
    hours: InPlayHours
    barMinutes: number
    bars: [number, number, number, number, number, number][]
    expected: [number | null, number | null, number | null, number | null][]
}

// Invented bars, and what the program this was taken from made of them. The fixture says how.
const fixture: Fixture = JSON.parse(
    readFileSync(new URL('./fixtures/in-play.json', import.meta.url), 'utf8'),
)
const bars: VolumeBar[] = fixture.bars.map(
    ([time, open, high, low, close, volume]) => ({
        time,
        open,
        high,
        low,
        close,
        volume,
    }),
)

const MINUTE = 60_000

/** Days of stock hours in New York in winter: 13 bars of 30 minutes from 14:30 UTC, each with the same volume and the same move. */
function stockDays(
    count: number,
    of: (day: number) => { volume: number; move: number },
): VolumeBar[] {
    const made: VolumeBar[] = []
    // Monday 5 January 2026. Weekends are left out.
    let day = Date.UTC(2026, 0, 5)
    for (let number = 0; number < count; number++) {
        const { volume, move } = of(number)
        let price = 100
        for (let bar = 0; bar < 13; bar++) {
            const close = price + (bar % 2 === 0 ? move : -move)
            made.push({
                time: day + (14 * 60 + 30 + bar * 30) * MINUTE,
                open: price,
                high: Math.max(price, close),
                low: Math.min(price, close),
                close,
                volume,
            })
            price = close
        }
        day += (new Date(day).getUTCDay() === 5 ? 3 : 1) * 86_400_000
    }

    return made
}

describe('inPlay', () => {
    it('gives the numbers of the program it was taken from', () => {
        const { values } = inPlay(bars, {
            hours: fixture.hours,
            barMinutes: fixture.barMinutes,
        })

        expect(values).toHaveLength(fixture.expected.length)
        let scored = 0
        for (const [
            at,
            [rvol, rvlt, score, left],
        ] of fixture.expected.entries()) {
            const value = values[at]
            for (const [mine, theirs] of [
                [value?.rvol, rvol],
                [value?.rvlt, rvlt],
                [value?.score, score],
                [value?.normalLeft, left],
            ] as const) {
                if (theirs === null) {
                    expect(mine, `bar ${at}`).toBeNull()
                } else {
                    expect(mine, `bar ${at}`).toBeCloseTo(theirs, 9)
                }
            }
            scored += score === null ? 0 : 1
        }
        expect(scored).toBeGreaterThan(1000)
    })

    it('has no numbers before there are enough sessions, and a normal day reads 1', () => {
        const days = stockDays(22, () => ({ volume: 1000, move: 1 }))
        const {
            values,
            days: told,
            latest,
        } = inPlay(days, {
            hours: STOCKS_DAY,
            barMinutes: 30,
        })

        expect(told).toHaveLength(22)
        expect(told.every(({ isComplete }) => isComplete)).toBe(true)
        // Twenty sessions are needed before a day, so the first twenty have nothing.
        expect(
            values.slice(0, 20 * 13).every(({ score }) => score === null),
        ).toBe(true)
        expect(values[20 * 13]).toEqual({
            rvol: 1,
            rvlt: 1,
            score: 1,
            state: 'normal',
            // Every day goes one point up and down again.
            normalLeft: 1,
        })
        expect(latest?.score).toBe(1)
    })

    it('reads a day with twice the volume and twice the moves as in play, and half of both as quiet', () => {
        const busy = inPlay(
            stockDays(21, day =>
                day === 20
                    ? { volume: 2000, move: 2 }
                    : { volume: 1000, move: 1 },
            ),
            { hours: STOCKS_DAY, barMinutes: 30 },
        )
        const slow = inPlay(
            stockDays(21, day =>
                day === 20
                    ? { volume: 500, move: 0.5 }
                    : { volume: 1000, move: 1 },
            ),
            { hours: STOCKS_DAY, barMinutes: 30 },
        )

        expect(busy.latest).toMatchObject({
            rvol: 2,
            rvlt: 2,
            score: 2,
            state: 'in play',
        })
        expect(slow.latest).toMatchObject({
            rvol: 0.5,
            rvlt: 0.5,
            score: 0.5,
            state: 'quiet',
        })
    })

    it('does not let a day count itself, nor a day that started late or ended early', () => {
        const all = stockDays(22, day => ({
            volume: day === 20 ? 9000 : 1000,
            move: 1,
        }))
        // The twenty-first day ends at noon: its last bars are taken away.
        const cut = all.filter((_, at) => at < 20 * 13 + 5 || at >= 21 * 13)
        const { days, latest } = inPlay(cut, {
            hours: STOCKS_DAY,
            barMinutes: 30,
        })

        expect(days[20]?.isComplete).toBe(false)
        // The day after it still reads against the twenty before the short one, which all traded 1000.
        expect(latest?.rvol).toBe(1)
    })

    it('gives a shorter bar the numbers of the last step that was over when it was', () => {
        const days = stockDays(21, () => ({ volume: 1000, move: 1 }))
        const whole = inPlay(days, { hours: STOCKS_DAY, barMinutes: 30 })
        // Each bar of 30 minutes as three of 10: the volume in thirds and the move in the last one.
        const short = days.flatMap(bar =>
            [0, 1, 2].map(part => ({
                ...bar,
                time: bar.time + part * 10 * MINUTE,
                open: bar.open,
                close: part === 2 ? bar.close : bar.open,
                high: part === 2 ? bar.high : bar.open,
                low: part === 2 ? bar.low : bar.open,
                volume:
                    (bar.volume ?? 0) / 4 +
                    (part === 2 ? (bar.volume ?? 0) / 4 : 0),
            })),
        )
        const { values } = inPlay(short, {
            hours: STOCKS_DAY,
            barMinutes: 30,
            givenMinutes: 10,
        })
        const first = 20 * 13

        // The first two bars of the day are in a step that is not over, and there is none before it.
        expect(values[first * 3]?.score).toBeNull()
        expect(values[first * 3 + 1]?.score).toBeNull()
        expect(values[first * 3 + 2]).toEqual(whole.values[first])
        // In the second step the first two bars still have the numbers of the first step.
        expect(values[first * 3 + 3]).toEqual(whole.values[first])
        expect(values[first * 3 + 5]).toEqual(whole.values[first + 1])
    })

    it('leaves out what trades outside of the hours', () => {
        const days = stockDays(21, () => ({ volume: 1000, move: 1 }))
        const last = days.at(-1)
        const after = {
            ...(last ?? days[0]),
            time: (last?.time ?? 0) + 60 * MINUTE,
        } as VolumeBar
        const { values } = inPlay([...days, after], {
            hours: STOCKS_DAY,
            barMinutes: 30,
        })

        expect(values.at(-1)?.score).toBeNull()
        expect(values.at(-2)?.score).toBe(1)
    })

    it('says when the hours and the steps do not fit', () => {
        expect(() => inPlay([], { hours: FUTURES_DAY, barMinutes: 0 })).toThrow(
            /do not fit steps of 0 minutes/,
        )
        // The close of 15:15 is in the step of 15:00 with bars of 30 minutes.
        expect(
            inPlay([], { hours: FUTURES_DAY, barMinutes: 30 }).values,
        ).toEqual([])
        expect(inPlay([], { barMinutes: 5 })).toEqual({
            values: [],
            days: [],
            latest: null,
        })
    })
})
