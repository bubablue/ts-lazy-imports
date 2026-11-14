import type ts from 'typescript';
import { describeError, type Log } from './logging';
import { scanSourceFile } from './scanner';
import type { CustomMatcher, ImportSite } from './types';

interface FileEntry {
  sourceFile: ts.SourceFile;
  sites: ImportSite[];
}

export interface SiteMatch {
  site: ImportSite;
  importer: ts.SourceFile;
  name: string | undefined;
}

interface SymbolMaps {
  bySymbol: Map<ts.Symbol, SiteMatch[]>;
  byModule: Map<ts.Symbol, SiteMatch[]>;
}

const NODE_MODULES = '/node_modules/';

function isProjectSource(sourceFile: ts.SourceFile): boolean {
  return !sourceFile.isDeclarationFile && !sourceFile.fileName.includes(NODE_MODULES);
}

function addMatch(map: Map<ts.Symbol, SiteMatch[]>, key: ts.Symbol | undefined, match: SiteMatch): void {
  if (key === undefined) {
    return;
  }
  const list = map.get(key);
  if (list === undefined) {
    map.set(key, [match]);
  } else if (!list.includes(match)) {
    list.push(match);
  }
}

export class DynamicImportIndex {
  private readonly files = new Map<string, FileEntry>();
  private syncedProgram = new WeakSet<ts.Program>();
  private symbolMaps = new WeakMap<ts.TypeChecker, SymbolMaps>();
  private siteTotal = 0;

  constructor(
    private readonly typescript: typeof ts,
    private readonly customMatchers: CustomMatcher[] = [],
    private readonly log?: Log,
  ) {}

  get siteCount(): number {
    return this.siteTotal;
  }

  sync(program: ts.Program): void {
    if (this.syncedProgram.has(program)) {
      return;
    }
    this.syncedProgram = new WeakSet([program]);
    this.symbolMaps = new WeakMap();

    const seen = new Set<string>();
    for (const sourceFile of program.getSourceFiles()) {
      if (!isProjectSource(sourceFile)) {
        continue;
      }
      seen.add(sourceFile.fileName);
      this.entryFor(sourceFile);
    }

    if (seen.size === this.files.size) {
      return;
    }
    for (const [fileName, entry] of this.files) {
      if (!seen.has(fileName)) {
        this.siteTotal -= entry.sites.length;
        this.files.delete(fileName);
      }
    }
  }

  wrapperSiteAt(sourceFile: ts.SourceFile, start: number): ImportSite | undefined {
    if (!isProjectSource(sourceFile)) {
      return undefined;
    }
    for (const site of this.entryFor(sourceFile).sites) {
      if (site.wrapperBinding !== undefined && site.wrapperBinding.getStart(sourceFile) === start) {
        return site;
      }
    }
    return undefined;
  }

  loadedSymbols(checker: ts.TypeChecker, site: ImportSite): ts.Symbol[] {
    const moduleSymbol = checker.getSymbolAtLocation(site.specifier);
    if (moduleSymbol === undefined) {
      return [];
    }
    const symbols: ts.Symbol[] = [];
    for (const name of site.names) {
      const targets = this.exportTargets(checker, moduleSymbol, name);
      const innermost = targets[targets.length - 1];
      if (innermost !== undefined && !symbols.includes(innermost)) {
        symbols.push(innermost);
      }
    }
    return symbols;
  }

  matchesFor(checker: ts.TypeChecker, target: ts.Symbol, targetModule: ts.Symbol | undefined): SiteMatch[] {
    let maps = this.symbolMaps.get(checker);
    if (maps === undefined) {
      maps = this.buildSymbolMaps(checker);
      this.symbolMaps.set(checker, maps);
    }
    const bySymbol = maps.bySymbol.get(target);
    const byModule = targetModule === undefined ? undefined : maps.byModule.get(targetModule);
    if (byModule === undefined) {
      return bySymbol ?? [];
    }
    return bySymbol === undefined ? byModule : [...bySymbol, ...byModule];
  }

