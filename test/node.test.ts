import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { IndexHistory } from '../src/index.ts'
import {
    cboeUrl,
    closesPlugin,
    type HistoryAnswer,
    HistoryFiles,
    historyHandler,
    nodeListener,
    PLUGIN_FOLDER,
    readTermStructure,
    SERVED_INDEXES,
} from '../src/node.ts'
import { fixture } from './helpers.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** Cboe as a test has it: the recorded files, and a count of how often each was asked for. Nothing here reaches the network. */
class FakeCboe {
    asked: string[] = []
    /** What it sends for an address, or the status it answers with. */
    files = new Map<string, string | number>([
        [cboeUrl('VXN'), fixture('VXN_History.csv')],
        [cboeUrl('VIX'), fixture('VIX_History.csv')],
    ])
    isDown = false

    fetch: typeof fetch = async input => {
        const url = String(input)
        this.asked.push(url)
        if (this.isDown) {
            throw new TypeError('fetch failed')
        }
        const file = this.files.get(url) ?? 404

        return typeof file === 'number'
            ? new Response('no', { status: file })
            : new Response(file, { headers: { 'content-type': 'text/csv' } })
    }
}

/** The recorded file of the VXN without its last lines, as it was some days earlier. */
const earlier = (lines: number): string =>
    `${fixture('VXN_History.csv').trim().split('\n').slice(0, -lines).join('\n')}\n`

let folder: string
let cboe: FakeCboe
let now: number
let files: HistoryFiles

beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'volatility-'))
    cboe = new FakeCboe()
    now = Date.UTC(2026, 11, 31, 15, 0)
    files = new HistoryFiles({
        folder: join(folder, 'kept'),
        fetch: cboe.fetch,
        now: () => now,
    })
})

afterEach(async () => {
    await rm(folder, { recursive: true, force: true })
})

describe('HistoryFiles', () => {
    it('knows where Cboe has the file of an index', () => {
        expect(cboeUrl('vxn')).toBe(
            'https://cdn.cboe.com/api/global/us_indices/daily_prices/VXN_History.csv',
        )
        expect(() => cboeUrl('../VXN')).toThrow('Not the name of an index')
    })

    it('downloads a file once and keeps it', async () => {
        expect(await files.kept('VXN')).toBeNull()
        const first = await files.read('VXN')
        now += 59 * MINUTE
        const second = await files.read('vxn')

        expect(first.history.last).toEqual({ day: '2026-12-30', close: 23.05 })
        expect(first.downloaded).toBe(Date.UTC(2026, 11, 31, 15, 0))
        expect(first.failure).toBeNull()
        expect(second.history.closes).toEqual(first.history.closes)
        expect(cboe.asked).toEqual([cboeUrl('VXN')])
        expect(await readFile(files.fileOf('VXN'), 'utf8')).toBe(
            fixture('VXN_History.csv'),
        )
    })

    it('reads the kept file in another run without a download', async () => {
        await files.read('VXN')
        now += 30 * MINUTE
        const later = new HistoryFiles({
            folder: files.folder,
            fetch: cboe.fetch,
            now: () => now,
        })

        expect((await later.read('VXN')).history.closes).toHaveLength(85)
        expect(cboe.asked).toHaveLength(1)
    })

    it('downloads again when the file is older than it is good for', async () => {
        cboe.files.set(cboeUrl('VXN'), earlier(1))
        expect((await files.read('VXN')).history.last?.day).toBe('2026-12-29')
        cboe.files.set(cboeUrl('VXN'), fixture('VXN_History.csv'))
        now += HOUR
        const newer = await files.read('VXN')

        expect(newer.history.last?.day).toBe('2026-12-30')
        expect(newer.downloaded).toBe(now)
        expect(cboe.asked).toHaveLength(2)
    })

    it('keeps the older file and says why when a download fails', async () => {
        cboe.files.set(cboeUrl('VXN'), earlier(1))
        await files.read('VXN')
        now += 2 * HOUR
        cboe.isDown = true
        const kept = await files.read('VXN')

        expect(kept.history.last?.day).toBe('2026-12-29')
        expect(kept.downloaded).toBe(now - 2 * HOUR)
        expect(kept.failure).toBe(
            `The file of VXN could not be downloaded from ${cboeUrl('VXN')}: fetch failed`,
        )
        await expect(files.refresh('VXN')).rejects.toThrow('fetch failed')
    })

    it('throws when a download fails and nothing is kept', async () => {
        cboe.files.set(cboeUrl('VXN'), 403)

        await expect(files.read('VXN')).rejects.toThrow(
            `The file of VXN could not be downloaded from ${cboeUrl('VXN')}: the answer was 403`,
        )
        expect(await files.kept('VXN')).toBeNull()
    })

    it('does not put something that is not the file in its place', async () => {
        await files.read('VXN')
        now += 2 * HOUR
        cboe.files.set(cboeUrl('VXN'), '<html>Just a moment...</html>')
        const page = await files.read('VXN')
        cboe.files.set(cboeUrl('VXN'), earlier(3))
        const older = await files.read('VXN')

        expect(page.failure).toContain('does not start with DATE and CLOSE')
        expect(older.failure).toBe(
            'The file of VXN that came ends on 2026-12-24, before the one that is kept, which ends on 2026-12-30',
        )
        expect(older.history.last?.day).toBe('2026-12-30')
        expect(await readFile(files.fileOf('VXN'), 'utf8')).toBe(
            fixture('VXN_History.csv'),
        )
    })

    it('downloads once for several that ask at the same time', async () => {
        const all = await Promise.all([
            files.read('VXN'),
            files.read('VXN'),
            files.refresh('VXN'),
            files.read('VIX'),
        ])

        expect(all.map(({ history }) => history.index)).toEqual([
            'VXN',
            'VXN',
            'VXN',
            'VIX',
        ])
        expect(cboe.asked.sort()).toEqual([cboeUrl('VIX'), cboeUrl('VXN')])
    })

    it('reads a file that was put there by hand', async () => {
        await files.read('VIX')
        await writeFile(files.fileOf('VVIX'), 'DATE,VVIX\n12/30/2026,101.5\n')

        expect((await files.kept('VVIX'))?.history.last).toEqual({
            day: '2026-12-30',
            close: 101.5,
        })
    })
})

