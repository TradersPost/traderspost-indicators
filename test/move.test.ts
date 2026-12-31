import { describe, expect, it } from 'vitest'
import {
    bandOf,
    DAY_DIVISOR,
    expectedMove,
    expectedMoves,
    IndexHistory,
    type SessionClose,
    STOCKS,
} from '../src/index.ts'
import {
    barsOf,
    chicago,
    type ReferenceDay,
    recorded,
    reference,
} from './helpers.ts'

const closesOf = (days: readonly ReferenceDay[]): SessionClose[] =>
    [
        ...new Map(
            days.map(({ referenceDay, reference: close }) => [
                referenceDay,
                close,
            ]),
        ),
    ].map(([day, close]) => ({ day, close }))

const sets = [
    ['MNQH7', reference.MNQH7],
    ['MNQZ6', reference.MNQZ6],
    ['MESH7', reference.MESH7],
] as const

describe('bandOf', () => {
    it('is the price times one plus and minus the index divided by 1600', () => {
        expect(DAY_DIVISOR * 100).toBe(1600)
        expect(bandOf(1600, 20)).toEqual({
            percent: 1.25,
            move: 20,
            upper: 1620,
            lower: 1580,
        })
        // The newest day of the reference: a last price of 28000 and the VXN at 23.05, its close of 30 December 2026.
        expect(bandOf(28000, 23.05).upper).toBe(28403.375)
        expect(bandOf(28000, 23.05).lower).toBe(27596.625)
    })
})

