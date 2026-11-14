import type { CustomMatcher } from './types';

const MATCHER_KINDS: ReadonlySet<string> = new Set(['named', 'default', 'member']);

export interface MatcherConfig {
  matchers: CustomMatcher[];
  rejected: number;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function toMatcher(value: unknown): CustomMatcher | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { kind, name, source } = value as Record<string, unknown>;
  if (!isNonEmptyString(source) || typeof kind !== 'string' || !MATCHER_KINDS.has(kind)) {
    return undefined;
  }
  if (kind === 'default') {
    return { kind, source };
  }
  return isNonEmptyString(name) ? { kind: kind as CustomMatcher['kind'], name, source } : undefined;
}

export function readCustomMatchers(raw: unknown): MatcherConfig {
  if (raw === undefined || raw === null) {
    return { matchers: [], rejected: 0 };
  }
  if (!Array.isArray(raw)) {
    return { matchers: [], rejected: 1 };
  }
  const matchers: CustomMatcher[] = [];
  for (const entry of raw) {
    const matcher = toMatcher(entry);
    if (matcher !== undefined) {
      matchers.push(matcher);
    }
  }
  return { matchers, rejected: raw.length - matchers.length };
}
