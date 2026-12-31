import { describe, expect, it } from 'vitest'
import {
    INDEX_FUTURES,
    SessionClock,
    STOCKS,
    sessionCloses,
} from '../src/index.ts'
import { chicago } from './helpers.ts'

const newYork = (day: string, time: string): number =>
    chicago(day, time) - 3_600_000

describe('SessionClock', () => {
    const futures = new SessionClock()

    it('starts the trading day of a future at 17:00 the evening before', () => {
        expect(futures.session).toBe(INDEX_FUTURES)
        expect(futures.dayOf(chicago('2026-12-29', '16:59'))).toBe('2026-12-29')
        expect(futures.dayOf(chicago('2026-12-29', '17:00'))).toBe('2026-12-30')
        expect(futures.dayOf(chicago('2026-12-30', '03:00'))).toBe('2026-12-30')
        expect(futures.dayOf(chicago('2026-12-30', '15:20'))).toBe('2026-12-30')
        // In summer too, when Chicago is an hour nearer to UTC.
        expect(futures.dayOf(chicago('2026-07-14', '16:59'))).toBe('2026-07-14')
        expect(futures.dayOf(chicago('2026-07-14', '17:00'))).toBe('2026-07-15')
    })

    it('gives the weekend to the Monday', () => {
        // The evening of a Sunday is where the week starts.
        expect(futures.dayOf(chicago('2026-12-27', '17:00'))).toBe('2026-12-28')
        // What a feed should not have: the evening of a Friday, a Saturday, and a Sunday before 17:00.
        expect(futures.dayOf(chicago('2026-12-18', '17:30'))).toBe('2026-12-21')
        expect(futures.dayOf(chicago('2026-12-19', '12:00'))).toBe('2026-12-21')
        expect(futures.dayOf(chicago('2026-12-20', '12:00'))).toBe('2026-12-21')
        expect(futures.dayOf(chicago('2026-12-18', '16:00'))).toBe('2026-12-18')
    })

    it('has the regular session from 8:30 to 15:15 on weekdays', () => {
        const at = (time: string, barMinutes?: number) =>
            futures.regularDayOf(chicago('2026-12-30', time), barMinutes)

        expect(at('08:29')).toBeNull()
        expect(at('08:30')).toBe('2026-12-30')
        expect(at('15:14')).toBe('2026-12-30')
        expect(at('15:15')).toBeNull()
        expect(at('17:00')).toBeNull()
        expect(futures.regularDayOf(chicago('2026-12-27', '18:00'))).toBeNull()
        expect(futures.regularDayOf(chicago('2026-12-26', '10:00'))).toBeNull()
    })

    it('leaves out a bar that is not over when the session is', () => {
        const at = (time: string, barMinutes: number) =>
            futures.regularDayOf(chicago('2026-12-30', time), barMinutes)

        expect(at('15:14', 1)).toBe('2026-12-30')
        expect(at('15:10', 5)).toBe('2026-12-30')
        expect(at('15:00', 15)).toBe('2026-12-30')
        expect(at('15:00', 30)).toBeNull()
        expect(at('14:30', 30)).toBe('2026-12-30')
        expect(at('15:00', 120)).toBeNull()
        expect(at('13:00', 120)).toBe('2026-12-30')
    })

    it('has the hours of stocks in New York', () => {
        const stocks = new SessionClock(STOCKS)

        expect(stocks.dayOf(newYork('2026-12-30', '19:59'))).toBe('2026-12-30')
        expect(stocks.dayOf(newYork('2026-12-30', '20:00'))).toBe('2026-12-31')
        expect(stocks.dayOf(newYork('2026-12-30', '04:00'))).toBe('2026-12-30')
        expect(stocks.regularDayOf(newYork('2026-12-30', '09:29'))).toBeNull()
        expect(stocks.regularDayOf(newYork('2026-12-30', '09:30'))).toBe(
            '2026-12-30',
        )
        expect(stocks.regularDayOf(newYork('2026-12-30', '15:59'))).toBe(
            '2026-12-30',
        )
        expect(stocks.regularDayOf(newYork('2026-12-30', '16:00'))).toBeNull()
    })

    it('takes a trading day that is the day of the calendar', () => {
        const clock = new SessionClock({ ...STOCKS, dayStart: '24:00' })

        expect(clock.dayOf(newYork('2026-12-30', '23:59'))).toBe('2026-12-30')
        expect(clock.dayOf(newYork('2026-12-31', '00:00'))).toBe('2026-12-31')
    })

    it('refuses hours that can not be', () => {
        expect(
            () => new SessionClock({ ...INDEX_FUTURES, open: '8:30' }),
        ).toThrow('The open of a session is a time as 08:30: 8:30')
        expect(
            () => new SessionClock({ ...INDEX_FUTURES, close: '15:60' }),
        ).toThrow('close')
        expect(
            () => new SessionClock({ ...INDEX_FUTURES, dayStart: '12:00' }),
        ).toThrow('A session opens before it closes')
        expect(
            () => new SessionClock({ ...INDEX_FUTURES, open: '16:00' }),
        ).toThrow('A session opens before it closes')
        expect(
            () => new SessionClock({ ...INDEX_FUTURES, timezone: 'Chicago' }),
        ).toThrow('Not a time zone')
    })
})

