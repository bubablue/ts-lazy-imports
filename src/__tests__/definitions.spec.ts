import { createService } from './helpers/language-service';

const PROJECT = {
  'src/widgets/banner/ui/banner.tsx': 'export default function Banner() {\n  return null;\n}\nexport const Named = () => null;\n',
  'src/widgets/banner/index.ts': "export { default } from './ui/banner';\n",
  'src/row.tsx': "import { memo } from 'react';\nconst Row = () => null;\nexport default memo(Row);\n",
  'src/lazy.tsx': [
    "import dynamic from 'next/dynamic';",
    "import { lazy } from 'react';",
    "export const LazyBanner = dynamic(() => import('~/widgets/banner'));",
    "const LazyRow = lazy(() => import('./row'));",
    "const LazyNamed = lazy(() => import('./widgets/banner/ui/banner').then((m) => ({ default: m.Named })));",
    "const LazyMissing = dynamic(() => import('./missing'));",
    'const Views = {',
    "  banner: dynamic(() => import('./widgets/banner/ui/banner')),",
    '};',
    'export const Page = () => (',
    '  <>',
    '    </*|*/LazyBanner />',
    '    </*|*/LazyRow />',
    '    </*|*/LazyNamed />',
    '    <Views./*|*/banner />',
    '    </*|*/LazyMissing />',
    '  </>',
    ');',
  ].join('\n'),
  'src/other.tsx': [
    "import { /*|*/LazyBanner } from './lazy';",
    'export const Other = () => </*|*/LazyBanner />;',
    'const plain = 1;',
    'export const usePlain = () => /*|*/plain;',
  ].join('\n'),
};

const BANNER = 'src/widgets/banner/ui/banner.tsx:1:25 Banner';

describe('go to definition through lazy wrappers', () => {
  it('opens the loaded component instead of the wrapper variable', () => {
    const service = createService(PROJECT);

    expect(service.definitions('src/lazy.tsx', 0)).toEqual([BANNER]);
  });

  it('follows memo-wrapped defaults and then-picked named exports', () => {
    const service = createService(PROJECT);

    expect(service.definitions('src/lazy.tsx', 1)).toEqual(['src/row.tsx:2:7 Row']);
    expect(service.definitions('src/lazy.tsx', 2)).toEqual(['src/widgets/banner/ui/banner.tsx:4:14 Named']);
  });

  it('follows wrappers stored on objects', () => {
    const service = createService(PROJECT);

    expect(service.definitions('src/lazy.tsx', 3)).toEqual([BANNER]);
  });

  it('follows wrappers imported from another file', () => {
    const service = createService(PROJECT);

    expect(service.definitions('src/other.tsx', 0)).toEqual([BANNER]);
    expect(service.definitions('src/other.tsx', 1)).toEqual([BANNER]);
  });

  it('keeps the native answer when the loaded module cannot be resolved', () => {
    const service = createService(PROJECT);
    const fileName = '/project/src/lazy.tsx';
    const position = service.at('src/lazy.tsx', 4);

    expect(service.plugin.getDefinitionAndBoundSpan(fileName, position)).toEqual(
      service.native.getDefinitionAndBoundSpan(fileName, position),
    );
  });

  it('leaves ordinary variables untouched', () => {
    const service = createService(PROJECT);
    const fileName = '/project/src/other.tsx';
    const position = service.at('src/other.tsx', 2);

    expect(service.plugin.getDefinitionAndBoundSpan(fileName, position)).toEqual(
      service.native.getDefinitionAndBoundSpan(fileName, position),
    );
  });

  it('keeps the bound span of the clicked name', () => {
    const service = createService(PROJECT);
    const fileName = '/project/src/lazy.tsx';
    const position = service.at('src/lazy.tsx', 0);

    expect(service.plugin.getDefinitionAndBoundSpan(fileName, position)?.textSpan).toEqual(
      service.native.getDefinitionAndBoundSpan(fileName, position)?.textSpan,
    );
  });

  it('extends getDefinitionAtPosition as well', () => {
    const service = createService(PROJECT);

    const definitions = service.plugin.getDefinitionAtPosition('/project/src/lazy.tsx', service.at('src/lazy.tsx', 0)) ?? [];

    expect(definitions.map(service.describe)).toEqual([BANNER]);
  });
});
