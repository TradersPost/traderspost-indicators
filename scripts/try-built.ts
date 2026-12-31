// Tries the package as an app gets it: its three entry points by name, from the built files.
// It also checks that the first one needs nothing: no file it reaches may ask for Node or for Vela.
import { readFileSync } from 'node:fs'

const dist = new URL('../dist/', import.meta.url)

/** Every file the entry reaches, with what each one imports from outside of the package. */
function outsideOf(entry: string): string[] {
    const seen = new Set<string>()
    const outside: string[] = []
    const visit = (file: string): void => {
        if (seen.has(file)) {
            return
        }
        seen.add(file)
        const source = readFileSync(new URL(file, dist), 'utf8')
        // What a built file imports is at the start of a line, or asked for with import().
        const imports =
            /^(?:import|export)\s[^;'"]*?from\s*['"]([^'"]+)['"]|^import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/gm
        for (const [, from, bare, asked] of source.matchAll(imports)) {
            const name = from ?? bare ?? asked
            if (name === undefined) {
                continue
            }
            if (name.startsWith('./')) {
                visit(name.slice(2))
            } else {
                outside.push(`${file} imports ${name}`)
            }
        }
    }
    visit(entry)

    return outside
}

function check(isRight: boolean, what: string): void {
    if (!isRight) {
        throw new Error(what)
    }
    console.log(`ok  ${what}`)
}

const core = await import('@traderspost/indicators')
const node = await import('@traderspost/indicators/node')
const vela = await import('@traderspost/indicators/vela')

const needs = {
    core: outsideOf('index.js'),
    node: outsideOf('node.js'),
    vela: outsideOf('vela.js'),
}
check(
    needs.core.length === 0,
    `@traderspost/indicators needs nothing${needs.core.map(line => `, but ${line}`).join('')}`,
)
check(
    needs.node.length > 0 &&
        needs.node.every(line => / imports node:/.test(line)),
    '@traderspost/indicators/node needs only Node',
)
check(
    needs.vela.length > 0 &&
        needs.vela.every(line => / imports @luxalgo\/vela/.test(line)),
    '@traderspost/indicators/vela needs only Vela',
)

const history = core.parseHistory(
    'VXN',
    'DATE,OPEN,HIGH,LOW,CLOSE\n12/30/2026,21.16,23.81,21.15,23.05\n',
)
const move = core.expectedMove(
    '2026-12-31',
    [{ day: '2026-12-30', close: 28000 }],
    history,
)
check(
    move?.band?.upper === 28403.375 && move.stale === null,
    'the band of 31 December 2026 is that of the reference',
)
const flat = (index: string, close: number) =>
    core.parseHistory(
        index,
        `DATE,OPEN,HIGH,LOW,CLOSE\n12/30/2026,1,1,1,${close}\n`,
    )
const term = new core.TermStructure([
    flat('VIX9D', 14.8),
    flat('VIX', 16.82),
    flat('VIX3M', 19.12),
    flat('VIX6M', 21.38),
])
check(
    term.before('2026-12-31')?.state === 'stable' &&
        term.on('2026-12-31') === null,
    'the term structure of 31 December 2026 is that of the day before',
)
check(
    core.inPlay([], { barMinutes: 5 }).latest === null &&
        core.inPlayHoursOf('MNQH2027') === core.FUTURES_DAY &&
        core.inPlayHoursOf('SPY') === core.STOCKS_DAY,
    'in play has its hours',
)
check(
    typeof node.HistoryFiles === 'function' &&
        typeof node.historyHandler === 'function' &&
        typeof node.readTermStructure === 'function' &&
        node.cboeUrl('VXN').endsWith('/VXN_History.csv'),
    'the node entry has the files, the handler and the term structure',
)
check(
    node.closesPlugin().name === 'traderspost-indicators-closes',
    'the node entry has the plugin of Vite',
)
check(
    typeof vela.ExpectedMoveIndicator === 'function' &&
        vela.EXPECTED_MOVE === 'traderspost.expected-move' &&
        typeof vela.TermStructureIndicator === 'function' &&
        vela.TERM_STRUCTURE === 'traderspost.vix-term-structure' &&
        typeof vela.InPlayIndicator === 'function' &&
        vela.IN_PLAY_INDICATOR === 'traderspost.in-play' &&
        typeof vela.Indicators === 'function',
    'the vela entry has the three indicators, and all of them in one',
)