describe('historyHandler', () => {
    const ask = async (
        path: string,
        method = 'GET',
        options = {},
    ): Promise<{ status: number; body: unknown; headers: Headers }> => {
        const response = await historyHandler(
            files,
            options,
        )(new Request(`http://localhost${path}`, { method }))

        return {
            status: response.status,
            body: await response.json(),
            headers: response.headers,
        }
    }

    it('gives a page the closes of an index', async () => {
        const { status, body, headers } = await ask('/volatility/VXN')
        const history = IndexHistory.fromJSON(body)

        expect(status).toBe(200)
        expect(headers.get('content-type')).toBe(
            'application/json; charset=utf-8',
        )
        expect(history.index).toBe('VXN')
        expect(history.closes).toHaveLength(85)
        expect(history.last).toEqual({ day: '2026-12-30', close: 23.05 })
        expect(body).toMatchObject({ downloaded: now, failure: null })
        expect((await ask('/volatility/vix')).body).toMatchObject({
            index: 'VIX',
        })
    })

    it('gives only the days from one on', async () => {
        const { body } = await ask('/volatility/VXN?from=2026-12-24')

        expect((body as HistoryAnswer).closes).toEqual([
            ['2026-12-24', 20.14],
            ['2026-12-28', 21.02],
            ['2026-12-29', 21.71],
            ['2026-12-30', 23.05],
        ])
        expect(await ask('/volatility/VXN?from=yesterday')).toMatchObject({
            status: 400,
            body: { error: 'from is a day as 2026-01-01: yesterday' },
        })
    })

    it('does not download for every page that asks', async () => {
        await ask('/volatility/VXN')
        now += 10 * MINUTE
        await ask('/volatility/VXN')
        await ask('/volatility/VXN?from=2026-12-01')

        expect(cboe.asked).toHaveLength(1)
    })

    it('asks for a newer file on a POST, and not twice in a minute', async () => {
        cboe.files.set(cboeUrl('VXN'), earlier(1))
        await ask('/volatility/VXN')
        cboe.files.set(cboeUrl('VXN'), fixture('VXN_History.csv'))
        now += 30_000
        const soon = await ask('/volatility/VXN', 'POST')
        now += 30_000
        const later = await ask('/volatility/VXN', 'POST')
        const after = await ask('/volatility/VXN', 'POST')

        expect(IndexHistory.fromJSON(soon.body).last?.day).toBe('2026-12-29')
        expect(IndexHistory.fromJSON(later.body).last?.day).toBe('2026-12-30')
        expect(IndexHistory.fromJSON(after.body).last?.day).toBe('2026-12-30')
        expect(cboe.asked).toHaveLength(2)
    })

    it('finds only the indices it was given, under its own start', async () => {
        expect(await ask('/volatility/VVIX')).toMatchObject({
            status: 404,
            body: { error: 'Nothing is at /volatility/VVIX' },
        })
        expect((await ask('/volatility/')).status).toBe(404)
        expect((await ask('/volatility/VXN/x')).status).toBe(404)
        expect((await ask('/volatility/..%2FVXN')).status).toBe(404)
        expect((await ask('/other/VXN')).status).toBe(404)
        expect((await ask('/VXN')).status).toBe(404)
        expect(cboe.asked).toEqual([])

        const own = { base: '/api/closes/', indexes: ['vvix'] }
        cboe.files.set(cboeUrl('VVIX'), 'DATE,VVIX\n12/30/2026,101.5\n')
        expect((await ask('/api/closes/VVIX', 'GET', own)).status).toBe(200)
        expect((await ask('/api/closes/VXN', 'GET', own)).status).toBe(404)
        expect((await ask('/volatility/VVIX', 'GET', own)).status).toBe(404)
    })

    it('takes only a GET and a POST', async () => {
        const { status, headers } = await ask('/volatility/VXN', 'DELETE')

        expect(status).toBe(405)
        expect(headers.get('allow')).toBe('GET, POST')
        expect(cboe.asked).toEqual([])
    })

    it('says why when there is nothing to give', async () => {
        cboe.isDown = true

        expect(await ask('/volatility/VXN')).toMatchObject({
            status: 502,
            body: {
                error: `The file of VXN could not be downloaded from ${cboeUrl('VXN')}: fetch failed`,
            },
        })
    })

    it('gives the older closes with the reason when a download fails', async () => {
        await ask('/volatility/VXN')
        now += 2 * HOUR
        cboe.isDown = true
        const { status, body } = await ask('/volatility/VXN')

        expect(status).toBe(200)
        expect((body as HistoryAnswer).failure).toContain('fetch failed')
        expect((body as HistoryAnswer).downloaded).toBe(now - 2 * HOUR)
        expect(IndexHistory.fromJSON(body).closes).toHaveLength(85)
    })
})

