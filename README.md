# @traderspost/indicators

Indicators for a trader's own charts and programs, each one a rule that says the same thing on a chart, in a test of a strategy and in a script:

| Indicator              | What it says                                                                                                 | What it needs                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| **Expected move**      | How far a market is expected to move in a trading day, as a band around the last price of the session before | Bars, and the daily closes of the VIX or VXN |
| **VIX term structure** | Whether the options market fears the next days more than the next months: Stable, Caution, Stressed or Risky | The daily closes of four indices of Cboe     |
| **In Play**            | Whether a market trades more and moves more than it normally has by this time of the day, for any symbol     | Bars with volume, about 30 days of them      |

**It is an addition, not an app.** It has no page, no prices and no account of its own. It is made for two places:

- **A [Vela](https://www.npmjs.com/package/@luxalgo/vela) chart that an app draws on your computer.** Each indicator is one more entry in the
  chart's list of indicators. The apps of TradersPost that have such a chart are a good place for it: [how to add it to one](#in-a-traderspost-app)
  is below.
- **A program of Node,** as a script, a server or a test of a strategy, which gets the same numbers as objects, without a chart.

So the package has three parts, by where each one runs:

| Import                         | Where it runs           | What is in it                                                           |
| ------------------------------ | ----------------------- | ----------------------------------------------------------------------- |
| `@traderspost/indicators`      | A browser and Node      | The calculations. No dependencies, no network, no clock                 |
| `@traderspost/indicators/node` | Node                    | Downloads the daily files of Cboe, keeps them, and gives them to a page |
| `@traderspost/indicators/vela` | A browser, with a chart | Each indicator as one of Vela. It has no numbers of its own             |

![The expected move as a band on a chart of SPY, with In Play and the VIX term structure in panes below it. The prices are invented](docs/chart-demo.png)

_The three of them in the [chart demo](https://github.com/TradersPost/traderspost-chart-demo) of TradersPost, on its invented prices. The closes of
the VIX are real._

```bash
npm install https://github.com/TradersPost/traderspost-indicators/releases/download/v0.1.0/traderspost-indicators-0.1.0.tgz
```

It is not on npm yet, like the TradersPost App Kit, so it is installed from the file of its GitHub release. npm 12 only takes such a link with
`allow-remote=root` in the `.npmrc` of your app. It needs Node 24 or newer, and `@luxalgo/vela` only for `@traderspost/indicators/vela`.

**What every indicator guarantees.** A number only uses what was known at its own moment. The band and the curve of a trading day are made of
closes of the day before, and the score of a bar is made of that bar and earlier ones. So a chart of a past day shows what was there on that
day, and a test or a review of old trades never sees a number that came later. Where something that is needed is missing, the package says
what is missing and does not fill it in.

## The expected move

**What the band means.** A volatility index is the move the options market expects over a year, in percent. Divided by 16, about the square root of
the 252 trading days of a year, it is the move of one day, as one standard deviation. The band of a trading day is the last price of the regular
session before it, times 1 plus and minus the index divided by 1600, with the index as it closed on that same day: the VIX for what follows the
S&P 500 (ES, MES, SPY, SPX) and the VXN for what follows the Nasdaq-100 (NQ, MNQ, QQQ, NDX). With the VXN at 23.05 and MNQ at 28,000 that
is 403 points up and down: 27,597 to 28,403. It says how far, not which way.

**What it guarantees.** A trading day only uses the regular session before it: its last price and the close of the index of that same day. Both are
known before the day starts, so the band does not change during the day. When the index has no close for that day, the package says which day
is missing. It uses an older close only with that said, and never a newer one.

### The calculation

The same bars and closes always give the same band, in a browser and on a server.

```ts
import { expectedMoves, IndexHistory, moveLine } from '@traderspost/indicators'

const response = await fetch('/volatility/VXN')
const history = IndexHistory.fromJSON(await response.json())

const moves = expectedMoves(bars, history, { barMinutes: 1 })
const today = moves.latest
if (today?.band) {
    console.log(today.band.upper, today.band.lower, today.stale)
    console.log(moveLine(moves.index, today))
    // Thu Dec 31 2026: VXN 23.05, 403 points around 28000 of Wed Dec 30 2026, 27596.63 to 28403.38
}
```

`bars` are `{ time, close }`, with the time a bar started in milliseconds. A bar of Vela is one. Without bars, give the last price of each regular
session:

```ts
import { expectedMove } from '@traderspost/indicators'

const move = expectedMove(
    '2026-12-31',
    [{ day: '2026-12-30', close: 28000 }],
    history,
)
// move.band: { percent: 1.44, move: 403.38, upper: 28403.38, lower: 27596.63 }
```

### On a Vela chart

```ts
import { Vela } from '@luxalgo/vela'
import { IndexHistory, staleText } from '@traderspost/indicators'
import { ExpectedMoveIndicator } from '@traderspost/indicators/vela'

// Before the charts are built: it tells Vela of the indicator.
const band = new ExpectedMoveIndicator()

// With the bars or the data provider of your app.
const chart = new Vela('#chart', {
    symbol: 'MNQH2027',
    timeframe: '5',
    data: bars,
})
band.addTo(chart)

const response = await fetch('/volatility/VXN?from=2026-01-01')
band.setHistory(IndexHistory.fromJSON(await response.json()))

// What to say beside the chart when the close of the index is not the one it should be.
band.subscribe(() => {
    const [shown] = band.shown
    if (shown?.index && shown.latest) {
        note.textContent = staleText(shown.index, shown.latest) ?? ''
    }
})
```

It draws an upper and a lower line for each trading day, in orange (#FF9800) without a fill, and names them at the first bar of the day: `VXN +403`
above and `VXN -403` below. The index comes from the symbol of the chart, and the person can choose another one, the color, the width and whether
the names show in the settings of the indicator, which open with the gear beside its name on the chart.

It is listed with the other indicators of Vela three times: "Expected move", which goes by the symbol, and "Expected move, VIX" and "Expected move,
VXN", which each start with that index whatever the symbol is. A chart can have more than one of them. `band.addTo(chart, {}, 'VXN')` adds the one
of an index from code, and `band.typeOf('VXN')` is the name Vela knows it by.

Vela keeps every line of an indicator in view, so the price scale makes room for the band. Its renderer feature `scalePriceOnly` fits the candles
alone, for the whole chart.

A chart that holds no regular session before its first day has no band yet: a chart of 1-minute bars of a future often starts in the middle of
one day. Give the last prices of the sessions with `closesOf`, or show more bars.

## The VIX term structure

**What it means.** Cboe publishes the VIX for more than one horizon: what the options market expects over 9 days (VIX9D), 30 days (VIX), 3 months
(VIX3M), 6 months (VIX6M) and a year (VIX1Y). On a calm day the far ones stand above the near ones. When the near ones rise above the far ones,
the market fears what comes now more than what comes later. The state counts in how many of the three pairs VIX9D / VIX, VIX / VIX3M and
VIX3M / VIX6M the near index closed above the far one:

| Pairs inverted | State    |
| -------------- | -------- |
| 0              | Stable   |
| 1              | Caution  |
| 2              | Stressed |
| 3              | Risky    |

A curve also has `nearAbove`, whether the VIX9D closed above the VIX, `ratio`, the VIX divided by the VIX3M, and `rank`, in percent how many of
the earlier days had a lower ratio. The VIX1Y is drawn and is no part of the state. The names of the four states are ours, not Cboe's, and they
describe the curve. They do not say which way prices go.

### In a program

```ts
import { termLine } from '@traderspost/indicators'
import { HistoryFiles, readTermStructure } from '@traderspost/indicators/node'

const files = new HistoryFiles({ folder: './data/volatility' })
const { term, failures } = await readTermStructure(files)

// What was known when the trading day of 31 December started: the curve of the 30th.
const curve = term.before('2026-12-31')
if (curve) {
    console.log(
        curve.state,
        curve.inverted,
        curve.nearAbove,
        curve.ratio,
        curve.rank,
    )
    console.log(termLine(curve))
    // Wed Dec 30 2026: Stable, 0 of 3 pairs inverted. VIX9D 14.80, VIX 16.82, VIX3M 19.12, VIX6M 21.38, VIX1Y 22.56. VIX / VIX3M 0.880, above 47% of the earlier days
}

// For a test of a strategy: every curve of a year, the oldest first.
const year = term.between('2026-01-01', '2026-12-31')
```

`term.before(day)` is the one to use for a trading day: the newest curve of a day before it. `term.on(day)` is the curve of exactly that day, which
is only known after its close. `readTermStructure` throws when one of the four indices of the state can not be had, and goes on without the
VIX1Y with that said in `failures`. Without the download, `new TermStructure(histories)` takes the closes from anywhere, as `IndexHistory` objects.

### On a Vela chart

```ts
import { IndexHistory, TERM_INDEXES } from '@traderspost/indicators'
import { TermStructureIndicator } from '@traderspost/indicators/vela'

// Before the charts are built.
const term = new TermStructureIndicator()
term.addTo(chart)

for (const index of TERM_INDEXES) {
    const response = await fetch(`/volatility/${index}?from=2026-01-01`)
    term.setHistory(IndexHistory.fromJSON(await response.json()))
}
```

It is listed with the other indicators as "VIX term structure" and opens a pane of its own under the prices: one line for each index, the nearer
the warmer, each bar with the curve that was known when its trading day started, so a line steps once a day. Behind the lines the pane is shaded by
the state, with nothing behind a stable curve, and its title says the state of the newest bar: "VIX term structure, Stable". The settings have
the VIX1Y and the shade as switches. The colors are `TERM_COLORS` and `TERM_SHADES`, and other ones are an option. It draws nothing until the
closes of the four indices of the state were given.

The rank needs 250 earlier days, so give the pane more than a year of closes when you want to read `rank` from `term.shown`.

## In Play

**What it means.** A market is in play when it trades more and moves more than it normally does. Both are measured against the same time of the
day, because every market is busier at its open than at noon:

- **Relative volume** is what traded so far today, divided by what had normally traded by this time.
- **Relative volatility** is how much the price moved so far today, as the root of its summed squared moves from bar to bar, divided by what it
  had normally moved by this time.
- **The score** is the root of the two multiplied. 1 is a normal day so far. From 1.25 on the market is in play, under 0.75 it is quiet.
- **Normal range left** is the range a normal day still has to come from this time to the close of the regular session, in points.

"Normally" is the mean of the 20 complete sessions before the day. It works for any symbol whose bars have a volume: it only needs the bars and the
hours of the market. It says how busy a market is and nothing about the direction, and the range left is that of a normal day, not adjusted by
the score.

### The calculation

```ts
import { inPlay, inPlayHoursOf } from '@traderspost/indicators'

// Bars of 5 minutes of about the last 30 trading days: { time, open, high, low, close, volume }.
const result = inPlay(bars, {
    hours: inPlayHoursOf('MNQH2027'),
    barMinutes: 5,
})

result.values // one for each bar: { rvol, rvlt, score, state, normalLeft }, null where it is not known
result.latest // that of the newest bar with a score, as { rvol: 1.4, rvlt: 1.3, score: 1.35, state: 'in play', normalLeft: 212 }
result.days // the trading days the bars have, and whether each one counts as a normal one
```

The hours say which part of a day is counted. There are four: `FUTURES_DAY` (futures of the CME, from 17:00 in Chicago, with the regular session
from 8:30 to 15:15), `STOCKS_DAY` (9:30 to 16:00 in New York), `STOCKS_LONG_DAY` (4:00 to 20:00, for a chart with the hours before and after the
market) and `WHOLE_DAY` (what trades around the clock, by the day in UTC). `inPlayHoursOf(symbol)` picks one by how the symbol is written, and an
app that knows the asset class of a symbol says the hours itself, or makes its own `{ timezone, from, minutes, open, until, startBy, tradesAt }`.

`barMinutes` is the step the numbers are worked out in. Shorter bars are put together: with bars of 1 minute and `barMinutes: 5`, say
`givenMinutes: 1`, and each bar has the numbers of the last step that was over when the bar was.

### On a Vela chart

```ts
import { InPlayIndicator } from '@traderspost/indicators/vela'

// Before the charts are built. It needs no data of its own.
const inPlay = new InPlayIndicator()
inPlay.addTo(chart)
```

It is listed as "In Play" and opens a pane of its own: the score as a line that is orange while the market is in play, blue while it is normal
and grey while it is quiet, with relative volume and relative volatility as two thin lines and a dashed line at each of the two levels. The title
says the state and the range left: "In Play, in play, normal range left 212". The settings have the two levels and a switch for the thin lines.

The bars the chart shows are seldom enough for the 20 sessions, so the pane asks the feed of the chart for the 45 days before its first bar, in
bars of 5 minutes: once, and again only when the chart is moved a day or more further back. On a chart with shorter bars the score is worked out in steps of 5 minutes. It draws nothing on bars longer than 30
minutes, which have too few steps in a day, and `inPlay.shown` says why a pane is empty: `long bars`, `loading` or `short history`. The hours of a
symbol come from `inPlayHoursOf`, or from `hoursOf` in the options.

## The data, on a server

```ts
import {
    HistoryFiles,
    historyHandler,
    nodeListener,
    readTermStructure,
} from '@traderspost/indicators/node'

const files = new HistoryFiles({ folder: './data/volatility' })

// In a program: the file that is kept while it is fresh, and a new download when it is not.
const { history, downloaded, failure } = await files.read('VXN')

// The term structure of the VIX, from five such files.
const { term } = await readTermStructure(files)

// For a page: GET /volatility/VXN, /volatility/VIX and so on answer with the closes as JSON.
const handler = historyHandler(files) // (request: Request) => Promise<Response>

// A server that speaks Request and Response takes the handler as it is. For Express or the dev server of Vite:
server.middlewares.use(nodeListener(handler))
```

Nothing is downloaded until something asks, and nothing asks by itself. A file is good for an hour, or for what `freshFor` says. A `POST` to the same
address asks Cboe for a newer file first, at most once a minute: send one when a band says that its history is behind.

The handler gives the six indices the indicators use, `SERVED_INDEXES`: VIX, VXN, VIX9D, VIX3M, VIX6M and VIX1Y. `indexes` in its options says
other ones. In Play needs none of this: it only uses bars.

## In a TradersPost app

The demo apps of TradersPost are made to be changed, and three of them draw a Vela chart with `TradingChart` of
[`@traderspost/chart`](https://github.com/TradersPost/traderspost-app-kit/tree/main/packages/chart), a part of the
[TradersPost App Kit](https://github.com/TradersPost/traderspost-app-kit):

| App                                                                                     | What it is                            | The indicators                                                                  |
| --------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------- |
| [traderspost-chart-demo](https://github.com/TradersPost/traderspost-chart-demo)         | A chart with an order form            | Tried, as below                                                                 |
| [traderspost-scalping-demo](https://github.com/TradersPost/traderspost-scalping-demo)   | One-tap trading next to a live chart  | Tried, as below                                                                 |
| [traderspost-backtest-demo](https://github.com/TradersPost/traderspost-backtest-demo)   | A strategy on past prices, on a chart | Its chart has no list of indicators. Add one from code, with `addTo`. Not tried |
| [traderspost-analytics-demo](https://github.com/TradersPost/traderspost-analytics-demo) | Results, a calendar and every trade   | It has no chart. Only the calculations are of use there                         |

Get one of them and run it as its README says (`npm ci`, then `npm run demo` for invented accounts and prices). Then there are three steps.

**1. Install it** beside the `@luxalgo/vela` the app has already:

```bash
npm install https://github.com/TradersPost/traderspost-indicators/releases/download/v0.1.0/traderspost-indicators-0.1.0.tgz
```

**2. Give the page the closes.** The page of such an app may only call its own address and the TradersPost API, so the closes of Cboe come from
the server of the app. While you develop, that is the dev server of Vite. In `vite.config.ts`:

```ts
import { closesPlugin } from '@traderspost/indicators/node'

export default defineConfig({
    plugins: [react(), traderspost({ port: 8899 }), closesPlugin()],
    // …
})
```

The dev server and the preview server then answer `/volatility/VIX` and the like. The files are kept in
`node_modules/.cache/traderspost-indicators`, which git leaves alone, or in the `folder` you say. An app that is put on a server of its own
needs the same handler there: `historyHandler` takes a `Request` and gives a `Response`. An app that only wants In Play leaves this step out.

**3. Tell Vela of the indicators,** in a file that is loaded before the first chart is built, as `src/indicators.ts`:

```ts
import { Indicators } from '@traderspost/indicators/vela'

export const indicators = new Indicators()
```

That is all. The app now lists them in its **Indicators** with the others: "Expected move" three times, as [above](#on-a-vela-chart), "VIX term
structure" and "In Play". The person adds one there, and the app remembers it with the chart like any other indicator.

`Indicators` makes the three and gets them their closes: when a chart first shows the expected move or the term structure, it asks the server of
the app for the indices that chart needs, at `/volatility` or where `closes` says. Until then it asks for nothing, and In Play never does. While
a chart shows one of the two, the closes are asked for again when they are an hour old, with the next bar the chart draws, so that a page that
stays open gets the close of the day. `indicators.expectedMove`, `indicators.termStructure` and `indicators.inPlay` are the three, for an app
that wants one on a chart from code:

```ts
import type { TradingChart } from '@traderspost/chart'
import { EXPECTED_MOVE } from '@traderspost/indicators/vela'

/** Puts the band on a chart when it is drawn. Call it for each `TradingChart` that is made. */
export function showExpectedMove(chart: TradingChart): void {
    const stop = chart.tools.onChange(() => {
        const { vela } = chart.tools
        if (vela === null) {
            return
        }
        stop()
        if (!vela.indicators().some(one => one.nativeType === EXPECTED_MOVE)) {
            chart.tools.add(EXPECTED_MOVE)
        }
    })
}
```

Good to know:

- **`npm run demo` invents its prices.** The band is then worked out from invented last prices and the real closes of the index, so it is at the
  right distance and around the wrong price, and In Play scores invented volume. The term structure is real either way: it only uses the
  closes of Cboe. With your TradersPost account (`npm run dev`) the prices are real.
- **In Play asks the feed of the app** for 45 days of 5-minute bars of the symbol, for each chart it is on.
- **A person who takes the band off gets it back** the next time the page loads, with `showExpectedMove` as it is above. Keep that it was shown
  once, as the apps keep their other choices, to leave it off.
- **A built app without a server of Vite has no closes.** The expected move and the term structure then draw nothing, and In Play works.

## What is in it

`@traderspost/indicators`, the expected move:

| Name                                      | What it does                                                                                       |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `expectedMoves(bars, history, options)`   | The expected move of each trading day the bars have: `days`, `latest`, `of(day)` and `at(time)`    |
| `expectedMove(day, closes, history)`      | That of one day, from the last prices of the regular sessions                                      |
| `bandOf(price, index)`                    | The band around a price: `percent`, `move`, `upper` and `lower`                                    |
| `sessionCloses(bars, options)`            | The last price of each regular session the bars have                                               |
| `SessionClock`, `INDEX_FUTURES`, `STOCKS` | The hours of a market: the trading day of a moment, and whether a bar is in the regular session    |
| `marketOf(symbol)`, `MARKETS`             | The index and the hours of a symbol, as `MNQH2027`, `NQ1!` or `SPY`                                |
| `bandLines(bars, moves)`                  | What a chart draws: the two edges at each bar, and each trading day from its first bar to its last |

The VIX term structure:

| Name                                      | What it does                                                                                        |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `new TermStructure(histories)`            | The curve of every day: `curves`, `first`, `last`, `on(day)`, `before(day)` and `between(from, to)` |
| `TERM_INDEXES`, `TERM_CORE`, `TERM_PAIRS` | The five indices, the four the state is made of, and the three pairs that are compared              |
| `TERM_STATES`, `RANK_MIN_DAYS`            | The four states, and how many earlier days a rank needs                                             |

In Play:

| Name                                                        | What it does                                                                        |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `inPlay(bars, options)`                                     | The numbers at each bar: `values`, `days` and `latest`                              |
| `inPlayHoursOf(symbol, session)`                            | The hours to count for a symbol, by how it is written                               |
| `FUTURES_DAY`, `STOCKS_DAY`, `STOCKS_LONG_DAY`, `WHOLE_DAY` | The hours of the futures of the CME, of stocks, and of what trades around the clock |
| `LOOKBACK`, `IN_PLAY`, `QUIET`                              | 20 sessions, and the two levels: 1.25 and 0.75                                      |

For all of them:

| Name                                      | What it does                                                                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `IndexHistory`                            | The daily closes of an index: `on(day)`, `onOrBefore(day)`, `since(day)`, `last`, `toJSON()` and `IndexHistory.fromJSON` |
| `parseHistory(index, text)`               | Reads the text of a daily file of Cboe                                                                                   |
| `bandText`, `moveLine`, `termLine`, …     | The same in English, as `VXN +403` or `Stable`. An app with words of its own leaves these out                            |
| `wallClock(timezone)`, `addDays`, `isDay` | What a clock shows in a time zone, with `Intl`                                                                           |

`@traderspost/indicators/node`:

| Name                               | What it does                                                                                         |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `new HistoryFiles({ folder })`     | The files of Cboe in a folder: `read(index)`, `refresh(index)`, `kept(index)`                        |
| `readTermStructure(files)`         | The term structure from those files: `term`, `downloaded` and `failures`                             |
| `historyHandler(files, options)`   | Answers a page: `GET /volatility/VXN`, with `?from=2026-01-01` for less, and `POST` for a newer file |
| `nodeListener(handler)`            | The handler for a server of Node, as Express or the dev server of Vite                               |
| `closesPlugin(options)`            | The handler as a plugin of Vite, for its dev server and its preview server                           |
| `SERVED_INDEXES`, `cboeUrl(index)` | The indices the handler gives, and where Cboe has the file of one                                    |

`@traderspost/indicators/vela`:

| Name                                                         | What it does                                                                                                                                          |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new Indicators(options)`                                    | All three, told to Vela, with their closes asked of the server of the app when a chart needs them: `expectedMove`, `termStructure`, `inPlay`, `types` |
| `new ExpectedMoveIndicator(options)`                         | Tells Vela of the band. `setHistory(history)`, `addTo(chart)`, `typeOf(index)`, `types`, `shown`, `subscribe(listener)`, `draw()`                     |
| `new TermStructureIndicator(options)`                        | Tells Vela of the pane of the term structure. `setHistory(history)`, `addTo(chart)`, `term`, `shown`, `subscribe(listener)`, `draw()`                 |
| `new InPlayIndicator(options)`                               | Tells Vela of the pane of In Play. `addTo(chart)`, `shown`, `subscribe(listener)`                                                                     |
| `EXPECTED_MOVE`, `TERM_STRUCTURE`, `IN_PLAY_INDICATOR`       | The names Vela knows them by: `traderspost.expected-move`, `traderspost.vix-term-structure`, `traderspost.in-play`                                    |
| `BAND_COLOR`, `TERM_COLORS`, `TERM_SHADES`, `IN_PLAY_COLORS` | Their colors                                                                                                                                          |

## How the expected move of a day is worked out

- **The trading day.** For the index futures of the CME it starts at 17:00 in Chicago the evening before, so the bars of Sunday evening belong to
  Monday. For stocks it is the day of the calendar, and what trades from 20:00 in New York on belongs to the day after. Other hours are an option:
  `{ timezone, open, close, dayStart }`. The clocks of a zone come from `Intl`, with summer time.
- **The reference.** The last price of the regular session before the trading day: 8:30 to 15:15 in Chicago for the futures (`INDEX_FUTURES`, which
  is used when nothing else is said), and 9:30 to 16:00 in New York for stocks, funds and the cash indices (`STOCKS`). `marketOf(symbol)` knows which.
  A bar counts when it starts in those hours on a weekday and, with `barMinutes`, is over when the session is.
- **A day without a session.** There is no calendar of holidays. A day whose bars have no regular hours has no session, and the day after it uses
  the session before. A Monday uses the Friday.
- **The index.** Its close on the day of the reference. When it has none, `stale` says so: `{ missing: '2026-11-26', reason: 'gap' }` when the
  history goes on without that day, as on Thanksgiving, when the futures trade and the options do not, and `reason: 'behind'` when the history ends
  before it and a newer file may have it. The band is then made of the newest close before that day. With `whenMissing: 'nothing'` there is no band
  for such a day.
- **Bars that are too long.** The last price of a session comes from the bars, so they have to be over when the session is: bars of 1, 5 or 15
  minutes for a close at 15:15. With bars of 30 minutes the last one that counts ends at 15:00, and `reference.early` says 15. It also shows a feed
  that stopped before the close, and a session that ended early. Daily bars can not tell the price of 15:15 at all: give the last prices of the
  sessions as `closes`, or `closesOf` for the indicator, which draws nothing on daily bars without them.
- **A hole in the bars.** When the index closed on a day between the reference and the trading day, the bars lack that session and the reference is
  older than it should be. `skipped` has those days.

## How In Play is worked out

- **The trading day and its steps.** A day is counted from `from` on the clock of the market, for `minutes`, in steps of `barMinutes`. A bar
  outside of those hours has no numbers. A day that starts at noon or later is the trading day of the day after, as for the futures.
- **A normal session.** A session counts for the normal of later days only when it is complete: its first bar started within `startBy` minutes,
  and it still traded `tradesAt` minutes in. That leaves out a day that started late in the bars and a day that ended early, as the day after
  Thanksgiving. There is no calendar of holidays.
- **The normal.** At each step, the mean of that same step over the `lookback` (20) complete sessions before the day: of the volume so far, of the
  move so far, and of the range from that step to the close of the regular session. A day with fewer complete sessions before it has no numbers.
- **Before the regular session opens,** the range left is that of the whole regular session to come. After its close there is none.
- **A bar without a volume** counts as nothing traded. A feed without volume gives a relative volume of nothing, and no score.
- **A future right after a roll.** The earlier days of a contract were its days as a back month, with little volume, so the first weeks of a
  new front contract read too high. Give it the bars of a continuous series, or of the front contract of each day, when you have them.

## The data and its limits

- The closes are the daily files of Cboe, `https://cdn.cboe.com/api/global/us_indices/daily_prices/VXN_History.csv` and the same for the others:
  free, without a key, one line a day with the open, high, low and close, the VXN since September 2009 and the VIX since 1990. The five of the
  term structure all have closes from January 2011 on.
- They are of the end of the day only. Cboe adds a line after the close. There is no value during the day here, and the band does not need one.
- A browser can not fetch them: the answer has no `access-control-allow-origin` header. That is what the handler is for.
- The address answers with a redirect to another host, which the download follows.
- Any index with such a file works in the calculation and the download, as `VVIX`, whose file has `DATE` and one column. Only the VIX and the VXN
  have markets in `MARKETS`, and the handler gives only the six of `SERVED_INDEXES` unless `indexes` says more. For another one, as RVX for the Russell 2000, give
  `marketOf` a list of your own.
- In Play uses no file: its bars come from the app or the program that calls it, and it is as good as their volume.
- Check the terms of Cboe for what you do with its data. This package only downloads what Cboe publishes, for the one who runs it.

## What is not verified

- **Checked:** the bands of MNQ with the VXN (July to December 2026) and of MES with the VIX (August to December 2026), from stored bars of one
  minute, are the same to the last digit as the same rule written in Python, and for MNQ as the program this was taken from, on every day but two on
  which that program had filled a hole of the feed from another source. Those bars are not in this repository:
  `test/fixtures/reference.json` has invented last prices on the same days, with the real closes of the index and bands from that same rule in
  Python.
- **Not checked against anything:** SPY, QQQ, SPX and NDX with the hours of `STOCKS`. The rule is the same, but there were no bars of them to try.
- **The term structure, checked:** on the whole files of Cboe, 4,021 days from January 2011 to 30 December 2026, the state, the ratio and the rank
  are the same as the Python program this was taken from: no day differs. The last 85 of those days are in `test/fixtures/term.json`.
- **In Play, checked:** on stored 2-minute bars of MNQ, 70 sessions of 2026 with each day from its front contract, the score, its two parts and the
  range left are the same as the Python program this was taken from, to 15 digits. Those bars are not in this repository: the tests use
  invented bars, in `test/fixtures/in-play.json`, with numbers from the same program.
- **In Play, not checked against anything:** the hours of stocks and of what trades around the clock, `inPlayHoursOf` for symbols other than those
  in its tests, and a feed without volume.
- **The chart:** the indicator is tested with Vela's own list of indicators and a pretend chart. It was also run by hand in Chromium with Vela
  0.11.7, on stored bars of 1, 5 and 30 minutes, where the lines and the names were where they should be. No test here opens a browser. It was
  not tried in a workspace of Vela, with bars that arrive live, or in a replay, and its settings were changed from code, not in the dialog.
- **With the TradersPost App Kit:** tried once by hand, on 31 December 2026, in the chart demo with `@traderspost/chart` 0.8.0, on the invented
  prices of `npm run demo`: SPY with the VIX on bars of 5 and 15 minutes, the three names in the list of indicators, the settings behind the gear,
  and the band of the VXN added to the same chart. The panes of the term structure and of In Play were added from the list on SPY with bars of
  5 minutes and on MNQ with bars of 1 minute, and both drew, In Play with earlier bars from the feed of the demo. `Indicators` and
  `closesPlugin` were tried the same day in the chart demo and in the scalping demo, where the three were added from the list and the closes
  were only asked for then. Not tried: the settings of the two panes in the dialog, the backtest demo, real prices, a replay, and several
  charts side by side. No test here runs an app of the kit.
- **The download:** the files of the VIX, the VXN, the VVIX and the four others of the term structure were downloaded once, on 31 December 2026,
  and read without a fault. Cboe can change
  the address or the columns. Then `read` gives the file that is kept with the reason in `failure`, and throws when there is none.
- **When Cboe adds the line of a day** was not measured. Until it is there, the band of the next day says `behind`.
- **Windows** was not tried.

## License

[Apache 2.0](LICENSE). Vela has its own license, which asks to keep its mark on a chart: this package does not touch it.