describe('expectedMove', () => {
    it.each(sets)(
        'gives for %s what Python gave, from the last prices',
        (_, set) => {
            const history = recorded(set.index)
            const closes = closesOf(set.days)

            expect(set.days.length).toBeGreaterThan(7)
            for (const expected of set.days) {
                const move = expectedMove(expected.day, closes, history)

                expect(move?.reference).toEqual({
                    day: expected.referenceDay,
                    close: expected.reference,
                })
                expect(move?.index).toEqual({
                    day: expected.indexDay,
                    close: expected.index,
                })
                expect(move?.band?.move).toBe(expected.move)
                expect(move?.band?.upper).toBe(expected.upper)
                expect(move?.band?.lower).toBe(expected.lower)
            }
        },
    )

    it('never uses the session of the day itself or a later one', () => {
        const history = recorded('VXN')
        const closes = closesOf(reference.MNQH7.days)
        const before = expectedMove('2026-12-30', closes, history)
        // The same day again, with a price for its own session and without what came after.
        const known = closes.filter(({ day }) => day < '2026-12-30')
        const early = expectedMove(
            '2026-12-30',
            [...known, { day: '2026-12-30', close: 1 }],
            history.since('2026-01-01'),
        )
        const cut = expectedMove(
            '2026-12-30',
            known,
            new IndexHistory(
                'VXN',
                history.closes.filter(({ day }) => day < '2026-12-30'),
            ),
        )

        expect(before?.reference.day).toBe('2026-12-29')
        expect(before?.index?.day).toBe('2026-12-29')
        expect(early).toEqual(before)
        expect(cut).toEqual(before)
    })

    it('says when the index has no close for the day of the reference', () => {
        const history = recorded('VXN')
        const closes = closesOf(reference.MNQH7.days)
        // The futures traded on Thanksgiving, 26 November 2026, and the options did not.
        const friday = expectedMove('2026-11-27', closes, history)

        expect(friday?.reference.day).toBe('2026-11-26')
        expect(friday?.stale).toEqual({ missing: '2026-11-26', reason: 'gap' })
        expect(friday?.index).toEqual({ day: '2026-11-25', close: 38.54 })
        // Python used the same older close for that day.
        expect(friday?.band?.upper).toBe(
            reference.MNQH7.days.find(({ day }) => day === '2026-11-27')?.upper,
        )
        expect(friday?.band?.upper).toBeCloseTo(
            (friday?.reference.close ?? 0) * (1 + 38.54 / 1600),
            6,
        )
        // Every other day of the reference has the close of its own day.
        for (const { day } of reference.MNQH7.days) {
            if (day !== '2026-11-27') {
                expect(expectedMove(day, closes, history)?.stale).toBeNull()
            }
        }
    })

    it('gives no band for such a day when an older close is not wanted', () => {
        const move = expectedMove(
            '2026-11-27',
            closesOf(reference.MNQH7.days),
            recorded('VXN'),
            { whenMissing: 'nothing' },
        )

        expect(move?.stale).toEqual({ missing: '2026-11-26', reason: 'gap' })
        expect(move?.index).toBeNull()
        expect(move?.band).toBeNull()
    })

    it('says when the history ends before the day of the reference', () => {
        const closes = closesOf(reference.MNQH7.days)
        const old = new IndexHistory(
            'VXN',
            recorded('VXN').closes.filter(({ day }) => day <= '2026-12-23'),
        )
        const move = expectedMove('2026-12-31', closes, old)

        expect(move?.reference.day).toBe('2026-12-30')
        expect(move?.stale).toEqual({
            missing: '2026-12-30',
            reason: 'behind',
        })
        expect(move?.index?.day).toBe('2026-12-23')
        expect(
            expectedMove('2026-12-31', closes, old, { whenMissing: 'nothing' })
                ?.band,
        ).toBeNull()
    })

    it('has no band without any close of the index', () => {
        const closes = [{ day: '2026-12-30', close: 28000 }]
        const move = expectedMove(
            '2026-12-31',
            closes,
            new IndexHistory('VXN', []),
        )
        const tooNew = expectedMove(
            '2026-08-28',
            [{ day: '2026-08-27', close: 100 }],
            recorded('VXN'),
        )

        expect(move?.stale).toEqual({ missing: '2026-12-30', reason: 'behind' })
        expect(move?.band).toBeNull()
        // The recorded part starts later than this day.
        expect(tooNew?.stale).toEqual({ missing: '2026-08-27', reason: 'gap' })
        expect(tooNew?.index).toBeNull()
        expect(tooNew?.band).toBeNull()
    })

    it('goes over a weekend and a holiday to the session before', () => {
        const history = recorded('VXN')
        const closes = closesOf(reference.MNQH7.days)

        // A Monday has the Friday.
        expect(expectedMove('2026-12-21', closes, history)?.reference.day).toBe(
            '2026-12-18',
        )
        // Nothing traded on Christmas, a Friday: the Monday after has the Thursday, when both closed early.
        const monday = expectedMove('2026-12-28', closes, history)
        expect(monday?.reference.day).toBe('2026-12-24')
        expect(monday?.index).toEqual({ day: '2026-12-24', close: 20.14 })
        expect(monday?.stale).toBeNull()
        expect(monday?.skipped).toEqual([])
    })

    it('says when the prices have no session for a day the index closed on', () => {
        const history = recorded('VXN')
        const closes = closesOf(reference.MNQH7.days).filter(
            ({ day }) => day !== '2026-12-22' && day !== '2026-12-23',
        )
        const move = expectedMove('2026-12-24', closes, history)

        expect(move?.reference.day).toBe('2026-12-21')
        expect(move?.index?.day).toBe('2026-12-21')
        expect(move?.stale).toBeNull()
        expect(move?.skipped).toEqual(['2026-12-22', '2026-12-23'])
    })

    it('has none for a day without a session before it', () => {
        expect(
            expectedMove(
                '2026-12-30',
                [{ day: '2026-12-30', close: 1 }],
                recorded('VXN'),
            ),
        ).toBeNull()
        expect(expectedMove('2026-12-30', [], recorded('VXN'))).toBeNull()
    })

    it('refuses prices that are not in order', () => {
        const closes = [
            { day: '2026-12-30', close: 1 },
            { day: '2026-12-29', close: 2 },
        ]

        expect(() =>
            expectedMove('2026-12-31', closes, recorded('VXN')),
        ).toThrow('in order, the oldest first')
    })
})

