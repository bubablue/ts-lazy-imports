import type ts from 'typescript';
import type { DynamicImportIndex } from './index-store';

export function wrapperBindingKinds(typescript: typeof ts): ReadonlySet<string> {
  const kinds = typescript.ScriptElementKind;
  return new Set<string>([
    kinds.constElement,
    kinds.letElement,
    kinds.variableElement,
    kinds.localVariableElement,
    kinds.memberVariableElement,
  ]);
}

function declarationDefinitions(
  typescript: typeof ts,
  languageService: ts.LanguageService,
  symbol: ts.Symbol,
): ts.DefinitionInfo[] {
  const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0];
  if (declaration === undefined) {
    return [];
  }
  const sourceFile = declaration.getSourceFile();
  const name = typescript.getNameOfDeclaration(declaration);
  const anchor = name ?? declaration;
  const start = anchor.getStart(sourceFile);
  if (name !== undefined) {
    const own = (languageService.getDefinitionAtPosition(sourceFile.fileName, start) ?? []).filter(
      (definition) => definition.fileName === sourceFile.fileName && definition.textSpan.start === start,
    );
    if (own.length > 0) {
      return own;
    }
  }
  const declarationStart = declaration.getStart(sourceFile);
  return [
    {
      fileName: sourceFile.fileName,
      textSpan: typescript.createTextSpan(start, anchor.getEnd() - start),
      contextSpan: typescript.createTextSpan(declarationStart, declaration.getEnd() - declarationStart),
      kind: typescript.ScriptElementKind.unknown,
      name: symbol.name,
      containerKind: typescript.ScriptElementKind.unknown,
      containerName: '',
    },
  ];
}

export function throughLazyWrappers(
  typescript: typeof ts,
  languageService: ts.LanguageService,
  index: DynamicImportIndex,
  bindingKinds: ReadonlySet<string>,
  definitions: readonly ts.DefinitionInfo[],
): ts.DefinitionInfo[] | undefined {
  let program: ts.Program | undefined;
  let changed = false;
  const result: ts.DefinitionInfo[] = [];
  const locations = new Set<string>();
  const add = (definition: ts.DefinitionInfo): void => {
    const location = `${definition.fileName}:${definition.textSpan.start}`;
    if (!locations.has(location)) {
      locations.add(location);
      result.push(definition);
    }
  };
  for (const definition of definitions) {
    if (!bindingKinds.has(definition.kind)) {
      add(definition);
      continue;
    }
    program ??= languageService.getProgram();
    const sourceFile = program?.getSourceFile(definition.fileName);
    const site = sourceFile === undefined ? undefined : index.wrapperSiteAt(sourceFile, definition.textSpan.start);
    const loaded =
      site === undefined || program === undefined
        ? []
        : index
            .loadedSymbols(program.getTypeChecker(), site)
            .flatMap((symbol) => declarationDefinitions(typescript, languageService, symbol));
    if (loaded.length === 0) {
      add(definition);
    } else {
      changed = true;
      loaded.forEach(add);
    }
  }
  return changed ? result : undefined;
}
