# Rules for working on this package

For AI coding tools and for people. Traders decide with what this draws, and tests of strategies read its numbers, so read "Never break these" first.

## What it is

One TypeScript package, `@traderspost/indicators`, with three indicators: the expected move of a trading day from a volatility index of Cboe, the
VIX or the VXN, the term structure of the VIX, and In Play. It is an addition to a Vela chart or to a program of Node, not an app. It follows the
conventions of the [TradersPost App Kit](https://github.com/TradersPost/traderspost-app-kit) and has three entry points, by where each one runs:
the calculations (`.`), the files of Cboe on a server (`./node`) and the indicators of Vela (`./vela`).

| File              | What is in it                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`    | Everything of `@traderspost/indicators`: the calculations and their types. Needs nothing                             |
| `src/move.ts`     | The band of a day, which close of the index it is made of, and what is said when that close is missing               |
| `src/session.ts`  | The hours of a market: the trading day of a moment, and the last price of each regular session                       |
| `src/clock.ts`    | What a clock shows in a time zone, with `Intl`                                                                       |
| `src/history.ts`  | The daily closes of an index, and how they go to a page and back                                                     |
| `src/csv.ts`      | Reads a daily file of Cboe                                                                                           |
| `src/markets.ts`  | Which index and which hours a symbol has                                                                             |
| `src/lines.ts`    | What a chart draws of the bands, without a chart                                                                     |
| `src/term.ts`     | The term structure of the VIX: the curve of each day, its state, and the curve that was known before a day           |
| `src/in-play.ts`  | In Play: the score of each bar against the same time of the sessions before, the hours of a market                   |
| `src/text.ts`     | The only English                                                                                                     |
| `src/node.ts`     | `@traderspost/indicators/node`: downloads the files of Cboe, keeps them, and answers a page. Needs only Node         |
| `src/vela.ts`     | `@traderspost/indicators/vela`: only exports. Needs Vela, and has no numbers of its own                              |
| `src/vela-*.ts`   | One indicator of Vela each: the band (`expected-move`), and the panes of `term` and `in-play`. `shown` is shared     |
| `src/vela-all.ts` | `Indicators`: the three in one call, and their closes asked of the server of an app when a chart needs them          |
| `test/`           | Unit tests. `test/fixtures/` has a recorded part of the files of Cboe, invented prices, and what Python made of them |
| `scripts/`        | `try-built.ts` tries the built package by its name                                                                   |

## Commands

| Command             | What it does                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------------- |
| `npm run check`     | Lint, types, unit tests, and a try of the built package. Has to pass before a change is done |
| `npm run build`     | Builds `dist/` with `tsc`                                                                    |
| `npm test`          | The unit tests                                                                               |
| `npm run format`    | Formats the code                                                                             |
| `npm run changeset` | Writes down what a change means for users. Every change of the package needs one             |

## Never break these

1. **A trading day only uses what was known before it started.** Its band is made of the last price of the regular session before it and the close
   of the index of that same day. Never of the session of the day itself, and never of a close that came later. A band of a past day has to be the
   one that was there on that day.
   The same for the two others: the curve of a trading day is the newest one of a day before it (`before`, never `on`), and the numbers of In
   Play at a bar are made of that bar and earlier ones, with a shorter bar showing the last step that was over.
2. **A close that is not the one it should be is never used silently.** When the index has no close for the day of the reference, `stale` names the
   day. An older close is used only with that said, and a newer one never. The same for prices: `skipped` and `early` say when the reference is not
   the session before or not its last price.
3. **Nothing is made up.** No calendar of holidays, no price for a session the bars do not have, no close for a day Cboe did not publish, no
   curve for a day without one of its four indices, and no score for a day without enough sessions before it.
4. **`src/index.ts` and what it reaches needs nothing, calls nothing and reads no clock,** so that the same bars and closes always give the same
   band, in a browser and on a server. Only `src/node.ts` and `src/vela-all.ts` read the time, and only to know how old a file or an answer is.
5. **No polling.** A file is read when it is asked for. Nothing downloads on a timer, and nothing runs when the package is imported.
   `Indicators` asks the server of an app only while a chart shows an indicator that needs closes, and again only with a new bar of that chart.
6. **The download sends nothing about who asks.** No token, no cookie, no name. The name of an index is checked before it becomes part of an
   address or of a file name.
7. **Vela is a peer dependency, and optional.** It is never bundled, and only `src/vela.ts` and `src/vela-*.ts` import it. Keep the Vela mark on a chart: its license
   asks for it.
8. **Nothing publishes by itself.** There is no workflow that does, and none is added without the word of the owners.

## How the code is written

- Types are strict. No `any`, no `!`: check, or throw with a message that says what is wrong.
- Relative imports end in `.ts`. Nothing but types may be imported with `import type`.
- English is only in `src/text.ts`, which an app can leave out. The rules give facts, such as `{ missing: '2026-11-26', reason: 'gap' }`. The
  messages of errors are English too.
- Typed objects and classes at what an app sees, not loose JSON. What comes from outside, as the answer of a server, is checked before it is used.
- A day is text as `2026-12-31`, and a time is milliseconds since 1970, as in Vela and the kit.
- A change of behavior comes with a test. A number in a test comes from somewhere else than this code: the fixture says where.
- No test reaches the network.
- No prices of a data vendor in a fixture. Prices and bars are invented, and the fixture says so. The daily files of Cboe are public.
- What an app sees of the package is in the README. Change both together, and say in "What is not verified" what was not tried.

## Where to look things up

- The rules and where they come from: the README, "How the expected move of a day is worked out" and "How In Play is worked out"
- A new indicator: its calculation in a file of its own that `src/index.ts` exports, its words in `src/text.ts`, its indicator of Vela in
  `src/vela-<name>.ts`, a fixture with numbers from somewhere else, and its part of the README
- The files of Cboe: `https://cdn.cboe.com/api/global/us_indices/daily_prices/VXN_History.csv`
- The chart: `node_modules/@luxalgo/vela/llms.txt` and `node_modules/@luxalgo/vela/docs/`, above all `docs/contributing/plugin-sdk.md`
- The conventions: `AGENTS.md` of the TradersPost App Kit
