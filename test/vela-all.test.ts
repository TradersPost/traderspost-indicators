// All the indicators in one call, with Vela's own list of indicators, a pretend chart and a pretend server.
import {
    getNativeIndicator,
    type NativeIndicatorContext,
    type NativeIndicatorOutput,
} from '@luxalgo/vela/plugin'
import { afterEach, describe, expect, it } from 'vitest'
import { TERM_INDEXES } from '../src/index.ts'
import {
    EXPECTED_MOVE,
    IN_PLAY_INDICATOR,
    Indicators,
    TERM_STRUCTURE,
} from '../src/vela.ts'
import { barsOf, recorded, reference } from './helpers.ts'

const HOUR = 3_600_000
const bars = barsOf(reference.MNQH7.days.slice(-5)).map(({ time, close }) => ({
    time,
    open: close,
    high: close,
    low: close,
    close,
}))

/** A server that answers with the recorded closes, or with a fault, and keeps what it was asked. */
function server() {
    const asked: string[] = []
    const state = { isDown: false }
    const fetch = (async (address: string | URL | Request) => {
        asked.push(String(address))
        if (state.isDown) {
            return new Response('no', { status: 502 })
        }
        const index = String(address).split('/').at(-1)?.split('?')[0]
        const history = recorded(index === 'VXN' ? 'VXN' : 'VIX')

        // The recorded file of the VIX stands in for the others: only what is asked for is looked at here.
        return Response.json({ ...history.toJSON(), index })
    }) as typeof globalThis.fetch

    return { asked, state, fetch }
}

/** Puts an indicator on a pretend chart, as Vela does, and gives what it drew last. */
function show(type: string, symbol = 'MNQH2027') {
    const descriptor = getNativeIndicator(type)
    if (descriptor === undefined) {
        throw new Error('Vela does not know the indicator')
    }
    const emitted: NativeIndicatorOutput[] = []
    const its = [...bars]
    const running = descriptor.create()
    running.start(
        {
            id: `${symbol} ${type}`,
            symbol,
            timeframe: '1',
            live: true,
            bars: () => its,
            emit: (out: NativeIndicatorOutput) => {
                emitted.push(out)
            },
            setStatus: () => {},
        } as unknown as NativeIndicatorContext,
        descriptor.defaultInputs(),
    )

    return {
        emitted,
        /** A minute goes by: the chart has one more bar, and draws again. */
        next: () => {
            const last = its.at(-1)
            if (last !== undefined) {
                its.push({ ...last, time: last.time + 60_000 })
            }
            running.onBars?.()
        },
    }
}

/** Lets the answers of the pretend server arrive. */
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

let made: Indicators | null = null
afterEach(() => {
    made?.unregister()
    made = null
})

describe('Indicators', () => {
    it('tells Vela of all of them and asks the server for nothing', () => {
        const { asked, fetch } = server()
        made = new Indicators({ fetch })

        expect(made.types).toEqual([
            EXPECTED_MOVE,
            `${EXPECTED_MOVE}.vix`,
            `${EXPECTED_MOVE}.vxn`,
            TERM_STRUCTURE,
            IN_PLAY_INDICATOR,
        ])
        for (const type of made.types) {
            expect(getNativeIndicator(type)).toBeDefined()
        }
        show(IN_PLAY_INDICATOR)
        expect(asked).toEqual([])
    })

    it('asks for the index of a chart when it shows the band, once, and draws it', async () => {
        const { asked, fetch } = server()
        const now = Date.parse('2026-12-31T15:00:00Z')
        made = new Indicators({ fetch, now: () => now })
        const chart = show(EXPECTED_MOVE)
        show(EXPECTED_MOVE)

        expect(asked).toEqual(['/volatility/VXN?from=2024-01-01'])
        expect(made.expectedMove.shown[0]?.missing).toBe('no history')
        await settle()
        expect(made.expectedMove.shown[0]?.missing).toBeNull()
        expect(made.expectedMove.shown[0]?.latest?.band?.upper).toBe(
            reference.MNQH7.days.at(-1)?.upper,
        )
        expect(chart.emitted.at(-1)?.labels?.length).toBeGreaterThan(0)
        // What it drew with the closes did not make it ask again.
        expect(asked).toHaveLength(1)
    })

    it('asks for the five of the term structure when a chart shows it', async () => {
        const { asked, fetch } = server()
        made = new Indicators({ fetch, closes: '/api/closes/', years: 1 })
        show(TERM_STRUCTURE, 'SPY')
        await settle()

        expect(asked.map(address => address.split('?')[0])).toEqual(
            TERM_INDEXES.map(index => `/api/closes/${index}`),
        )
        expect(made.termStructure.term).not.toBeNull()
    })

    it('asks again after a while: sooner when the server failed', async () => {
        const { asked, state, fetch } = server()
        let now = Date.parse('2026-12-31T15:00:00Z')
        made = new Indicators({ fetch, now: () => now })
        state.isDown = true
        const chart = show(EXPECTED_MOVE)
        await settle()
        expect(made.expectedMove.shown[0]?.missing).toBe('no history')

        const again = () => chart.next()
        now += 60_000
        again()
        expect(asked).toHaveLength(1)
        state.isDown = false
        now += 5 * 60_000
        again()
        await settle()
        expect(asked).toHaveLength(2)
        expect(made.expectedMove.shown[0]?.missing).toBeNull()

        now += HOUR - 1
        again()
        expect(asked).toHaveLength(2)
        now += 1
        again()
        expect(asked).toHaveLength(3)
    })

    it('asks for nothing when the app gives the closes itself', () => {
        const { asked, fetch } = server()
        made = new Indicators({ fetch, closes: null })
        show(EXPECTED_MOVE)
        show(TERM_STRUCTURE)

        expect(asked).toEqual([])
    })
})