describe('readTermStructure', () => {
    const TERM = ['VIX9D', 'VIX3M', 'VIX6M', 'VIX1Y']

    it('reads the five files and makes the curves of them', async () => {
        for (const index of TERM) {
            cboe.files.set(cboeUrl(index), fixture(`${index}_History.csv`))
        }
        const { term, downloaded, failures } = await readTermStructure(files)

        expect(term.last).toMatchObject({
            day: '2026-12-30',
            state: 'stable',
            closes: {
                VIX9D: 14.8,
                VIX: 16.82,
                VIX3M: 19.12,
                VIX6M: 21.38,
                VIX1Y: 22.56,
            },
        })
        expect(downloaded).toBe(now)
        expect(failures).toEqual([])
        expect(cboe.asked).toHaveLength(5)
        // A second one within the hour downloads nothing.
        await readTermStructure(files)
        expect(cboe.asked).toHaveLength(5)
    })

    it('goes on without the VIX1Y and says so, but not without one of the four', async () => {
        for (const index of TERM.slice(0, 3)) {
            cboe.files.set(cboeUrl(index), fixture(`${index}_History.csv`))
        }
        const { term, failures } = await readTermStructure(files)

        expect(term.last?.closes.VIX1Y).toBeNull()
        expect(failures.map(({ index }) => index)).toEqual(['VIX1Y'])

        cboe.files.delete(cboeUrl('VIX3M'))
        const other = new HistoryFiles({
            folder: join(folder, 'other'),
            fetch: cboe.fetch,
            now: () => now,
        })
        await expect(readTermStructure(other)).rejects.toThrow(/VIX3M/)
    })

    it('has its indices among those the handler gives', () => {
        expect(SERVED_INDEXES).toEqual([
            'VIX',
            'VXN',
            'VIX9D',
            'VIX3M',
            'VIX6M',
            'VIX1Y',
        ])
    })
})

