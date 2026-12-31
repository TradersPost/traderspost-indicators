// Which volatility index belongs to what is traded, and which hours it has.
import { INDEX_FUTURES, type Session, STOCKS } from './session.ts'

/** Something that is traded, and the index of the options on what it follows. */
export interface Market {
    /** As `MNQ` or `SPY`. */
    root: string
    /** A future has a month and a year after its root, as `MNQH2027`. */
    kind: 'future' | 'stock' | 'index'
    /** The name of the index at Cboe, as `VXN`. */
    index: string
    session: Session
}

const future = (root: string, index: string): Market => ({
    root,
    kind: 'future',
    index,
    session: INDEX_FUTURES,
})

/** The VIX is of the options on the S&P 500 and the VXN of those on the Nasdaq-100. */
export const MARKETS: readonly Market[] = [
    future('ES', 'VIX'),
    future('MES', 'VIX'),
    { root: 'SPY', kind: 'stock', index: 'VIX', session: STOCKS },
    { root: 'SPX', kind: 'index', index: 'VIX', session: STOCKS },
    future('NQ', 'VXN'),
    future('MNQ', 'VXN'),
    { root: 'QQQ', kind: 'stock', index: 'VXN', session: STOCKS },
    { root: 'NDX', kind: 'index', index: 'VXN', session: STOCKS },
]

/** The month of a future and its year, as `H7`, `H27` or `H2027`, or the number of a continuous one, as `1!`. */
const CONTRACT = /^(?:[FGHJKMNQUVXZ](?:\d{1,2}|\d{4})|\d!)$/

/**
 * The market of a symbol, or null for one that is not known. It reads `MNQ`, `MNQH7`, `MNQH2027`, `/MNQ`, `NQ1!`, `CME_MINI:MNQH2027`, `SPY`,
 * `$SPX` and `^NDX`. Give markets of your own for another index, as RVX for the Russell 2000.
 */
export function marketOf(
    symbol: string,
    markets: readonly Market[] = MARKETS,
): Market | null {
    const name = symbol
        .trim()
        .toUpperCase()
        .replace(/^.*:/, '')
        .replace(/^[/$^]/, '')

    return (
        markets.find(({ root }) => root === name) ??
        markets.find(
            ({ root, kind }) =>
                kind === 'future' &&
                name.startsWith(root) &&
                CONTRACT.test(name.slice(root.length)),
        ) ??
        null
    )
}
