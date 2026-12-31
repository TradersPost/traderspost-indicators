import { describe, expect, it } from 'vitest'
import { IndexHistory, indexName, parseHistory } from '../src/index.ts'
import { fixture, recorded } from './helpers.ts'

describe('parseHistory', () => {
    it('reads the daily file of Cboe', () => {
        const history = recorded('VXN')

        expect(history.index).toBe('VXN')
        expect(history.closes).toHaveLength(85)
        expect(history.first).toEqual({ day: '2026-08-31', close: 20.18 })
        expect(history.last).toEqual({ day: '2026-12-30', close: 23.05 })
        expect(history.on('2026-11-25')).toEqual({
            day: '2026-11-25',
            close: 38.54,
        })
        expect(recorded('VIX').last).toEqual({
            day: '2026-12-30',
            close: 16.82,
        })
    })

    it('has no close for a day the options market was shut', () => {
        const history = recorded('VXN')

        // Labor Day, Thanksgiving and Christmas.
        for (const day of ['2026-09-07', '2026-11-26', '2026-12-25']) {
            expect(history.on(day)).toBeNull()
        }
        expect(history.onOrBefore('2026-11-26')?.day).toBe('2026-11-25')
        expect(history.onOrBefore('2026-12-27')?.day).toBe('2026-12-24')
    })

    it('reads a file with the value in a column of its own name', () => {
        const history = parseHistory(
            'vvix',
            'DATE,VVIX\n03/06/2006,71.730000\n03/07/2006,71.960000\n',
        )

        expect(history.index).toBe('VVIX')
        expect(history.closes).toEqual([
            { day: '2006-03-06', close: 71.73 },
            { day: '2006-03-07', close: 71.96 },
        ])
    })

    it('takes other line ends, a mark at the start, and days as 2026-12-30', () => {
        const history = parseHistory(
            'VIX',
            '\uFEFF Date , Open, High, Low, Close \r\n2026-12-29,1,2,3,15.55\r\n\r\n12/30/2026,1,2,3,16.82\r\n',
        )

        expect(history.closes).toEqual([
            { day: '2026-12-29', close: 15.55 },
            { day: '2026-12-30', close: 16.82 },
        ])
    })

    it('leaves out a day without a close, and keeps the first of two', () => {
        const history = parseHistory(
            'VIX',
            'DATE,OPEN,HIGH,LOW,CLOSE\n12/28/2026,1,2,3,\n12/29/2026,1,2,3,15.55\n12/29/2026,1,2,3,99\n',
        )

        expect(history.closes).toEqual([{ day: '2026-12-29', close: 15.55 }])
    })

    it('says what is wrong with a file that is not one', () => {
        expect(() => parseHistory('VXN', '<html>Access denied</html>')).toThrow(
            'The file of VXN does not start with DATE and CLOSE columns: <html>Access denied</html>',
        )
        expect(() => parseHistory('VXN', '')).toThrow('DATE and CLOSE')
        expect(() => parseHistory('VXN', 'DATE,OPEN,HIGH,LOW,CLOSE\n')).toThrow(
            'The file of VXN has no closes',
        )
        expect(() =>
            parseHistory(
                'VXN',
                'DATE,OPEN,HIGH,LOW,CLOSE\n12/29/2026,1,2,3,21.71\n30/12/2026,1,2,3,23.05\n',
            ),
        ).toThrow('Line 3 of the file of VXN has no date as 12/30/2026')
        expect(() =>
            parseHistory(
                'VXN',
                'DATE,OPEN,HIGH,LOW,CLOSE\n12/29/2026,1,2,3,n/a\n',
            ),
        ).toThrow('Line 2 of the file of VXN has no close above zero')
        expect(() =>
            parseHistory('../etc', fixture('VXN_History.csv')),
        ).toThrow('Not the name of an index')
    })
})

describe('IndexHistory', () => {
    const history = new IndexHistory('vxn', [
        { day: '2026-12-30', close: 23.05 },
        { day: '2026-12-28', close: 21.02 },
        { day: '2026-12-29', close: 21.71 },
        { day: '2026-12-28', close: 99 },
    ])

    it('puts the closes in order with one a day', () => {
        expect(history.index).toBe('VXN')
        expect(history.closes.map(({ day }) => day)).toEqual([
            '2026-12-28',
            '2026-12-29',
            '2026-12-30',
        ])
        expect(history.on('2026-12-28')?.close).toBe(21.02)
    })

    it('finds the close of a day, and the newest one up to a day', () => {
        expect(history.on('2026-12-29')).toEqual({
            day: '2026-12-29',
            close: 21.71,
        })
        expect(history.on('2026-12-27')).toBeNull()
        expect(history.on('2026-12-31')).toBeNull()
        expect(history.onOrBefore('2026-12-27')).toBeNull()
        expect(history.onOrBefore('2026-12-31')?.day).toBe('2026-12-30')
        expect(history.between('2026-12-28', '2026-12-30')).toEqual([
            { day: '2026-12-29', close: 21.71 },
        ])
        expect(history.between('2026-12-29', '2026-12-30')).toEqual([])
        expect(history.since('2026-12-29').closes).toHaveLength(2)
    })

    it('is empty without closes', () => {
        const empty = new IndexHistory('VIX', [])

        expect(empty.first).toBeNull()
        expect(empty.last).toBeNull()
        expect(empty.onOrBefore('2026-12-31')).toBeNull()
    })

    it('goes to a page and back', () => {
        const sent: unknown = JSON.parse(JSON.stringify(recorded('VXN')))
        const back = IndexHistory.fromJSON(sent)

        expect(back.index).toBe('VXN')
        expect(back.closes).toEqual(recorded('VXN').closes)
        expect(history.toJSON()).toEqual({
            index: 'VXN',
            closes: [
                ['2026-12-28', 21.02],
                ['2026-12-29', 21.71],
                ['2026-12-30', 23.05],
            ],
        })
    })

    it('refuses what is not a history', () => {
        expect(() => IndexHistory.fromJSON(null)).toThrow('{ index, closes }')
        expect(() => IndexHistory.fromJSON({ error: 'no' })).toThrow(
            '{ index, closes }',
        )
        expect(() =>
            IndexHistory.fromJSON({ index: 'VXN', closes: [['2026-12-30']] }),
        ).toThrow('Each close of a history is a day and a number')
        expect(() =>
            IndexHistory.fromJSON({
                index: 'VXN',
                closes: [['12/30/2026', 1]],
            }),
        ).toThrow('A close of VXN has no day as 2026-12-31: 12/30/2026')
        expect(
            () => new IndexHistory('VXN', [{ day: '2026-12-30', close: 0 }]),
        ).toThrow('is not a number above zero')
    })

    it('knows the name of an index', () => {
        expect(indexName(' vix9d ')).toBe('VIX9D')
        expect(() => indexName('VXN/../x')).toThrow('Not the name of an index')
        expect(() => indexName('')).toThrow('Not the name of an index')
    })
})
