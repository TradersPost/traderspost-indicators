// The closes a band needs, for a server. A page can not get them by itself: Cboe sends its files without the header a browser asks for.
// Nothing here runs by itself. A file is read when it is asked for, and downloaded again only when the one that is kept is old.
import {
    mkdir,
    readFile,
    rename,
    stat,
    utimes,
    writeFile,
} from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { isDay } from './clock.ts'
import { parseHistory } from './csv.ts'
import { type HistoryJSON, type IndexHistory, indexName } from './history.ts'
import { TERM_CORE, TERM_INDEXES, TermStructure } from './term.ts'

/** Where Cboe has the daily history of each of its indices, free and without a key. */
export const CBOE_FILES =
    'https://cdn.cboe.com/api/global/us_indices/daily_prices'

/** The address of the file of an index, as that of `VXN`. */
export const cboeUrl = (index: string): string =>
    `${CBOE_FILES}/${indexName(index)}_History.csv`

const HOUR = 3_600_000

/** A history and the file it came from. */
export interface KeptHistory {
    history: IndexHistory
    /** When its file was downloaded, in milliseconds. */
    downloaded: number
    /** Why a newer file could not be had when one was due, or null. The history is then that of the older file. */
    failure: string | null
}

export interface HistoryFilesOptions {
    /** The folder the files are kept in, one for each index, as `VXN_History.csv`. It is made when it is not there. */
    folder: string
    /** How long a file is good for, in milliseconds. An hour when left out: Cboe adds one line a day, after the close. */
    freshFor?: number
    /** How long a download may take, in milliseconds. Half a minute when left out. */
    timeout?: number
    /** Where the file of an index is. At Cboe when left out. */
    urlOf?: (index: string) => string
    /** What downloads, for a test or a proxy. That of the runtime when left out. */
    fetch?: typeof fetch
    /** The time now in milliseconds, for a test. */
    now?: () => number
}

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/** The history files of Cboe in a folder of this computer. */
export class HistoryFiles {
    readonly folder: string
    readonly freshFor: number
    #timeout: number
    #urlOf: (index: string) => string
    #fetch: typeof fetch
    #now: () => number
    /** What was read of a file, until the file changes. */
    #read = new Map<string, KeptHistory>()
    #downloads = new Map<string, Promise<KeptHistory>>()

    constructor({
        folder,
        freshFor = HOUR,
        timeout = 30_000,
        urlOf = cboeUrl,
        fetch: download = globalThis.fetch,
        now = Date.now,
    }: HistoryFilesOptions) {
        this.folder = folder
        this.freshFor = freshFor
        this.#timeout = timeout
        this.#urlOf = urlOf
        this.#fetch = download
        this.#now = now
    }

    /** Where the file of an index is kept. */
    fileOf(index: string): string {
        return join(this.folder, `${indexName(index)}_History.csv`)
    }

    /** The history that is kept, however old, or null when there is none. Nothing is downloaded. */
    async kept(index: string): Promise<KeptHistory | null> {
        const name = indexName(index)
        const file = this.fileOf(name)
        let downloaded: number
        try {
            downloaded = (await stat(file)).mtimeMs
        } catch {
            return null
        }
        const before = this.#read.get(name)
        if (before?.downloaded === downloaded) {
            return before
        }
        const kept: KeptHistory = {
            history: parseHistory(name, await readFile(file, 'utf8')),
            downloaded,
            failure: null,
        }
        this.#read.set(name, kept)

        return kept
    }

    /**
     * The history of an index: the one that is kept while it is fresh, and a new download when it is not or there is none. When the download
     * fails the older one comes with the reason in `failure`, and without an older one it throws.
     */
    async read(index: string, freshFor = this.freshFor): Promise<KeptHistory> {
        const kept = await this.kept(index)
        if (kept !== null && this.#now() - kept.downloaded < freshFor) {
            return kept
        }
        try {
            return await this.refresh(index)
        } catch (error) {
            if (kept === null) {
                throw error
            }

            return { ...kept, failure: messageOf(error) }
        }
    }

    /** Downloads the file of an index now and keeps it. It throws when that fails, and the file that was kept stays as it is. */
    refresh(index: string): Promise<KeptHistory> {
        const name = indexName(index)
        let download = this.#downloads.get(name)
        if (download === undefined) {
            download = this.#download(name).finally(() =>
                this.#downloads.delete(name),
            )
            this.#downloads.set(name, download)
        }

