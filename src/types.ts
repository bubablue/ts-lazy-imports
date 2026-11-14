import type ts from 'typescript';

export interface CustomMatcher {
  kind: 'named' | 'default' | 'member';
  name?: string;
  source: string;
}

export interface PluginConfig {
  name: string;
  customMatchers?: CustomMatcher[];
}

export interface NameAccess {
  name: string;
  start: number;
  length: number;
}

export interface ImportSite {
  specifier: ts.StringLiteralLike;
  names: string[];
  all: boolean;
  accesses: NameAccess[];
  wrapperBinding?: ts.Identifier;
}
