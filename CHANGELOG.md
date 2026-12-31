# @traderspost/indicators

## 0.1.0

### Minor Changes

- `@traderspost/indicators` is new, with three indicators: the expected move of a trading day from a Cboe volatility index, the VIX or the VXN, known before the day starts; the term structure of the VIX, as Stable, Caution, Stressed or Risky; and In Play, whether a market trades and moves more than it normally has by this time of the day. `@traderspost/indicators/node` downloads and keeps the daily files of Cboe, gives them to a page and reads the term structure for a program, and `@traderspost/indicators/vela` has each of the three as an indicator of a Vela chart. For an app that Vite serves, `closesPlugin` and `new Indicators()` are all it takes.
