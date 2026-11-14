import * as ts from 'typescript';
import { scanSourceFile } from '../scanner';
import type { CustomMatcher, ImportSite } from '../types';

const scan = (code: string, matchers: CustomMatcher[] = []): ImportSite[] =>
  scanSourceFile(ts, ts.createSourceFile('/file.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), matchers);

const summary = (code: string, matchers: CustomMatcher[] = []) =>
  scan(code, matchers).map((site) => ({
    specifier: site.specifier.text,
    names: site.names,
    all: site.all,
    binding: site.wrapperBinding?.text,
  }));

describe('scanSourceFile', () => {
  it('skips files without a dynamic import before walking them', () => {
    const sourceFile = ts.createSourceFile('/file.ts', "import a from './a';\nexport default a;", ts.ScriptTarget.Latest, true);
    const forEachChild = jest.fn(ts.forEachChild) as unknown as typeof ts.forEachChild;

    expect(scanSourceFile({ ...ts, forEachChild }, sourceFile)).toEqual([]);
    expect(forEachChild).not.toHaveBeenCalled();
  });

  it('treats built-in wrappers as default imports', () => {
    expect(
      summary(
        [
          "import dynamic from 'next/dynamic';",
          "import React, { lazy as reactLazy } from 'react';",
          "import * as R from 'react';",
          "import loadable from '@loadable/component';",
          "const A = dynamic<Props>(() => import('./a'), { ssr: false });",
          "const B = React.lazy(() => import('./b'));",
          "const C = reactLazy(() => import('./c'));",
          "const D = R.lazy(function () { return import('./d'); });",
          "export const Views = { e: loadable(() => import('./e')) };",
        ].join('\n'),
      ),
    ).toEqual([
      { specifier: './a', names: ['default'], all: false, binding: 'A' },
      { specifier: './b', names: ['default'], all: false, binding: 'B' },
      { specifier: './c', names: ['default'], all: false, binding: 'C' },
      { specifier: './d', names: ['default'], all: false, binding: 'D' },
      { specifier: './e', names: ['default'], all: false, binding: 'e' },
    ]);
  });

  it('does not treat unrelated functions named lazy as wrappers', () => {
    expect(summary("const lazy = (f: unknown) => f;\nconst A = lazy(() => import('./a'));")).toEqual([
      { specifier: './a', names: [], all: true, binding: undefined },
    ]);
  });

  it('reads the exports picked by then callbacks, destructuring and namespace access', () => {
    expect(
      summary(
        [
          "import { lazy } from 'react';",
          "const A = lazy(() => import('./a').then((m) => ({ default: m.Named })));",
          "const B = import('./b').then(({ One, two: renamed }) => [One, renamed]);",
          'async function run() {',
          "  const { load } = await import('./c');",
          "  const barrel = await import('./d');",
          "  barrel.default; barrel['Other'];",
          "  return (await import('./e')).default;",
          '}',
        ].join('\n'),
      ),
    ).toEqual([
      { specifier: './a', names: ['Named'], all: false, binding: 'A' },
      { specifier: './b', names: ['One', 'two'], all: false, binding: undefined },
      { specifier: './c', names: ['load'], all: false, binding: undefined },
      { specifier: './d', names: ['default', 'Other'], all: false, binding: undefined },
      { specifier: './e', names: ['default'], all: false, binding: undefined },
    ]);
  });

  it('records the exact span of each named access', () => {
    const [site] = scan("const x = import('./a').then((m) => m.helper);");

    expect(site.accesses).toEqual([{ name: 'helper', start: 38, length: 6 }]);
  });

  it('marks side effects and escaping namespaces as whole-module imports', () => {
    expect(
      summary("import('./polyfill');\nasync function run() {\n  const mod = await import('./mod');\n  register(mod);\n}"),
    ).toEqual([
      { specifier: './polyfill', names: [], all: true, binding: undefined },
      { specifier: './mod', names: [], all: true, binding: undefined },
    ]);
  });

  it('accepts static template literals and ignores computed specifiers', () => {
    expect(scan('import(`./static`);\nimport(`./${name}`);\nimport(name);').map((site) => site.specifier.text)).toEqual([
      './static',
    ]);
  });

  it('supports named, default and member custom matchers', () => {
    expect(
      summary(
        [
          "import { lazyLoad } from '@acme/lazy';",
          "import load from '@acme/load';",
          "import * as Loader from '@acme/loader';",
          "const A = lazyLoad(() => import('./a'));",
          "const B = load(() => import('./b'));",
          "const C = Loader.component(() => import('./c'));",
        ].join('\n'),
        [
          { kind: 'named', name: 'lazyLoad', source: '@acme/lazy' },
          { kind: 'default', source: '@acme/load' },
          { kind: 'member', name: 'component', source: '@acme/loader' },
        ],
      ).map((site) => site.binding),
    ).toEqual(['A', 'B', 'C']);
  });
});
