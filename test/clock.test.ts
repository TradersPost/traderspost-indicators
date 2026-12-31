import { describe, expect, it } from 'vitest'
import { addDays, isDay, wallClock, weekdayOf } from '../src/index.ts'

describe('wallClock', () => {
    it('shows the clock in Chicago before and after the clocks change', () => {
        const clock = wallClock('America/Chicago')

        // 8 March 2026, 07:59 UTC is 01:59, and a minute later it is 03:00.
        expect(clock(Date.UTC(2026, 2, 8, 7, 59))).toEqual({
            day: '2026-03-08',
            minute: 119,
            weekday: 7,
        })
        expect(clock(Date.UTC(2026, 2, 8, 8, 0)).minute).toBe(180)
        // 1 November 2026, 06:59 UTC is 01:59, and a minute later it is 01:00 again.
        expect(clock(Date.UTC(2026, 10, 1, 6, 59)).minute).toBe(119)
        expect(clock(Date.UTC(2026, 10, 1, 7, 0)).minute).toBe(60)
        expect(clock(Date.UTC(2026, 10, 2, 0, 0))).toEqual({
            day: '2026-11-01',
            minute: 18 * 60,
            weekday: 7,
        })
        expect(clock(Date.UTC(2026, 11, 31, 21, 15))).toEqual({
            day: '2026-12-31',
            minute: 15 * 60 + 15,
            weekday: 4,
        })
    })

    it('knows a change in the middle of an hour', () => {
        const clock = wallClock('Australia/Lord_Howe')

        // 4 April 2026: 02:00 at +11:00 becomes 01:30 at +10:30, which is 15:00 UTC.
        expect(clock(Date.UTC(2026, 3, 4, 14, 59)).minute).toBe(119)
        expect(clock(Date.UTC(2026, 3, 4, 15, 0)).minute).toBe(90)
        expect(clock(Date.UTC(2026, 3, 4, 15, 29)).minute).toBe(119)
    })

    it('refuses what it can not tell', () => {
        expect(() => wallClock('Mars/Olympus')).toThrow('Not a time zone')
        expect(() => wallClock('America/Chicago')(Number.NaN)).toThrow(
            'Not a time',
        )
    })
})

describe('days', () => {
    it('knows a day that exists', () => {
        expect(isDay('2026-12-31')).toBe(true)
        expect(isDay('2028-02-29')).toBe(true)
        expect(isDay('2026-02-29')).toBe(false)
        expect(isDay('2026-13-01')).toBe(false)
        expect(isDay('12/31/2026')).toBe(false)
    })

    it('counts days and names them', () => {
        expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
        expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
        expect(weekdayOf('2026-12-31')).toBe(4)
        expect(weekdayOf('2026-11-01')).toBe(7)
        expect(() => addDays('yesterday', 1)).toThrow('Not a day')
    })
})
