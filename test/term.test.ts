import { describe, expect, it } from 'vitest'
import {
    IndexHistory,
    parseHistory,
    RANK_MIN_DAYS,
    TERM_INDEXES,
    TermStructure,
    termLine,
    termTitle,
} from '../src/index.ts'
import { fixture } from './helpers.ts'

interface Day {
    day: string
    inverted: number
    state: string
    ratio: number
}

// What the program this was taken from made of the same files. The fixture says how.
const theirs = (JSON.parse(fixture('term.json')) as { days: Day[] }).days
const histories = TERM_INDEXES.map(index =>
    parseHistory(index, fixture(`${index}_History.csv`)),
)

/** A history with the same close on every day of a row of days. */
const flat = (index: string, closes: number[]): IndexHistory =>
    new IndexHistory(
        index,
        closes.map((close, at) => ({
            day: new Date(Date.UTC(2026, 0, 1 + at)).toISOString().slice(0, 10),
            close,
        })),
    )

describe('TermStructure', () => {
    it('gives the states of the program it was taken from', () => {
        const term = new TermStructure(histories)

        expect(term.curves.map(({ day }) => day)).toEqual(
            theirs.map(({ day }) => day),
        )
        for (const { day, inverted, state, ratio } of theirs) {
            const curve = term.on(day)
            expect(curve?.inverted, day).toBe(inverted)
            expect(curve?.state, day).toBe(state)
            expect(curve?.ratio, day).toBeCloseTo(ratio, 12)
        }
        // All four states are among them.
        expect(new Set(term.curves.map(({ state }) => state)).size).toBe(4)
    })

    it('counts the pairs whose near index is above the far one', () => {
        const of = (
            near: number,
            month: number,
            quarter: number,
            half: number,
        ) =>
            new TermStructure([
                flat('VIX9D', [near]),
                flat('VIX', [month]),
                flat('VIX3M', [quarter]),
                flat('VIX6M', [half]),
            ]).last

        expect(of(12, 15, 18, 20)).toMatchObject({
            inverted: 0,
            state: 'stable',
            nearAbove: false,
            ratio: 15 / 18,
            rank: null,
        })
        expect(of(16, 15, 18, 20)).toMatchObject({
            inverted: 1,
            state: 'caution',
            nearAbove: true,
        })
        expect(of(30, 25, 22, 24)).toMatchObject({
            inverted: 2,
            state: 'stressed',
        })
        expect(of(40, 35, 30, 28)).toMatchObject({
            inverted: 3,
            state: 'risky',
        })
        // The same close on both sides is not above.
        expect(of(15, 15, 15, 15)?.state).toBe('stable')
        expect(of(12, 15, 18, 20)?.closes.VIX1Y).toBeNull()
    })

    it('gives a trading day only what closed before it', () => {
        const term = new TermStructure(histories)

        expect(term.before('2026-12-31')?.day).toBe('2026-12-30')
        expect(term.before('2026-12-30')?.day).toBe('2026-12-29')
        // A Monday has the Friday, and the first day has nothing before it.
        expect(term.before('2026-12-28')?.day).toBe('2026-12-24')
        expect(term.before('2026-08-31')).toBeNull()
        expect(term.on('2026-12-25')).toBeNull()
        expect(term.last?.day).toBe('2026-12-30')
        expect(
            term.between('2026-12-28', '2026-12-29').map(({ day }) => day),
        ).toEqual(['2026-12-28', '2026-12-29'])
    })

    it('ranks the ratio among the earlier days only, once there are enough', () => {
        // The ratio rises every day, so each day is above all the earlier ones.
        const days = RANK_MIN_DAYS + 2
        const rising = Array.from({ length: days }, (_, at) => 10 + at / 100)
        const term = new TermStructure([
            flat('VIX9D', rising),
            flat('VIX', rising),
            flat(
                'VIX3M',
                rising.map(() => 20),
            ),
            flat(
                'VIX6M',
                rising.map(() => 22),
            ),
        ])

        expect(term.curves[RANK_MIN_DAYS - 1]?.rank).toBeNull()
        expect(term.curves[RANK_MIN_DAYS]?.rank).toBe(100)
        // And a day under all of them.
        const low = new TermStructure([
            flat('VIX9D', [...rising, 5]),
            flat('VIX', [...rising, 5]),
            flat(
                'VIX3M',
                [...rising, 20].map(() => 20),
            ),
            flat(
                'VIX6M',
                [...rising, 22].map(() => 22),
            ),
        ])
        expect(low.last?.rank).toBe(0)
    })

    it('leaves out a day on which one of the four did not close, and says which index is missing', () => {
        const term = new TermStructure([
            flat('VIX9D', [12, 13, 14]),
            flat('VIX', [15, 15, 15]),
            flat('VIX3M', [18, 18]),
            flat('VIX6M', [20, 20, 20]),
        ])

        expect(term.curves).toHaveLength(2)
        expect(
            () => new TermStructure([flat('VIX9D', [12]), flat('VIX', [15])]),
        ).toThrow(/VIX3M is missing/)
    })

    it('says it in English', () => {
        const term = new TermStructure(histories)
        const last = term.last

        expect(termTitle(null)).toBe('VIX term structure')
        expect(termTitle(last)).toBe('VIX term structure, Stable')
        expect(last === null ? '' : termLine(last)).toBe(
            'Wed Dec 30 2026: Stable, 0 of 3 pairs inverted. VIX9D 14.80, VIX 16.82, VIX3M 19.12, VIX6M 21.38, VIX1Y 22.56. VIX / VIX3M 0.880',
        )
    })
})