        return download
    }

    async #download(name: string): Promise<KeptHistory> {
        const url = this.#urlOf(name)
        let text: string
        try {
            const response = await this.#fetch(url, {
                redirect: 'follow',
                signal: AbortSignal.timeout(this.#timeout),
            })
            if (!response.ok) {
                throw new Error(`the answer was ${response.status}`)
            }
            text = await response.text()
        } catch (error) {
            throw new Error(
                `The file of ${name} could not be downloaded from ${url}: ${messageOf(error)}`,
            )
        }
        const history = parseHistory(name, text)
        const before = await this.kept(name)
        const newest = history.last?.day ?? ''
        const keptNewest = before?.history.last?.day ?? ''
        if (newest < keptNewest) {
            throw new Error(
                `The file of ${name} that came ends on ${newest}, before the one that is kept, which ends on ${keptNewest}`,
            )
        }
        const file = this.fileOf(name)
        const downloaded = this.#now()
        await mkdir(this.folder, { recursive: true })
        await writeFile(`${file}.new`, text)
        await utimes(`${file}.new`, new Date(downloaded), new Date(downloaded))
        await rename(`${file}.new`, file)
        const kept: KeptHistory = {
            history,
            // As the file says it, which may be rounded.
            downloaded: (await stat(file)).mtimeMs,
            failure: null,
        }
        this.#read.set(name, kept)

        return kept
    }
}

/** The indices the handler gives when nothing else is said: those of the expected move and of the term structure of the VIX. */
export const SERVED_INDEXES: readonly string[] = [
    ...new Set(['VIX', 'VXN', ...TERM_INDEXES]),
]

/** The term structure of the VIX with when its files were downloaded, and what could not be had. */
export interface KeptTermStructure {
    term: TermStructure
    /** When the oldest of its files was downloaded, in milliseconds. */
    downloaded: number
    /** Why a newer file of an index could not be had, or why the VIX1Y is not there at all. Empty when all is as it should be. */
    failures: { index: string; failure: string }[]
}

/**
 * The term structure of the VIX from the files of Cboe, for a program: `(await readTermStructure(files)).term.last`. It throws when one of
 * the four indices of the state can not be had. Without the VIX1Y, which is only drawn, it goes on and says so.
 */
export async function readTermStructure(
    files: HistoryFiles,
): Promise<KeptTermStructure> {
    const core: readonly string[] = TERM_CORE
    // Every file is waited for, also when one fails, so that nothing is still being written when this throws.
    const read = await Promise.all(
        TERM_INDEXES.map(async index => {
            try {
                return {
                    index,
                    kept: await files.read(index),
                    failure: null,
                    error: null,
                }
            } catch (error) {
                return {
                    index,
                    kept: null,
                    failure: messageOf(error),
                    error: { thrown: error },
                }
            }
        }),
    )
    for (const { index, error } of read) {
        if (error !== null && core.includes(index)) {
            throw error.thrown
        }
    }
    const kept = read.flatMap(one => (one.kept === null ? [] : [one.kept]))

    return {
        term: new TermStructure(kept.map(({ history }) => history)),
        downloaded: Math.min(...kept.map(({ downloaded }) => downloaded)),
        failures: read.flatMap(({ index, kept: its, failure }) => {
            const why = failure ?? its?.failure ?? null

            return why === null ? [] : [{ index, failure: why }]
        }),
    }
}

/** What the handler answers: the closes, when their file was downloaded, and why a newer one could not be had. */
export interface HistoryAnswer extends HistoryJSON {
    downloaded: number
    failure: string | null
}

export interface HandlerOptions {
    /** What its addresses start with. `/volatility` when left out, so that the VXN is at `/volatility/VXN`. */
    base?: string
    /** The indices it gives. `SERVED_INDEXES` when left out: the VIX, the VXN and those of the term structure. Any other name is not found. */
    indexes?: readonly string[]
    /** How long after a download a POST does not download again, in milliseconds. A minute when left out. */
    refreshGap?: number
}

const answer = (
    status: number,
    body: HistoryAnswer | { error: string },
    headers: Record<string, string> = {},
): Response =>
    new Response(JSON.stringify(body), {
        status,
        headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
            ...headers,
        },
    })

/**
 * Answers a page that asks for the closes of an index, for the server of an app to mount. `GET /volatility/VXN` gives what `read` has, as
 * `IndexHistory.fromJSON` takes it, and with `?from=2026-01-01` only from that day on. `POST /volatility/VXN` asks for a newer file first,
 * at most once in the gap. Any other address is not found.
 */