describe('expectedMoves', () => {
    it.each(sets)(
        'gives for %s what Python gave, from bars of a minute',
        (_, set) => {
            const moves = expectedMoves(barsOf(set.days), recorded(set.index), {
                barMinutes: 1,
            })

            expect(moves.index).toBe(set.index)
            expect(moves.days.map(({ day }) => day)).toEqual(
                set.days.map(({ day }) => day),
            )
            for (const expected of set.days) {
                const move = moves.of(expected.day)

                expect(move?.reference.day).toBe(expected.referenceDay)
                expect(move?.reference.close).toBe(expected.reference)
                expect(move?.index).toEqual({
                    day: expected.indexDay,
                    close: expected.index,
                })
                expect(move?.band?.upper).toBe(expected.upper)
                expect(move?.band?.lower).toBe(expected.lower)
                expect(move?.skipped).toEqual([])
            }
            expect(moves.latest?.day).toBe(set.days.at(-1)?.day)
        },
    )

    it('uses the last price before 15:15, not one after it', () => {
        const [first] = reference.MNQH7.days
        const moves = expectedMoves(
            barsOf(reference.MNQH7.days),
            recorded('VXN'),
        )
        const reference0 = moves.days[0]?.reference

        expect(reference0?.close).toBe(first?.reference)
        expect(reference0?.time).toBe(
            chicago(first?.referenceDay ?? '', '15:14'),
        )
    })

    it('finds the day of a moment: the evening belongs to the day after', () => {
        const moves = expectedMoves(
            barsOf(reference.MNQH7.days),
            recorded('VXN'),
        )

        expect(moves.at(chicago('2026-12-29', '16:59'))?.day).toBe('2026-12-29')
        expect(moves.at(chicago('2026-12-29', '17:00'))?.day).toBe('2026-12-30')
        expect(moves.at(chicago('2026-12-30', '10:00'))?.reference.day).toBe(
            '2026-12-29',
        )
        // The evening of the Sunday after the clocks changed belongs to Monday 2 November, which has the Friday.
        expect(moves.at(chicago('2026-11-01', '17:00'))?.day).toBe('2026-11-02')
        expect(moves.at(chicago('2026-11-01', '17:00'))?.reference.day).toBe(
            '2026-10-30',
        )
        expect(moves.at(chicago('2027-06-01', '10:00'))).toBeNull()
        expect(moves.of('2026-10-19')).toBeNull()
    })

    it('does not change a day when later bars and closes come', () => {
        const days = reference.MNQH7.days
        const all = expectedMoves(barsOf(days), recorded('VXN'))
        // As it was at 10:00 on 24 November: no later bar, and no close of the index from that day on.
        const then = chicago('2026-11-24', '10:00')
        const early = expectedMoves(
            barsOf(days).filter(({ time }) => time <= then),
            new IndexHistory(
                'VXN',
                recorded('VXN').closes.filter(({ day }) => day < '2026-11-24'),
            ),
        )

        expect(early.latest?.day).toBe('2026-11-24')
        expect(early.latest).toEqual(all.of('2026-11-24'))
        expect(early.days).toEqual(all.days.slice(0, early.days.length))
    })

    it('says so when the bars lack a session', () => {
        const bars = barsOf(reference.MNQH7.days).filter(
            ({ time }) =>
                time < chicago('2026-12-22', '08:00') ||
                time > chicago('2026-12-22', '16:30'),
        )
        const move = expectedMoves(bars, recorded('VXN')).of('2026-12-23')

        expect(move?.reference.day).toBe('2026-12-21')
        expect(move?.skipped).toEqual(['2026-12-22'])
    })

    it('takes the prices of the sessions from elsewhere for daily bars', () => {
        const days = reference.MNQH7.days.slice(-5)
        // A daily bar starts at midnight in UTC here, as many feeds have it.
        const bars = days.map(({ day, reference: close }) => ({
            time: Date.parse(`${day}T00:00:00Z`),
            close,
        }))
        const moves = expectedMoves(bars, recorded('VXN'), {
            session: { ...STOCKS, timezone: 'UTC', dayStart: '24:00' },
            closes: closesOf(days),
        })

        expect(moves.days.map(({ day }) => day)).toEqual(
            days.map(({ day }) => day),
        )
        expect(moves.latest?.band?.upper).toBe(days.at(-1)?.upper)
        // Without them a daily bar has no regular session to tell.
        expect(
            expectedMoves(bars, recorded('VXN'), {
                session: { ...STOCKS, timezone: 'UTC', dayStart: '24:00' },
            }).days,
        ).toEqual([])
    })

    it('has nothing without bars', () => {
        const moves = expectedMoves([], recorded('VXN'))

        expect(moves.days).toEqual([])
        expect(moves.latest).toBeNull()
    })
})