describe('nodeListener', () => {
    it('answers on a server of Node, and passes on what it does not find', async () => {
        const listener = nodeListener(historyHandler(files))
        const server = createServer((incoming, outgoing) =>
            listener(incoming, outgoing, () => {
                outgoing.writeHead(404, { 'content-type': 'text/plain' })
                outgoing.end('the next one')
            }),
        )
        await new Promise<void>(resolve =>
            server.listen(0, '127.0.0.1', resolve),
        )
        const { port } = server.address() as AddressInfo
        try {
            const found = await fetch(
                `http://127.0.0.1:${port}/volatility/VXN?from=2026-12-30`,
            )
            const other = await fetch(`http://127.0.0.1:${port}/index.html`)
            const refreshed = await fetch(
                `http://127.0.0.1:${port}/volatility/VXN`,
                { method: 'POST' },
            )

            expect(found.status).toBe(200)
            expect(found.headers.get('content-type')).toBe(
                'application/json; charset=utf-8',
            )
            expect(await found.json()).toEqual({
                index: 'VXN',
                closes: [['2026-12-30', 23.05]],
                downloaded: now,
                failure: null,
            })
            expect(other.status).toBe(404)
            expect(await other.text()).toBe('the next one')
            expect(refreshed.status).toBe(200)
            expect(cboe.asked).toEqual([cboeUrl('VXN')])
        } finally {
            await new Promise(resolve => server.close(resolve))
        }
    })
})

describe('closesPlugin', () => {
    it('answers on the dev server and the preview server of Vite, from a folder git leaves alone', async () => {
        const plugin = closesPlugin({
            folder: join(folder, 'plugin'),
            base: '/closes',
            fetch: cboe.fetch,
            now: () => now,
        })
        type Listener = Parameters<
            Parameters<typeof plugin.configureServer>[0]['middlewares']['use']
        >[0]
        const mounted: Listener[] = []
        const vite = {
            middlewares: { use: (one: Listener) => mounted.push(one) },
        }
        plugin.configureServer(vite)
        plugin.configurePreviewServer(vite)
        const [listener] = mounted
        if (listener === undefined) {
            throw new Error('Nothing was mounted')
        }
        const server = createServer((incoming, outgoing) =>
            listener(incoming, outgoing, () => outgoing.writeHead(404).end()),
        )
        await new Promise<void>(resolve =>
            server.listen(0, '127.0.0.1', resolve),
        )
        const { port } = server.address() as AddressInfo
        try {
            const found = await fetch(
                `http://127.0.0.1:${port}/closes/VIX?from=2026-12-30`,
            )
            const other = await fetch(`http://127.0.0.1:${port}/volatility/VIX`)

            expect(mounted).toHaveLength(2)
            expect(plugin.name).toBe('traderspost-indicators-closes')
            expect(PLUGIN_FOLDER.startsWith('node_modules/')).toBe(true)
            expect(await found.json()).toMatchObject({
                index: 'VIX',
                closes: [['2026-12-30', 16.82]],
            })
            expect(other.status).toBe(404)
            expect(
                await readFile(
                    join(folder, 'plugin', 'VIX_History.csv'),
                    'utf8',
                ),
            ).toBe(fixture('VIX_History.csv'))
        } finally {
            await new Promise(resolve => server.close(resolve))
        }
    })
})
