import { describe, expect, it } from 'vitest'
import {
    INDEX_FUTURES,
    MARKETS,
    type Market,
    marketOf,
    STOCKS,
} from '../src/index.ts'

describe('marketOf', () => {
    it('gives the VXN to what follows the Nasdaq-100', () => {
        for (const symbol of [
            'NQ',
            'MNQ',
            'MNQH7',
            'MNQH27',
            'MNQH2027',
            'NQZ2026',
            '/MNQ',
            'NQ1!',
            'CME_MINI:MNQH2027',
            'mnqh2027',
        ]) {
            expect(marketOf(symbol)?.index, symbol).toBe('VXN')
            expect(marketOf(symbol)?.session, symbol).toBe(INDEX_FUTURES)
        }
        for (const symbol of ['QQQ', 'NDX', '$NDX', '^NDX', 'NASDAQ:QQQ']) {
            expect(marketOf(symbol)?.index, symbol).toBe('VXN')
            expect(marketOf(symbol)?.session, symbol).toBe(STOCKS)
        }
    })

    it('gives the VIX to what follows the S&P 500', () => {
        for (const symbol of ['ES', 'MES', 'ESH7', 'MESZ2026', 'ES1!', '/ES']) {
            expect(marketOf(symbol)?.index, symbol).toBe('VIX')
            expect(marketOf(symbol)?.kind, symbol).toBe('future')
        }
        expect(marketOf('MESH7')?.root).toBe('MES')
        for (const symbol of ['SPY', 'SPX', '$SPX']) {
            expect(marketOf(symbol)?.index, symbol).toBe('VIX')
            expect(marketOf(symbol)?.session, symbol).toBe(STOCKS)
        }
    })

    it('knows nothing of other symbols', () => {
        for (const symbol of [
            'AAPL',
            'MGCG7',
            'ESPN',
            'NQX',
            'SPYH7',
            'MNQH',
            'MNQH123',
            '',
        ]) {
            expect(marketOf(symbol), symbol).toBeNull()
        }
    })

    it('takes markets of an app', () => {
        const markets: Market[] = [
            ...MARKETS,
            {
                root: 'RTY',
                kind: 'future',
                index: 'RVX',
                session: INDEX_FUTURES,
            },
        ]

        expect(marketOf('RTYH7')).toBeNull()
        expect(marketOf('RTYH7', markets)?.index).toBe('RVX')
        expect(marketOf('MNQH7', markets)?.index).toBe('VXN')
    })
})
