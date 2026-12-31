import { describe, expect, it } from 'vitest'
import {
    bandLines,
    bandText,
    dayText,
    expectedMoves,
    moveLine,
    moveText,
    staleText,
} from '../src/index.ts'
import { barsOf, chicago, recorded, reference } from './helpers.ts'

const days = reference.MNQH7.days.filter(({ day }) => day >= '2026-11-25')
const bars = barsOf(days)
const moves = expectedMoves(bars, recorded('VXN'), { barMinutes: 1 })

describe('bandLines', () => {
    const lines = bandLines(bars, moves)

    it('has one value for each bar, the same for a whole trading day', () => {
        expect(lines.upper).toHaveLength(bars.length)
        expect(lines.lower).toHaveLength(bars.length)
        bars.forEach(({ time }, at) => {
            const band = moves.at(time)?.band ?? null

            expect(lines.upper[at]).toBe(band?.upper ?? null)
            expect(lines.lower[at]).toBe(band?.lower ?? null)
        })
        // The band changes at 17:00, not at midnight and not at the open.
        const evening = bars.findIndex(
            ({ time }) => time === chicago('2026-12-29', '17:00'),
        )
        const expected = days.find(({ day }) => day === '2026-12-30')
        expect(lines.upper[evening]).toBe(expected?.upper)
        expect(lines.upper[evening - 1]).not.toBe(expected?.upper)
    })

    it('has no value for bars before the first day with a band', () => {
        // The first bars are the regular session of 24 November, which has no session before it here.
        expect(lines.upper[0]).toBeNull()
        expect(lines.lower[0]).toBeNull()
    })

    it('has each trading day from its first bar to its last', () => {
        expect(lines.spans.map(({ move }) => move.day)).toEqual(
            moves.days.map(({ day }) => day),
        )
        const span = lines.spans.find(({ move }) => move.day === '2026-12-30')
        const expected = days.find(({ day }) => day === '2026-12-30')

        expect(span).toMatchObject({
            from: chicago('2026-12-29', '17:00'),
            to: chicago('2026-12-30', '15:59'),
            band: { upper: expected?.upper, lower: expected?.lower },
        })
        expect(span?.move).toBe(moves.of('2026-12-30'))
    })

    it('has no span for a day without a band', () => {
        const without = expectedMoves(bars, recorded('VXN'), {
            whenMissing: 'nothing',
        })
        const spans = bandLines(bars, without).spans.map(({ move }) => move.day)

        // The index had no close on Thanksgiving, the day of the reference of the Friday after it.
        expect(without.of('2026-11-27')?.band).toBeNull()
        expect(spans).not.toContain('2026-11-27')
        expect(spans).toHaveLength(without.days.length - 1)
    })
})

describe('text', () => {
    it('names an edge with the index and the move', () => {
        expect(bandText('VXN', 597.2, 'upper')).toBe('VXN +597')
        expect(bandText('VXN', 597.2, 'lower')).toBe('VXN -597')
        expect(bandText('VIX', 72.89, 'upper')).toBe('VIX +72.9')
        expect(bandText('VIX', 5.912, 'lower')).toBe('VIX -5.91')
        expect(bandText('VIX', 5.912, 'lower', 1)).toBe('VIX -5.9')
        expect(moveText(403.38)).toBe('403')
    })

    it('says a day in words', () => {
        expect(dayText('2026-11-26')).toBe('Thu Nov 26 2026')
        expect(dayText('2027-01-01')).toBe('Fri Jan 1 2027')
        expect(dayText('soon')).toBe('soon')
    })

    it('says what is wrong with the close of the index', () => {
        const friday = moves.of('2026-11-27')
        const usual = moves.of('2026-12-31')
        if (friday === null || usual === null) {
            throw new Error('The reference has both days')
        }

        expect(staleText('VXN', usual)).toBeNull()
        expect(staleText('VXN', friday)).toBe(
            'VXN has no close for Thu Nov 26 2026: the close of Wed Nov 25 2026 is used',
        )
        expect(
            staleText('VXN', {
                ...friday,
                index: null,
                band: null,
                stale: { missing: '2026-11-26', reason: 'behind' },
            }),
        ).toBe('The history of VXN ends before Thu Nov 26 2026: no band')
        expect(moveLine('VXN', usual)).toBe(
            'Thu Dec 31 2026: VXN 23.05, 403 points around 28000 of Wed Dec 30 2026, 27596.63 to 28403.38',
        )
        expect(
            moveLine('VXN', {
                ...usual,
                reference: { ...usual.reference, early: 15 },
            }),
        ).toContain(
            '28403.38. That price is from 15 minutes before the close of the session',
        )
        expect(
            moveLine('VXN', { ...friday, skipped: ['2026-11-26'] }),
        ).toContain(
            'VXN has no close for Thu Nov 26 2026: the close of Wed Nov 25 2026 is used. The prices have no regular session for Thu Nov 26 2026',
        )
    })
})
