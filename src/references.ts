import type ts from 'typescript';
import { canonicalSymbol, type DynamicImportIndex, type SiteMatch } from './index-store';

function nameAt(typescript: typeof ts, sourceFile: ts.SourceFile, position: number): ts.Node | undefined {
  let current: ts.Node = sourceFile;
  for (;;) {
    let next: ts.Node | undefined;
    typescript.forEachChild(current, (child) => {
      if (child.pos <= position && position < child.end) {
        next = child;
        return true;
      }
      return undefined;
    });
    if (next === undefined) {
      const isName = typescript.isIdentifier(current) || current.kind === typescript.SyntaxKind.DefaultKeyword;
      return isName && current.getStart(sourceFile) <= position ? current : undefined;
    }
    current = next;
  }
}

function touchingName(typescript: typeof ts, sourceFile: ts.SourceFile, position: number): ts.Node | undefined {
  return nameAt(typescript, sourceFile, position) ?? (position > 0 ? nameAt(typescript, sourceFile, position - 1) : undefined);
}

function isModuleLevel(typescript: typeof ts, declaration: ts.Node): boolean {
  let current = declaration.parent;
  while (typescript.isVariableDeclarationList(current) || typescript.isVariableStatement(current)) {
    current = current.parent;
  }
  return current !== undefined && typescript.isSourceFile(current);
}

export interface DynamicReferenceQuery {
  checker: ts.TypeChecker;
  target: ts.Symbol;
  targetModule: ts.Symbol | undefined;
}

export function queryAt(
  typescript: typeof ts,
  program: ts.Program,
  fileName: string,
  position: number,
): DynamicReferenceQuery | undefined {
  const sourceFile = program.getSourceFile(fileName);
  if (sourceFile === undefined) {
    return undefined;
  }
  const node = touchingName(typescript, sourceFile, position);
  if (node === undefined) {
    return undefined;
  }
  const checker = program.getTypeChecker();
  let symbol: ts.Symbol | undefined;
  if (node.kind === typescript.SyntaxKind.DefaultKeyword) {
    const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
    symbol = moduleSymbol === undefined ? undefined : checker.tryGetMemberInModuleExports('default', moduleSymbol);
  } else {
    symbol = checker.getSymbolAtLocation(node);
  }
  if (symbol === undefined) {
    return undefined;
  }
  const target = canonicalSymbol(typescript, checker, symbol);
  const declaration = target.declarations?.[0];
  if (declaration === undefined || !isModuleLevel(typescript, declaration)) {
    return undefined;
  }
  return { checker, target, targetModule: checker.getSymbolAtLocation(declaration.getSourceFile()) };
}

function usageSpans(
  typescript: typeof ts,
  checker: ts.TypeChecker,
  importer: ts.SourceFile,
  binding: ts.Identifier,
): ts.TextSpan[] {
  const bindingSymbol = checker.getSymbolAtLocation(binding);
  if (bindingSymbol === undefined) {
    return [];
  }
  const text = binding.text;
  const isBindingUsage = (node: ts.Identifier): boolean => {
    const symbol = checker.getSymbolAtLocation(node);
    return symbol !== undefined && (symbol === bindingSymbol || checker.getRootSymbols(symbol).includes(bindingSymbol));
  };
  const spans: ts.TextSpan[] = [];
  const visit = (node: ts.Node): void => {
    if (typescript.isIdentifier(node)) {
      if (node !== binding && node.text === text && isBindingUsage(node)) {
        const start = node.getStart(importer);
        spans.push(typescript.createTextSpan(start, node.getEnd() - start));
      }
      return;
    }
    typescript.forEachChild(node, visit);
  };
  visit(importer);
  return spans;
}

function spansFor(typescript: typeof ts, checker: ts.TypeChecker, match: SiteMatch): ts.TextSpan[] {
  const { site, importer, name } = match;
  if (name !== undefined && name !== 'default' && site.accesses.length > 0) {
    const spans: ts.TextSpan[] = [];
    for (const access of site.accesses) {
      if (access.name === name) {
        spans.push(typescript.createTextSpan(access.start, access.length));
      }
    }
    if (spans.length > 0) {
      return spans;
    }
  }
  const start = site.specifier.getStart(importer);
  const specifierSpan = typescript.createTextSpan(start, site.specifier.getEnd() - start);
  return site.wrapperBinding === undefined
    ? [specifierSpan]
    : [specifierSpan, ...usageSpans(typescript, checker, importer, site.wrapperBinding)];
}

export function dynamicReferenceEntries(
  typescript: typeof ts,
  index: DynamicImportIndex,
  query: DynamicReferenceQuery,
  prior: () => Iterable<ts.ReferenceEntry>,
): ts.ReferencedSymbolEntry[] {
  const matches = index.matchesFor(query.checker, query.target, query.targetModule);
  if (matches.length === 0) {
    return [];
  }
  const known = new Set<string>();
  for (const reference of prior()) {
    known.add(`${reference.fileName}:${reference.textSpan.start}`);
  }
  const entries: ts.ReferencedSymbolEntry[] = [];
  const emitted = new Set<string>();
  for (const match of matches) {
    const fileName = match.importer.fileName;
    for (const textSpan of spansFor(typescript, query.checker, match)) {
      const key = `${fileName}:${textSpan.start}`;
      if (known.has(key) || emitted.has(key)) {
        continue;
      }
      emitted.add(key);
      entries.push({ fileName, textSpan, isWriteAccess: false, isDefinition: false });
    }
  }
  return entries;
}

export function definitionOf(
  typescript: typeof ts,
  query: DynamicReferenceQuery,
): ts.ReferencedSymbolDefinitionInfo | undefined {
  const declaration = query.target.declarations?.[0];
  if (declaration === undefined) {
    return undefined;
  }
  const named = declaration as ts.Node & { name?: ts.Node };
  const anchor = named.name ?? declaration;
  const sourceFile = declaration.getSourceFile();
  const start = anchor.getStart(sourceFile);
  return {
    fileName: sourceFile.fileName,
    textSpan: typescript.createTextSpan(start, anchor.getEnd() - start),
    kind: typescript.ScriptElementKind.unknown,
    name: query.target.name,
    containerKind: typescript.ScriptElementKind.unknown,
    containerName: '',
    displayParts: [],
  };
}
