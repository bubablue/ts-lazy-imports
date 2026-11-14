import type ts from 'typescript';
import { readCustomMatchers } from './config';
import { throughLazyWrappers, wrapperBindingKinds } from './definitions';
import { DynamicImportIndex } from './index-store';
import { createLog, describeError } from './logging';
import { definitionOf, dynamicReferenceEntries, queryAt, type DynamicReferenceQuery } from './references';
import type { PluginConfig } from './types';

interface DynamicReferences {
  query: DynamicReferenceQuery;
  entries: ts.ReferencedSymbolEntry[];
}

function init(modules: { typescript: typeof ts }): ts.server.PluginModule {
  const typescript = modules.typescript;

  function create(info: ts.server.PluginCreateInfo): ts.LanguageService {
    const languageService = info.languageService;
    const log = createLog(info);
    const config = (info.config ?? {}) as Partial<PluginConfig>;
    const { matchers, rejected } = readCustomMatchers(config.customMatchers);
    if (rejected > 0) {
      log?.(`ignored ${rejected} invalid customMatchers ${rejected === 1 ? 'entry' : 'entries'}`);
    }
    const index = new DynamicImportIndex(typescript, matchers, log);
    const bindingKinds = wrapperBindingKinds(typescript);

    const safely = <T>(label: string, fallback: T, run: () => T): T => {
      try {
        return run();
      } catch (error) {
        log?.(`${label} failed: ${describeError(error)}`);
        return fallback;
      }
    };

    const dynamicReferences = (
      fileName: string,
      position: number,
      prior: () => Iterable<ts.ReferenceEntry>,
    ): DynamicReferences | undefined => {
      const program = languageService.getProgram();
      if (program === undefined) {
        return undefined;
      }
      const query = queryAt(typescript, program, fileName, position);
      if (query === undefined) {
        return undefined;
      }
      index.sync(program);
      if (index.siteCount === 0) {
        return undefined;
      }
      const entries = dynamicReferenceEntries(typescript, index, query, prior);
      return entries.length === 0 ? undefined : { query, entries };
    };

    const proxy: ts.LanguageService = Object.create(null);
    for (const key of Object.keys(languageService) as (keyof ts.LanguageService)[]) {
      const member = languageService[key];
      (proxy as unknown as Record<string, unknown>)[key] =
        typeof member === 'function' ? (member as (...args: unknown[]) => unknown).bind(languageService) : member;
    }

    proxy.findReferences = (fileName, position) => {
      const prior = languageService.findReferences(fileName, position);
      return safely('findReferences', prior, () => {
        const found = dynamicReferences(fileName, position, () => (prior ?? []).flatMap((group) => group.references));
        if (found === undefined) {
          return prior;
        }
        if (prior !== undefined && prior.length > 0) {
          const [first, ...rest] = prior;
          return [{ ...first, references: [...first.references, ...found.entries] }, ...rest];
        }
        const definition = definitionOf(typescript, found.query);
        return definition === undefined ? prior : [{ definition, references: found.entries }];
      });
    };

    proxy.getReferencesAtPosition = (fileName, position) => {
      const prior = languageService.getReferencesAtPosition(fileName, position);
      return safely('getReferencesAtPosition', prior, () => {
        const found = dynamicReferences(fileName, position, () => prior ?? []);
        return found === undefined ? prior : [...(prior ?? []), ...found.entries];
      });
    };

    proxy.getDefinitionAndBoundSpan = (fileName, position) => {
      const prior = languageService.getDefinitionAndBoundSpan(fileName, position);
      if (prior === undefined || prior.definitions === undefined || prior.definitions.length === 0) {
        return prior;
      }
      const definitions = prior.definitions;
      return safely('getDefinitionAndBoundSpan', prior, () => {
        const loaded = throughLazyWrappers(typescript, languageService, index, bindingKinds, definitions);
        return loaded === undefined ? prior : { ...prior, definitions: loaded };
      });
    };

    proxy.getDefinitionAtPosition = (fileName, position) => {
      const prior = languageService.getDefinitionAtPosition(fileName, position);
      if (prior === undefined || prior.length === 0) {
        return prior;
      }
      return safely(
        'getDefinitionAtPosition',
        prior,
        () => throughLazyWrappers(typescript, languageService, index, bindingKinds, prior) ?? prior,
      );
    };

    log?.(`enabled for ${info.project.getProjectName()}`);
    return proxy;
  }

  return { create };
}

export = init;
