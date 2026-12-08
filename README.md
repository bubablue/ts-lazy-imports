# ts-lazy-imports

[![npm](https://img.shields.io/npm/v/ts-lazy-imports)](https://www.npmjs.com/package/ts-lazy-imports)
[![CI](https://github.com/bubablue/ts-lazy-imports/actions/workflows/main.yml/badge.svg)](https://github.com/bubablue/ts-lazy-imports/actions/workflows/main.yml)
[![TypeScript 5.x | 6.x](https://img.shields.io/badge/TypeScript-5.x%20%7C%206.x-3178c6)](#quick-start)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**Find All References and Go to Definition for lazily loaded code.**

A TypeScript language service plugin that connects `next/dynamic`, `React.lazy`, `@loadable/component` and plain `import()` calls to the exports they load. It works in every editor that runs `tsserver`, and you configure it once in `tsconfig.json`.

```tsx
// pages/home.tsx
const Banner = dynamic(() => import('~/widgets/banner'));
export const Home = () => <Banner />;
```

TypeScript never connects `import('~/widgets/banner')` to the module's exports. The plugin does:

| In your editor | TypeScript alone | With ts-lazy-imports |
| --- | --- | --- |
| Find All References on `export default function Banner()` | Only the declaration | The `import()` call and every `<Banner />` |
| Go to Definition on `<Banner />` | The `dynamic()` line | `function Banner` in `widgets/banner.tsx` |
| References CodeLens on `Banner` | 0 references | 2 references |

## Quick start

Requires TypeScript 5.x or 6.x in the project. TypeScript 7, the native Go compiler, doesn't load `tsconfig.json` plugins.

1. Install it next to TypeScript:

   ```sh
   npm install --save-dev ts-lazy-imports
   ```

   With pnpm, run `pnpm add -D ts-lazy-imports`. With Yarn, run `yarn add -D ts-lazy-imports`.

2. Add it to the `tsconfig.json` your editor opens. JavaScript projects use `jsconfig.json` the same way:

   ```json
   {
     "compilerOptions": {
       "plugins": [{ "name": "ts-lazy-imports" }]
     }
   }
   ```

   Next.js apps already declare `{ "name": "next" }`. Add the plugin to that same array, as shown in [Monorepos and Next.js](#monorepos-and-nextjs).

3. Restart the TypeScript server. In VS Code, also run **TypeScript: Select TypeScript Version → Use Workspace Version** once per workspace.

Find All References and Go to Definition now follow dynamic imports.

## Why use it

- **Every tsserver-based editor, configured once.** The plugin lives in `tsconfig.json`, so everyone on the team gets it after `npm install`: VS Code, Neovim (`ts_ls`, `vtsls`, `typescript-tools.nvim`), Zed, Sublime Text (LSP-typescript) and Emacs (`tide`, `lsp-mode`).
- **Go to Definition reaches the component.** Cmd/Ctrl-click on a lazily loaded component opens the component, not the wrapper that loads it.
- **Reference counts stop lying.** Editor CodeLens counts come from the same tsserver request, so lazily loaded components stop looking unused.
- **Safer refactors and AI agents.** Tools and coding agents that ask the language server "who uses this?" before deleting or renaming code now see the dynamic call sites too.

## Results on a real codebase

Measured in a Next.js monorepo with 538 dynamic-import call sites:

- Find All References found **516 of 538** call sites, up from **264** with TypeScript alone.
- Before the plugin, **212 of the 256** lazily loaded components showed no usage at all.
- In one of its apps, Go to Definition reached the loaded component for **all 146** wrapper usages.
- Median added latency per request was below measurement noise. The first request after opening the project, which builds the index, added up to about **240 ms**.

## What it detects

| Pattern | Reported as |
| --- | --- |
| `dynamic(() => import('./x'))`, `dynamic<Props>(…, { ssr: false })` from `next/dynamic` | default export of `./x` |
| `lazy(() => import('./x'))`, `React.lazy(…)` from `react` | default export of `./x` |
| `loadable(() => import('./x'))` from `@loadable/component` | default export of `./x` |
| `import('./x').then((m) => m.Named)`, `.then(({ Named }) => …)` | `Named` |
| `const { a } = await import('./x')`, `const mod = await import('./x'); mod.a` | `a` |
| `(await import('./x')).default` | default export |
| `import('./x')` used for side effects | every export of `./x` |

Wrappers can be assigned to variables, used as object values (`Views.banner`) or passed inline. Resolution goes through TypeScript itself, so `paths` aliases, `baseUrl`, barrels (`export { default } from './ui'`), `export *` and `memo(Component)` defaults all resolve to the real declaration. Computed specifiers such as `` import(`./${name}`) `` are ignored.

Your own lazy helpers can be added with [custom wrappers](#custom-wrappers).

### Go to Definition

Go to Definition on a wrapper (`<Banner />`, `Views.banner`, or a wrapper imported from another file) opens the export it loads: the default export, the export picked in `.then((m) => m.Named)`, or the component inside `memo(...)`. If the loaded module can't be resolved, TypeScript's own answer is kept. All other definitions are left untouched.

## Editor setup

### VS Code

VS Code only loads `tsconfig.json` plugins when it runs the workspace's TypeScript. Run **TypeScript: Select TypeScript Version → Use Workspace Version** once per workspace. Next.js projects usually already do this for the `next` plugin.

### Neovim, Zed, Sublime Text and Emacs

Editors that start `tsserver` from the project's `node_modules/typescript` load the plugin automatically. Restart the TypeScript server after installing.

Language servers that ship their own copy of TypeScript may not find the plugin. Point them at the workspace version, for example `vtsls.autoUseWorkspaceTsdk: true` for vtsls.

## Monorepos and Next.js

`plugins` is an array, and arrays are replaced, not merged, through `extends`. Put the plugin in the shared base config so every library gets it:

**`tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "plugins": [{ "name": "ts-lazy-imports" }]
  }
}
```

Every project config that declares its own `plugins`, such as a Next.js app with `{ "name": "next" }`, replaces that array. Add `ts-lazy-imports` to it as well:

**`apps/web/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "plugins": [{ "name": "next" }, { "name": "ts-lazy-imports" }]
  }
}
```

## Custom wrappers

Teach the plugin about your own lazy helpers:

```json
{
  "compilerOptions": {
    "plugins": [
      {
        "name": "ts-lazy-imports",
        "customMatchers": [
          { "kind": "named", "name": "lazyLoad", "source": "@acme/lazy" },
          { "kind": "default", "source": "@acme/load" },
          { "kind": "member", "name": "component", "source": "@acme/loader" }
        ]
      }
    ]
  }
}
```

- `named`: `import { lazyLoad } from '@acme/lazy'` (aliases included)
- `default`: `import load from '@acme/load'`
- `member`: `Loader.component(…)` where `Loader` is the default or namespace import of `@acme/loader`

Invalid entries are skipped and the built-in wrappers keep working. With tsserver logging enabled, the log reports how many entries were skipped.

## Troubleshooting

**Nothing changed after installing.** A TypeScript server that was already running doesn't pick up new plugins. Restart it: in VS Code, run **TypeScript: Restart TS Server**.

**Still nothing in VS Code.** Check that VS Code runs the workspace TypeScript, not its bundled copy: run **TypeScript: Select TypeScript Version** and pick **Use Workspace Version**.

**Check that the plugin loaded.** Enable tsserver logging (in VS Code, run **TypeScript: Open TS Server log**) and look for `[ts-lazy-imports] enabled for` followed by the path of your `tsconfig.json`. If that line is missing for the project you're working in, its config doesn't list the plugin. This usually means an app config replaced the `plugins` array (see [Monorepos and Next.js](#monorepos-and-nextjs)).

**References on the wrapper only show its own usages.** In `const Banner = dynamic(...)`, `Banner` is the wrapper. Run Find All References on the component in the module it loads to see every place that loads it.

## Performance and reliability

The plugin only wraps Find All References and Go to Definition. Completions, diagnostics and every other request go straight to TypeScript. Any failure inside the plugin falls back to TypeScript's own result. A file that can't be scanned is skipped and logged, and the rest of the project keeps working.

<details>
<summary>How it stays fast</summary>

- Local variables, parameters and other symbols that can't be imported return before the index is touched.
- Go to Definition only does extra work when TypeScript's answer is a variable or property declared in a file that contains `import(`.
- Files are only walked when their text contains `import(`. A file is rescanned only when TypeScript gives it a new `SourceFile`, and nothing is rescanned while the program is unchanged.
- The symbol lookup is built once per program version, on the first reference request after an edit. Old programs are not kept in memory.
- Log messages are only built when tsserver logging is enabled.

</details>

## Limitations

- **Editor only.** Language service plugins don't run during `tsc` builds or type checks.
- **Needs a config file.** Plugins are declared in `tsconfig.json` or `jsconfig.json`. Projects without either can use the VS Code extension below.
- **One project at a time.** tsserver asks each loaded project for references, and a project only sees files in its own program. If tests live in a separate project (for example Nx's `tsconfig.spec.json`) that isn't loaded, references from those tests won't appear. The [Dynamic Import References](https://marketplace.visualstudio.com/items?itemName=bubablue00.dynamic-import-references) VS Code extension scans the whole workspace and covers that case.
- **Wrapper usages in the same file.** Find All References lists usages of a wrapper (`<Banner />`) in the file that declares it. Usages of an exported wrapper in other files show up when you run Find All References on the wrapper itself.

## Contributing

Bug reports and new wrapper patterns are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup, and [SECURITY.md](SECURITY.md) to report a vulnerability privately.

## License

[MIT](LICENSE)
