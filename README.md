# ts-lazy-imports

A TypeScript language service plugin that teaches **Find All References** and **Go to Definition** about components and modules that are loaded dynamically.

```tsx
// pages/home.tsx
const Banner = dynamic(() => import('~/widgets/banner'));
export const Home = () => <Banner />;
```

TypeScript never connects `import('~/widgets/banner')` to the module's exports. Find All References on `export default function Banner()` shows nothing, and Go to Definition on `<Banner />` stops at the `dynamic()` line. With this plugin, references include the `import()` call and every `<Banner />` usage, and Go to Definition opens `Banner` itself. It works in any editor that talks to `tsserver`.

## Why install it

- **Every tsserver-based editor, configured once.** The plugin lives in `tsconfig.json`, so everyone on the team gets it after `npm install`: VS Code, Neovim (`ts_ls`, `vtsls`, `typescript-tools.nvim`), Zed, Sublime Text (LSP-typescript) and Emacs (`tide`, `lsp-mode`).
- **Go to Definition reaches the component.** Cmd/Ctrl-click on a lazily loaded component opens the component, not the wrapper that loads it.
- **Reference counts stop lying.** Editor CodeLens counts ("0 references") come from the same tsserver request, so lazily loaded components stop looking unused.
- **Safer refactors and AI agents.** Tools and coding agents that ask the language server "who uses this?" before deleting or renaming code now see the dynamic call sites too.

In a Next.js monorepo with 538 dynamic-import call sites, plain `tsserver` resolved 264 of them from Find All References. With the plugin it resolved 516. Before the plugin, 212 of the 256 lazily loaded components showed no usage at all. In one of its apps, Go to Definition reached the loaded component for all 146 wrapper usages.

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

## Go to Definition

Go to Definition on a wrapper (`<Banner />`, `Views.banner`, or a wrapper imported from another file) opens the export it loads: the default export, the export picked in `.then((m) => m.Named)`, or the component inside `memo(...)`. If the loaded module can't be resolved, TypeScript's own answer is kept. All other definitions are left untouched.

## Requirements

TypeScript 5.x or 6.x. TypeScript 7, the native Go compiler, doesn't load `tsconfig.json` plugins.

## Install

```sh
npm install --save-dev ts-lazy-imports
# or
pnpm add -D ts-lazy-imports
```

Add the plugin to the `tsconfig.json` your editor opens. JavaScript projects use `jsconfig.json` the same way:

```json
{
  "compilerOptions": {
    "plugins": [{ "name": "ts-lazy-imports" }]
  }
}
```

`plugins` is an array, and arrays are replaced, not merged, through `extends`. If a project config declares its own plugins (Next.js apps declare `{ "name": "next" }`), add `ts-lazy-imports` to that same array:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "plugins": [{ "name": "next" }, { "name": "ts-lazy-imports" }]
  }
}
```

### VS Code

VS Code only loads `tsconfig.json` plugins when it runs the workspace's TypeScript. Run **TypeScript: Select TypeScript Version → Use Workspace Version** once per workspace. Next.js projects usually already do this for the `next` plugin.

### Other editors

Editors that start `tsserver` from the project's `node_modules/typescript` load the plugin automatically. Restart the TypeScript server after installing.

Language servers that ship their own copy of TypeScript may not find the plugin. Point them at the workspace version, for example `vtsls.autoUseWorkspaceTsdk: true` for vtsls.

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

## Performance

The plugin adds no work to requests it can't help with:

- It only wraps Find All References and Go to Definition. Completions, diagnostics and every other request go straight to TypeScript.
- Local variables, parameters and other symbols that can't be imported return before the index is touched.
- Go to Definition only does extra work when TypeScript's answer is a variable or property declared in a file that contains `import(`.
- Files are only walked when their text contains `import(`. A file is rescanned only when TypeScript gives it a new `SourceFile`, and nothing is rescanned while the program is unchanged.
- The symbol lookup is built once per program version, on the first reference request after an edit. Old programs are not kept in memory.
- Log messages are only built when tsserver logging is enabled.

On the monorepo above, median added latency per request was below measurement noise. The first request after opening the project, which builds the index, added up to about 240 ms.

## Reliability

Any failure inside the plugin falls back to TypeScript's own result. A file that can't be scanned is skipped and logged, and the rest of the project keeps working.

## Limitations

- **Editor only.** Language service plugins don't run during `tsc` builds or type checks.
- **Needs a config file.** Plugins are declared in `tsconfig.json` or `jsconfig.json`. Projects without either can use the VS Code extension below.
- **One project at a time.** tsserver asks each loaded project for references, and a project only sees files in its own program. If tests live in a separate project (for example Nx's `tsconfig.spec.json`) that isn't loaded, references from those tests won't appear. The [Dynamic Import References](https://marketplace.visualstudio.com/items?itemName=bubablue00.dynamic-import-references) VS Code extension scans the whole workspace and covers that case.
- **Wrapper usages in the same file.** Find All References lists usages of a wrapper (`<Banner />`) in the file that declares it. Usages of an exported wrapper in other files show up when you run Find All References on the wrapper itself.

## License

MIT