describe('sessionCloses', () => {
    it('gives the last price before 15:15 of each day with a regular session', () => {
        const closes = sessionCloses([
            { time: chicago('2026-12-28', '17:00'), close: 1 },
            { time: chicago('2026-12-29', '08:30'), close: 2 },
            { time: chicago('2026-12-29', '15:14'), close: 3 },
            { time: chicago('2026-12-29', '15:15'), close: 4 },
            { time: chicago('2026-12-29', '17:00'), close: 5 },
            { time: chicago('2026-12-30', '10:00'), close: 6 },
            { time: chicago('2026-12-30', '11:59'), close: 7 },
        ])

        expect(closes).toEqual([
            {
                day: '2026-12-29',
                close: 3,
                time: chicago('2026-12-29', '15:14'),
            },
            {
                day: '2026-12-30',
                close: 7,
                time: chicago('2026-12-30', '11:59'),
            },
        ])
    })

    it('does not need the bars in order, and passes over one without a price', () => {
        const closes = sessionCloses([
            { time: chicago('2026-12-30', '15:14'), close: 7 },
            { time: chicago('2026-12-29', '15:14'), close: Number.NaN },
            { time: chicago('2026-12-29', '15:13'), close: 3 },
            { time: chicago('2026-12-30', '09:00'), close: 6 },
        ])

        expect(closes.map(({ day, close }) => [day, close])).toEqual([
            ['2026-12-29', 3],
            ['2026-12-30', 7],
        ])
    })

    it('takes the bar before when the last one reaches past the close', () => {
        const bars = [
            { time: chicago('2026-12-30', '14:30'), close: 10 },
            { time: chicago('2026-12-30', '15:00'), close: 11 },
        ]

        expect(sessionCloses(bars)[0]?.close).toBe(11)
        expect(sessionCloses(bars, { barMinutes: 15 })[0]?.close).toBe(11)
        expect(sessionCloses(bars, { barMinutes: 30 })[0]?.close).toBe(10)
    })

    it('says how long before the close the last price is from', () => {
        const early = (barMinutes: number, ...times: string[]) =>
            sessionCloses(
                times.map(time => ({
                    time: chicago('2026-12-30', time),
                    close: 1,
                })),
                { barMinutes },
            )[0]?.early

        expect(early(1, '15:13', '15:14')).toBe(0)
        expect(early(15, '14:45', '15:00')).toBe(0)
        // The bar of 15:00 is not over at 15:15, so the price is that of 15:00.
        expect(early(30, '14:30', '15:00')).toBe(15)
        expect(early(120, '11:00', '13:00', '15:00')).toBe(15)
        // The feed stopped, or the session ended at noon, as on 24 December.
        expect(early(1, '11:58', '11:59')).toBe(195)
        // Without the length of the bars it is not known.
        expect(
            sessionCloses([
                { time: chicago('2026-12-30', '15:14'), close: 1 },
            ])[0],
        ).not.toHaveProperty('early')
    })

    it('has nothing for a day without regular hours', () => {
        expect(
            sessionCloses([
                { time: chicago('2026-12-25', '03:00'), close: 1 },
                { time: chicago('2026-12-26', '10:00'), close: 2 },
            ]),
        ).toEqual([])
    })
})