export function historyHandler(
    files: HistoryFiles,
    {
        base = '/volatility',
        indexes = SERVED_INDEXES,
        refreshGap = 60_000,
    }: HandlerOptions = {},
): (request: Request) => Promise<Response> {
    const start = `${base.replace(/\/+$/, '')}/`
    const known = new Set(indexes.map(indexName))

    return async request => {
        const { pathname, searchParams } = new URL(request.url)
        const name = pathname.startsWith(start)
            ? pathname.slice(start.length).toUpperCase()
            : ''
        if (!known.has(name)) {
            return answer(404, { error: `Nothing is at ${pathname}` })
        }
        if (request.method !== 'GET' && request.method !== 'POST') {
            return answer(
                405,
                { error: `${request.method} is not for a history` },
                { allow: 'GET, POST' },
            )
        }
        const from = searchParams.get('from')
        if (from !== null && !isDay(from)) {
            return answer(400, {
                error: `from is a day as 2026-01-01: ${from}`,
            })
        }
        try {
            const { history, downloaded, failure } = await files.read(
                name,
                request.method === 'POST' ? refreshGap : files.freshFor,
            )

            return answer(200, {
                ...(from === null ? history : history.since(from)).toJSON(),
                downloaded,
                failure,
            })
        } catch (error) {
            return answer(502, { error: messageOf(error) })
        }
    }
}

/**
 * The handler for a server of Node, as the dev server of Vite or Express: `server.middlewares.use(nodeListener(handler))`. What the handler
 * does not find goes on to `next` when there is one.
 */
export function nodeListener(
    handler: (request: Request) => Promise<Response>,
): (
    incoming: IncomingMessage,
    outgoing: ServerResponse,
    next?: (error?: unknown) => void,
) => void {
    return (incoming, outgoing, next) => {
        const path =
            'originalUrl' in incoming &&
            typeof incoming.originalUrl === 'string'
                ? incoming.originalUrl
                : (incoming.url ?? '/')
        const failed = (error?: unknown): void => {
            if (next === undefined) {
                outgoing.writeHead(500).end()
            } else {
                next(error)
            }
        }
        let request: Request
        try {
            request = new Request(
                new URL(path, `http://${incoming.headers.host ?? 'localhost'}`),
                { method: incoming.method ?? 'GET' },
            )
        } catch {
            // An address or a method that a request can not have is not for the handler.
            failed()

            return
        }
        handler(request)
            .then(async response => {
                if (response.status === 404 && next !== undefined) {
                    next()

                    return
                }
                outgoing.writeHead(
                    response.status,
                    Object.fromEntries(response.headers),
                )
                outgoing.end(await response.text())
            })
            .catch(failed)
    }
}

/** Where `closesPlugin` keeps the files when nothing else is said: with the other caches of the tools of an app, which git leaves alone. */
export const PLUGIN_FOLDER = 'node_modules/.cache/traderspost-indicators'

/** What `closesPlugin` takes: where the files are kept and how, and what the handler takes. */
export interface ClosesPluginOptions
    extends Partial<HistoryFilesOptions>,
        HandlerOptions {}

/** What is used of a server of Vite: its list of handlers. */
interface ViteServer {
    middlewares: { use: (listener: ReturnType<typeof nodeListener>) => unknown }
}

/**
 * The handler as a plugin of Vite, for an app that Vite serves: `plugins: [closesPlugin()]` in `vite.config.ts`. The dev server and the
 * preview server then answer `/volatility/VIX` and the like. An app that is put on a server of its own mounts `historyHandler` there.
 */
export function closesPlugin(options: ClosesPluginOptions = {}): {
    name: string
    configureServer: (server: ViteServer) => void
    configurePreviewServer: (server: ViteServer) => void
} {
    const {
        base,
        indexes,
        refreshGap,
        folder = PLUGIN_FOLDER,
        ...kept
    } = options
    const listener = nodeListener(
        historyHandler(new HistoryFiles({ folder, ...kept }), {
            ...(base === undefined ? {} : { base }),
            ...(indexes === undefined ? {} : { indexes }),
            ...(refreshGap === undefined ? {} : { refreshGap }),
        }),
    )
    const mount = (server: ViteServer): void => {
        server.middlewares.use(listener)
    }

    return {
        name: 'traderspost-indicators-closes',
        configureServer: mount,
        configurePreviewServer: mount,
    }
}
