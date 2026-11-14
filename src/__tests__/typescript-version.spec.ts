import * as ts from 'typescript';

const expected = process.env.EXPECTED_TYPESCRIPT;

(expected === undefined ? it.skip : it)('runs against the TypeScript version requested by the matrix', () => {
  expect(ts.version === expected || ts.version.startsWith(`${expected}.`)).toBe(true);
});
