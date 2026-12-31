# Contributing

Fixes and clearer code are welcome. For something new, open an issue first: this package has indicators that keep to what was known at
their own moment, for a Vela chart and for Node, and what is added should be one of those. [AGENTS.md](AGENTS.md) says what a new one needs.

```bash
npm ci
npm run check       # lint, types, unit tests, and a try of the built package
```

- [AGENTS.md](AGENTS.md) has the rules the code keeps to. They are for people too.
- Run `npm run changeset` when you change the package. It asks what kind of change it is and puts that in the changelog.
- A change of a number an indicator is made of comes with a test against a value that was worked out elsewhere, as those in
  `test/fixtures/reference.json`, never against what the code printed.
- No test reaches the network. `test/fixtures/` has a recorded part of the files of Cboe.
- A security problem: see [SECURITY.md](SECURITY.md), not an issue.

## Releases

Nothing here publishes by itself, and there is no workflow that does. `npx changeset version` puts the waiting changes in the version and
the changelog. Publishing is a decision of the owners of the package.
