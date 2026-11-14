import type ts from 'typescript';
import type { CustomMatcher, ImportSite, NameAccess } from './types';

export const DYNAMIC_IMPORT_HINT = /\bimport\s*\(/;

const BUILTIN_MATCHERS: CustomMatcher[] = [
  { kind: 'named', name: 'lazy', source: 'react' },
  { kind: 'member', name: 'lazy', source: 'react' },
  { kind: 'default', source: 'next/dynamic' },
  { kind: 'named', name: 'default', source: 'next/dynamic' },
  { kind: 'default', source: '@loadable/component' },
  { kind: 'named', name: 'loadable', source: '@loadable/component' },
];

interface WrapperTable {
  callees: Set<string>;
  namespaces: Map<string, Set<string>>;
}

function wrapperTable(typescript: typeof ts, sourceFile: ts.SourceFile, matchers: CustomMatcher[]): WrapperTable {
  const table: WrapperTable = { callees: new Set(), namespaces: new Map() };
  for (const statement of sourceFile.statements) {
    if (
      !typescript.isImportDeclaration(statement) ||
      statement.importClause === undefined ||
      !typescript.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }
    const source = statement.moduleSpecifier.text;
    const { name: defaultName, namedBindings } = statement.importClause;
    for (const matcher of matchers) {
      if (matcher.source !== source) {
        continue;
      }
      if (matcher.kind === 'default' && defaultName !== undefined) {
        table.callees.add(defaultName.text);
      } else if (matcher.kind === 'member' && matcher.name !== undefined) {
        const namespaceName =
          namedBindings !== undefined && typescript.isNamespaceImport(namedBindings)
            ? namedBindings.name.text
            : defaultName?.text;
        if (namespaceName !== undefined) {
          const members = table.namespaces.get(namespaceName) ?? new Set<string>();
          members.add(matcher.name);
          table.namespaces.set(namespaceName, members);
        }
      } else if (
        matcher.kind === 'named' &&
        namedBindings !== undefined &&
        typescript.isNamedImports(namedBindings)
      ) {
        for (const element of namedBindings.elements) {
          if ((element.propertyName ?? element.name).text === matcher.name) {
            table.callees.add(element.name.text);
          }
        }
      }
    }
  }
  return table;
}

function isWrapperCallee(typescript: typeof ts, callee: ts.Expression, table: WrapperTable): boolean {
  if (typescript.isIdentifier(callee)) {
    return table.callees.has(callee.text);
  }
  return (
    typescript.isPropertyAccessExpression(callee) &&
    typescript.isIdentifier(callee.expression) &&
    table.namespaces.get(callee.expression.text)?.has(callee.name.text) === true
  );
}

interface Consumption {
  names: string[];
  all: boolean;
  accesses: NameAccess[];
}

function addAccess(consumption: Consumption, name: string, node: ts.Node, sourceFile: ts.SourceFile): void {
  consumption.names.push(name);
  const start = node.getStart(sourceFile);
  consumption.accesses.push({ name, start, length: node.getEnd() - start });
}

function addMemberAccess(
  typescript: typeof ts,
  consumption: Consumption,
  parent: ts.Node,
  object: ts.Node,
  sourceFile: ts.SourceFile,
): boolean {
  if (typescript.isPropertyAccessExpression(parent) && parent.expression === object) {
    addAccess(consumption, parent.name.text, parent.name, sourceFile);
    return true;
  }
  if (
    typescript.isElementAccessExpression(parent) &&
    parent.expression === object &&
    typescript.isStringLiteralLike(parent.argumentExpression)
  ) {
    addAccess(consumption, parent.argumentExpression.text, parent.argumentExpression, sourceFile);
    return true;
  }
  return false;
}

function addBindingPattern(
  typescript: typeof ts,
  consumption: Consumption,
  pattern: ts.ObjectBindingPattern,
  sourceFile: ts.SourceFile,
): void {
  for (const element of pattern.elements) {
    const key = element.propertyName ?? element.name;
    if (element.dotDotDotToken !== undefined || !(typescript.isIdentifier(key) || typescript.isStringLiteralLike(key))) {
      consumption.all = true;
    } else {
      addAccess(consumption, key.text, key, sourceFile);
    }
  }
}

function addIdentifierUsage(
  typescript: typeof ts,
  consumption: Consumption,
  name: ts.Identifier,
  scope: ts.Node,
  sourceFile: ts.SourceFile,
): void {
  const text = name.text;
  const visit = (node: ts.Node): void => {
    if (typescript.isIdentifier(node)) {
      if (node === name || node.text !== text) {
        return;
      }
      const parent = node.parent;
      if (addMemberAccess(typescript, consumption, parent, node, sourceFile)) {
        return;
      }
      if (typescript.isVariableDeclaration(parent) && parent.initializer === node && typescript.isObjectBindingPattern(parent.name)) {
        addBindingPattern(typescript, consumption, parent.name, sourceFile);
        return;
      }
      if (
        (typescript.isPropertyAccessExpression(parent) && parent.name === node) ||
        (typescript.isPropertyAssignment(parent) && parent.name === node) ||
        typescript.isJsxAttribute(parent)
      ) {
        return;
      }
      consumption.all = true;
      return;
    }
    typescript.forEachChild(node, visit);
  };
  visit(scope);
}

function enclosingScope(typescript: typeof ts, node: ts.Node): ts.Node {
  let current = node.parent;
  while (!typescript.isBlock(current) && !typescript.isSourceFile(current) && !typescript.isFunctionLike(current)) {
    current = current.parent;
  }
  return current;
}

function addCallbackUsage(
  typescript: typeof ts,
  consumption: Consumption,
  callback: ts.Expression | undefined,
  sourceFile: ts.SourceFile,
): void {
  if (callback === undefined || !(typescript.isArrowFunction(callback) || typescript.isFunctionExpression(callback))) {
    consumption.all = true;
    return;
  }
  const param = callback.parameters[0]?.name;
  if (param !== undefined && typescript.isObjectBindingPattern(param)) {
    addBindingPattern(typescript, consumption, param, sourceFile);
  } else if (param !== undefined && typescript.isIdentifier(param)) {
    addIdentifierUsage(typescript, consumption, param, callback.body, sourceFile);
  } else {
    consumption.all = true;
  }
}

function thenCallOf(typescript: typeof ts, call: ts.CallExpression): ts.CallExpression | undefined {
  const access = call.parent;
  if (!typescript.isPropertyAccessExpression(access) || access.expression !== call || access.name.text !== 'then') {
    return undefined;
  }
  const outer = access.parent;
  return typescript.isCallExpression(outer) && outer.expression === access ? outer : undefined;
}

function climbTransparent(typescript: typeof ts, node: ts.Expression): ts.Expression {
  let current = node;
  for (;;) {
    const parent = current.parent;
    if (
      typescript.isAwaitExpression(parent) ||
      typescript.isParenthesizedExpression(parent) ||
      typescript.isAsExpression(parent) ||
      typescript.isSatisfiesExpression(parent) ||
      typescript.isNonNullExpression(parent)
    ) {
      current = parent;
    } else {
      return current;
    }
  }
}

function findWrapperCall(typescript: typeof ts, node: ts.Node, table: WrapperTable): ts.CallExpression | undefined {
  if (table.callees.size === 0 && table.namespaces.size === 0) {
    return undefined;
  }
  let current = node.parent;
  while (!typescript.isSourceFile(current) && !typescript.isFunctionLike(current)) {
    current = current.parent;
  }
  if (!(typescript.isArrowFunction(current) || typescript.isFunctionExpression(current))) {
    return undefined;
  }
  const call = current.parent;
  return typescript.isCallExpression(call) &&
    call.arguments.includes(current) &&
    isWrapperCallee(typescript, call.expression, table)
    ? call
    : undefined;
}

function wrapperBindingOf(typescript: typeof ts, call: ts.CallExpression): ts.Identifier | undefined {
  const declaration = climbTransparent(typescript, call).parent;
  return (typescript.isVariableDeclaration(declaration) || typescript.isPropertyAssignment(declaration)) &&
    typescript.isIdentifier(declaration.name)
    ? declaration.name
    : undefined;
}

function consumeFromParent(
  typescript: typeof ts,
  consumption: Consumption,
  outer: ts.Expression,
  sourceFile: ts.SourceFile,
): boolean {
  const parent = outer.parent;
  if (addMemberAccess(typescript, consumption, parent, outer, sourceFile)) {
    return true;
  }
  if (!typescript.isVariableDeclaration(parent) || parent.initializer !== outer) {
    return false;
  }
  if (typescript.isObjectBindingPattern(parent.name)) {
    addBindingPattern(typescript, consumption, parent.name, sourceFile);
  } else if (typescript.isIdentifier(parent.name)) {
    addIdentifierUsage(typescript, consumption, parent.name, enclosingScope(typescript, parent), sourceFile);
  } else {
    consumption.all = true;
  }
  return true;
}

function analyzeImportCall(
  typescript: typeof ts,
  call: ts.CallExpression,
  specifier: ts.StringLiteralLike,
  table: WrapperTable,
  sourceFile: ts.SourceFile,
): ImportSite {
  const consumption: Consumption = { names: [], all: false, accesses: [] };
  const thenCall = thenCallOf(typescript, call);
  if (thenCall !== undefined) {
    addCallbackUsage(typescript, consumption, thenCall.arguments[0], sourceFile);
  }

  const outer = climbTransparent(typescript, thenCall ?? call);
  const wrapper = findWrapperCall(typescript, outer, table);
  if (thenCall === undefined && !consumeFromParent(typescript, consumption, outer, sourceFile) && wrapper === undefined) {
    consumption.all = true;
  }

  if (wrapper !== undefined && consumption.names.length === 0) {
    consumption.names.push('default');
    consumption.all = false;
  }

  return {
    specifier,
    names: consumption.names.length > 1 ? [...new Set(consumption.names)] : consumption.names,
    all: consumption.all,
    accesses: wrapper === undefined ? consumption.accesses : [],
    wrapperBinding: wrapper === undefined ? undefined : wrapperBindingOf(typescript, wrapper),
  };
}

export function scanSourceFile(
  typescript: typeof ts,
  sourceFile: ts.SourceFile,
  customMatchers: CustomMatcher[] = [],
): ImportSite[] {
  if (!DYNAMIC_IMPORT_HINT.test(sourceFile.text)) {
    return [];
  }

  const table = wrapperTable(
    typescript,
    sourceFile,
    customMatchers.length === 0 ? BUILTIN_MATCHERS : [...BUILTIN_MATCHERS, ...customMatchers],
  );
  const sites: ImportSite[] = [];
  const visit = (node: ts.Node): void => {
    if (typescript.isCallExpression(node) && node.expression.kind === typescript.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0];
      if (argument !== undefined && typescript.isStringLiteralLike(argument)) {
        sites.push(analyzeImportCall(typescript, node, argument, table, sourceFile));
      }
    }
    typescript.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sites;
}
