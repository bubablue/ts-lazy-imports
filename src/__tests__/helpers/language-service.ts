import * as ts from 'typescript';
import init = require('../../index');
import type { PluginConfig } from '../../types';

const MARKER = '/*|*/';
const ROOT = '/project';

export interface TestService {
  plugin: ts.LanguageService;
  native: ts.LanguageService;
  logger: { info: jest.Mock; loggingEnabled: jest.Mock };
  at(file: string, marker?: number): number;
  edit(file: string, content: string): void;
  references(file: string, marker?: number): string[];
  definitions(file: string, marker?: number): string[];
  describe(entry: Location): string;
}

interface Location {
  fileName: string;
  textSpan: ts.TextSpan;
}

export interface ServiceOptions {
  logging?: boolean;
}

const DEFAULT_FILES: Record<string, string> = {
  'node_modules/next/dynamic.d.ts':
    'declare const dynamic: <P = {}>(loader: () => Promise<any>, options?: object) => (props: P) => null;\nexport default dynamic;',
  'node_modules/react/index.d.ts': [
    'export function lazy<T>(factory: () => Promise<{ default: T }>): T;',
    'export function memo<T>(component: T): T;',
    'declare const React: { lazy: typeof lazy; memo: typeof memo };',
    'export default React;',
  ].join('\n'),
};

export function createService(
  files: Record<string, string>,
  config: Partial<PluginConfig> = {},
  serviceOptions: ServiceOptions = {},
): TestService {
  const contents = new Map<string, string>();
  const markers = new Map<string, number[]>();
  const versions = new Map<string, number>();

  const store = (relative: string, content: string) => {
    const fileName = `${ROOT}/${relative}`;
    const positions: number[] = [];
    let text = content;
    for (let index = text.indexOf(MARKER); index !== -1; index = text.indexOf(MARKER)) {
      positions.push(index);
      text = text.slice(0, index) + text.slice(index + MARKER.length);
    }
    contents.set(fileName, text);
    markers.set(fileName, positions);
    versions.set(fileName, (versions.get(fileName) ?? 0) + 1);
  };

  for (const [relative, content] of Object.entries({ ...DEFAULT_FILES, ...files })) {
    store(relative, content);
  }

  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    baseUrl: ROOT,
    paths: { '~/*': ['src/*'] },
  };

  const readFile = (fileName: string) => contents.get(fileName) ?? ts.sys.readFile(fileName);
  const host: ts.LanguageServiceHost = {
    getScriptFileNames: () => [...contents.keys()].filter((fileName) => !fileName.includes('/node_modules/')),
    getScriptVersion: (fileName) => String(versions.get(fileName) ?? 0),
    getScriptSnapshot: (fileName) => {
      const text = readFile(fileName);
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
    },
    getCurrentDirectory: () => ROOT,
    getCompilationSettings: () => options,
    getDefaultLibFileName: (compilerOptions) => ts.getDefaultLibFilePath(compilerOptions),
    fileExists: (fileName) => contents.has(fileName) || ts.sys.fileExists(fileName),
    readFile,
    directoryExists: (directory) =>
      [...contents.keys()].some((fileName) => fileName.startsWith(`${directory}/`)) || ts.sys.directoryExists(directory),
    getDirectories: () => [],
  };

  const native = ts.createLanguageService(host, ts.createDocumentRegistry());
  const logger = { info: jest.fn(), loggingEnabled: jest.fn().mockReturnValue(serviceOptions.logging ?? false) };
  const plugin = init({ typescript: ts }).create({
    languageService: native,
    languageServiceHost: host,
    project: { getProjectName: () => ROOT, projectService: { logger } },
    config: { name: 'ts-lazy-imports', ...config },
    serverHost: ts.sys,
  } as unknown as ts.server.PluginCreateInfo);

  const at = (file: string, marker = 0) => {
    const position = markers.get(`${ROOT}/${file}`)?.[marker];
    if (position === undefined) {
      throw new Error(`No marker ${marker} in ${file}`);
    }
    return position;
  };

  const describe = (entry: Location) => {
    const text = contents.get(entry.fileName)!;
    const before = text.slice(0, entry.textSpan.start).split('\n');
    const snippet = text.slice(entry.textSpan.start, entry.textSpan.start + entry.textSpan.length);
    return `${entry.fileName.slice(ROOT.length + 1)}:${before.length}:${before[before.length - 1].length + 1} ${snippet}`;
  };

  return {
    plugin,
    native,
    logger,
    at,
    edit: store,
    describe,
    references: (file, marker = 0) =>
      (plugin.findReferences(`${ROOT}/${file}`, at(file, marker)) ?? [])
        .flatMap((group) => group.references)
        .map(describe)
        .sort(),
    definitions: (file, marker = 0) =>
      (plugin.getDefinitionAndBoundSpan(`${ROOT}/${file}`, at(file, marker))?.definitions ?? []).map(describe),
  };
}