  private entryFor(sourceFile: ts.SourceFile): FileEntry {
    const cached = this.files.get(sourceFile.fileName);
    if (cached !== undefined && cached.sourceFile === sourceFile) {
      return cached;
    }
    const entry: FileEntry = { sourceFile, sites: this.scan(sourceFile) };
    this.siteTotal += entry.sites.length - (cached?.sites.length ?? 0);
    this.files.set(sourceFile.fileName, entry);
    return entry;
  }

  private scan(sourceFile: ts.SourceFile): ImportSite[] {
    try {
      return scanSourceFile(this.typescript, sourceFile, this.customMatchers);
    } catch (error) {
      this.log?.(`skipped ${sourceFile.fileName}: ${describeError(error)}`);
      return [];
    }
  }

  private buildSymbolMaps(checker: ts.TypeChecker): SymbolMaps {
    const maps: SymbolMaps = { bySymbol: new Map(), byModule: new Map() };
    for (const { sourceFile, sites } of this.files.values()) {
      if (sites.length === 0) {
        continue;
      }
      try {
        this.addFileMatches(checker, maps, sourceFile, sites);
      } catch (error) {
        this.log?.(`could not resolve imports in ${sourceFile.fileName}: ${describeError(error)}`);
      }
    }
    return maps;
  }

  private addFileMatches(checker: ts.TypeChecker, maps: SymbolMaps, sourceFile: ts.SourceFile, sites: ImportSite[]): void {
    for (const site of sites) {
      const moduleSymbol = checker.getSymbolAtLocation(site.specifier);
      if (moduleSymbol === undefined) {
        continue;
      }
      for (const name of site.names) {
        const match: SiteMatch = { site, importer: sourceFile, name };
        for (const symbol of this.exportTargets(checker, moduleSymbol, name)) {
          addMatch(maps.bySymbol, symbol, match);
        }
      }
      if (site.all) {
        const match: SiteMatch = { site, importer: sourceFile, name: undefined };
        addMatch(maps.byModule, moduleSymbol, match);
        for (const symbol of this.exportTargets(checker, moduleSymbol, 'default')) {
          addMatch(maps.bySymbol, symbol, match);
        }
      }
    }
  }

  private exportTargets(checker: ts.TypeChecker, moduleSymbol: ts.Symbol, name: string): ts.Symbol[] {
    const exported = checker.tryGetMemberInModuleExports(name, moduleSymbol);
    if (exported === undefined) {
      return [];
    }
    const resolved = canonicalSymbol(this.typescript, checker, exported);
    const declaration = resolved.declarations?.[0];
    if (declaration === undefined || !this.typescript.isExportAssignment(declaration)) {
      return [resolved];
    }
    const identifier = unwrapIdentifier(this.typescript, declaration.expression);
    const inner = identifier === undefined ? undefined : checker.getSymbolAtLocation(identifier);
    return inner === undefined ? [resolved] : [resolved, canonicalSymbol(this.typescript, checker, inner)];
  }
}

export function canonicalSymbol(typescript: typeof ts, checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  const target = symbol.flags & typescript.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  return checker.getExportSymbolOfSymbol(target);
}

function unwrapIdentifier(typescript: typeof ts, node: ts.Expression): ts.Identifier | undefined {
  if (typescript.isIdentifier(node)) {
    return node;
  }
  if (
    typescript.isParenthesizedExpression(node) ||
    typescript.isAsExpression(node) ||
    typescript.isSatisfiesExpression(node) ||
    typescript.isNonNullExpression(node)
  ) {
    return unwrapIdentifier(typescript, node.expression);
  }
  if (typescript.isCallExpression(node)) {
    for (const argument of node.arguments) {
      const found = unwrapIdentifier(typescript, argument);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}
