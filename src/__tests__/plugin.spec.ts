import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import * as scanner from '../scanner';
import { createService } from './helpers/language-service';

const BANNER_PROJECT = {
  'src/widgets/banner/ui/banner.tsx': 'export default function /*|*/Banner() {\n  return null;\n}\nexport const /*|*/helper = () => 1;\n',
  'src/widgets/banner/index.ts': "export { default } from './ui/banner';\n",
  'src/pages/home.tsx': [
    "import dynamic from 'next/dynamic';",
    "const LazyBanner = dynamic(() => import('~/widgets/banner'));",
    'export const Home = () => <LazyBanner />;',
  ].join('\n'),
  'src/pages/views.tsx': [
    "import dynamic from 'next/dynamic';",
    'export const Views = {',
    "  banner: dynamic<object>(() => import('../widgets/banner/ui/banner'), { ssr: false }),",
    '};',
  ].join('\n'),
  'src/pages/named.ts': "export const load = () => import('../widgets/banner/ui/banner').then((m) => m.helper);\n",
  'src/widgets/banner/index.spec.ts': [
    "it('re-exports', async () => {",
    "  const barrel = await import('./index');",
    '  return barrel.default;',
    '});',
  ].join('\n'),
  'src/pages/static.tsx': "import /*|*/Banner from '~/widgets/banner';\nexport const Static = () => <Banner />;\n",
};

describe('ts-lazy-imports plugin', () => {
  it('adds dynamic imports through aliases, barrels, object maps and namespace access', () => {
    const service = createService(BANNER_PROJECT);

    expect(service.references('src/widgets/banner/ui/banner.tsx')).toEqual([
      "src/pages/home.tsx:2:41 '~/widgets/banner'",
      'src/pages/home.tsx:3:28 LazyBanner',
      "src/pages/static.tsx:1:8 Banner",
      "src/pages/static.tsx:2:30 Banner",
      "src/pages/views.tsx:3:40 '../widgets/banner/ui/banner'",
      'src/widgets/banner/index.spec.ts:2:31 \'./index\'',
      'src/widgets/banner/index.spec.ts:3:17 default',
      "src/widgets/banner/index.ts:1:10 default",
      'src/widgets/banner/ui/banner.tsx:1:25 Banner',
    ]);
  });

  it('answers the same from a file that imports the symbol', () => {
    const service = createService(BANNER_PROJECT);

    expect(service.references('src/pages/static.tsx')).toEqual(
      service.references('src/widgets/banner/ui/banner.tsx'),
    );
  });

  it('does not duplicate named accesses TypeScript already reports', () => {
    const service = createService(BANNER_PROJECT);

    const references = service.references('src/widgets/banner/ui/banner.tsx', 1);

    expect(references.filter((reference) => reference.startsWith('src/pages/named.ts'))).toEqual([
      'src/pages/named.ts:1:79 helper',
    ]);
  });

  it('follows memo-wrapped default exports to the component', () => {
    const service = createService({
      'src/row.tsx': "import { memo } from 'react';\nconst /*|*/Row = () => null;\nexport default memo(Row);\n",
      'src/list.tsx': "import { lazy } from 'react';\nexport const LazyRow = lazy(() => import('./row'));\n",
    });

    expect(service.references('src/row.tsx')).toContain("src/list.tsx:2:42 './row'");
  });

  it('extends getReferencesAtPosition as well', () => {
    const service = createService(BANNER_PROJECT);
    const fileName = '/project/src/widgets/banner/ui/banner.tsx';

    const entries = service.plugin.getReferencesAtPosition(fileName, service.at('src/widgets/banner/ui/banner.tsx')) ?? [];

    expect(entries.map(service.describe)).toContain("src/pages/home.tsx:2:41 '~/widgets/banner'");
  });

  it('returns the native result untouched for symbols that cannot be imported', () => {
    const service = createService({
      'src/page.tsx': "function run() {\n  const /*|*/local = 1;\n  return local;\n}\nexport const lazyPage = () => import('./other');\n",
      'src/other.ts': 'export default 1;\n',
    });
    const scan = jest.spyOn(scanner, 'scanSourceFile');

    const fileName = '/project/src/page.tsx';
    const native = service.native.findReferences(fileName, service.at('src/page.tsx'));
    const result = service.plugin.findReferences(fileName, service.at('src/page.tsx'));

    expect(result).toEqual(native);
    expect(scan).not.toHaveBeenCalled();
    scan.mockRestore();
  });

  it('rescans only files whose source changed between programs', () => {
    const service = createService(BANNER_PROJECT);
    const scan = jest.spyOn(scanner, 'scanSourceFile');

    service.references('src/widgets/banner/ui/banner.tsx');
    const firstScan = scan.mock.calls.length;
    service.references('src/widgets/banner/ui/banner.tsx');
    expect(scan.mock.calls.length).toBe(firstScan);

    service.edit('src/pages/views.tsx', 'export const Views = {};\n');
    const references = service.references('src/widgets/banner/ui/banner.tsx');
    expect(scan.mock.calls.length).toBe(firstScan + 1);
    expect(references.some((reference) => reference.startsWith('src/pages/views.tsx'))).toBe(false);
    scan.mockRestore();
  });

  it('does not build log messages when tsserver logging is off', () => {
    const service = createService(BANNER_PROJECT);

    service.references('src/widgets/banner/ui/banner.tsx');

    expect(service.logger.info).not.toHaveBeenCalled();
  });

  it('honours custom matchers from the tsconfig entry', () => {
    const service = createService(
      {
        'node_modules/@acme/lazy/index.d.ts': 'export declare function lazyLoad(loader: () => Promise<unknown>): unknown;\n',
        'src/widget.tsx': 'export default function /*|*/Widget() {\n  return null;\n}\n',
        'src/app.tsx': "import { lazyLoad } from '@acme/lazy';\nconst LazyWidget = lazyLoad(() => import('./widget'));\nexport const App = () => LazyWidget;\n",
      },
      { customMatchers: [{ kind: 'named', name: 'lazyLoad', source: '@acme/lazy' }] },
    );

    expect(service.references('src/widget.tsx')).toEqual([
      "src/app.tsx:2:42 './widget'",
      'src/app.tsx:3:26 LazyWidget',
      'src/widget.tsx:1:25 Widget',
    ]);
  });

  it('includes usages of wrappers stored on objects', () => {
    const service = createService({
      'src/banner.tsx': 'export default function /*|*/Banner() {\n  return null;\n}\n',
      'src/views.tsx': [
        "import dynamic from 'next/dynamic';",
        'const Views = {',
        "  banner: dynamic(() => import('./banner')),",
        '};',
        'export const Page = () => <Views.banner />;',
      ].join('\n'),
    });

    expect(service.references('src/banner.tsx')).toEqual([
      'src/banner.tsx:1:25 Banner',
      "src/views.tsx:3:32 './banner'",
      'src/views.tsx:5:34 banner',
    ]);
  });
});

