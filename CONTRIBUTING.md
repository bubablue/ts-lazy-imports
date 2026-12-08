# Contributing

Bug reports, new wrapper patterns and pull requests are welcome.

## Reporting a bug

Open an issue with the [bug report form](https://github.com/bubablue/ts-lazy-imports/issues/new?template=bug_report.yml). A minimal project gets the fastest fix: the `tsconfig.json`, the module that is loaded, and the file that loads it.

Security issues go through [private vulnerability reporting](SECURITY.md) instead.

## Development

You need Node.js 24, the version CI uses.

```sh
npm ci
npm run build
npm test
npm run test:tsserver
```

- `npm test` runs the unit tests against the TypeScript version in `node_modules`.
- `npm run test:tsserver` starts a real tsserver with the built plugin and checks references and definitions end to end. Run `npm run build` first.
- Pull requests also run both suites against TypeScript 5.0, the latest 5.x and the latest 6.x.

To try your build in a real project, run `npm pack`, install the generated `.tgz` in that project, and restart the TypeScript server.

## Pull requests

- Keep each pull request to one change, with a test that fails without it.
- The `pr-checks` job has to pass before merge.
- New patterns need a row in the README's "What it detects" table.