describe('ts-lazy-imports plugin robustness', () => {
  const LAZY_PROJECT = {
    'src/banner.tsx': 'export default function /*|*/Banner/*|*/() {\n  return null;\n}\n',
    'src/home.tsx': [
      "import dynamic from 'next/dynamic';",
      "const LazyBanner = dynamic(() => import('./banner'));",
      'export const Home = () => <LazyBanner />;',
    ].join('\n'),
    'src/eager.tsx': "export const eager = import('./banner');\n",
  };
  const LAZY_SITE = "src/home.tsx:2:41 './banner'";

  it('answers when the cursor sits right after the name', () => {
    const service = createService(LAZY_PROJECT);

    expect(service.references('src/banner.tsx', 1)).toEqual(service.references('src/banner.tsx', 0));
    expect(service.references('src/banner.tsx', 1)).toContain(LAZY_SITE);
  });

  it('keeps the built-in wrappers when customMatchers is not an array', () => {
    const service = createService(LAZY_PROJECT, { customMatchers: { kind: 'named' } as never }, { logging: true });

    expect(service.references('src/banner.tsx')).toContain(LAZY_SITE);
    expect(service.logger.info).toHaveBeenCalledWith('[ts-lazy-imports] ignored 1 invalid customMatchers entry');
  });

  it('uses the valid customMatchers entries and skips the rest', () => {
    const service = createService(
      {
        'node_modules/@acme/lazy/index.d.ts': 'export declare function lazyLoad(loader: () => Promise<unknown>): unknown;\n',
        'src/widget.tsx': 'export default function /*|*/Widget() {\n  return null;\n}\n',
        'src/app.tsx': "import { lazyLoad } from '@acme/lazy';\nexport const LazyWidget = lazyLoad(() => import('./widget'));\n",
      },
      {
        customMatchers: [
          null,
          'lazyLoad',
          { kind: 'named', source: '@acme/lazy' },
          { kind: 'named', name: 'lazyLoad', source: '@acme/lazy' },
        ] as never,
      },
      { logging: true },
    );

    expect(service.references('src/widget.tsx')).toContain("src/app.tsx:2:49 './widget'");
    expect(service.logger.info).toHaveBeenCalledWith('[ts-lazy-imports] ignored 3 invalid customMatchers entries');
  });

  it('keeps answering when one file cannot be scanned', () => {
    const service = createService(LAZY_PROJECT, {}, { logging: true });
    const realScan = scanner.scanSourceFile;
    const scan = jest.spyOn(scanner, 'scanSourceFile').mockImplementation((typescript, sourceFile, matchers) => {
      if (sourceFile.fileName.endsWith('/eager.tsx')) {
        throw new RangeError('Maximum call stack size exceeded');
      }
      return realScan(typescript, sourceFile, matchers);
    });

    const references = service.references('src/banner.tsx');
    scan.mockRestore();

    expect(references).toContain(LAZY_SITE);
    expect(references.some((reference) => reference.startsWith('src/eager.tsx'))).toBe(false);
    expect(service.logger.info).toHaveBeenCalledWith(
      expect.stringContaining('[ts-lazy-imports] skipped /project/src/eager.tsx: RangeError'),
    );
  });

  it('lets the previous program and checker be collected after an edit', async () => {
    setFlagsFromString('--expose-gc');
    const collectGarbage = runInNewContext('gc') as () => void;
    const WeakReference = (globalThis as unknown as { WeakRef: new <T extends object>(target: T) => { deref(): T | undefined } })
      .WeakRef;
    const service = createService(LAZY_PROJECT);

    service.references('src/banner.tsx');
    const previousProgram = new WeakReference(service.native.getProgram()!);
    const previousChecker = new WeakReference(service.native.getProgram()!.getTypeChecker());
    service.edit('src/eager.tsx', "export const eager = import('./banner');\nexport const edited = 1;\n");
    service.native.getProgram();
    await new Promise((resolve) => setImmediate(resolve));
    collectGarbage();

    expect(previousProgram.deref()).toBeUndefined();
    expect(previousChecker.deref()).toBeUndefined();
  });
});
