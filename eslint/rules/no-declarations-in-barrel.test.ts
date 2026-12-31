/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import { PINNED, isBarrelPassThrough } from '../layout-policy'
import rule, {
  EXEMPT_BARRELS,
  describeStatement,
  isExemptBarrel,
} from './no-declarations-in-barrel'

/**
 * Behavioural contract for `sovrium/no-declarations-in-barrel`.
 *
 * The NEGATIVE half is the load-bearing one, as usual. A barrel legitimately
 * carries imports, `export * from`, `export { a, b } from`, `export type { T }
 * from` and a licence header — five shapes, and a rule that flagged any of them
 * would be unusable in a repository where every file opens with a copyright
 * comment.
 *
 * Two mechanical notes, both the reason silence assertions pass vacuously when
 * they are missing. The config carries an explicit `files` glob, because flat
 * config matches only JavaScript extensions by default and a `.ts` filename
 * otherwise lints NOTHING. And it carries the TypeScript parser, because
 * espree rejects `export type { T } from './t'` and every TS-only fixture here
 * would be a parse error dressed as a passing test.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-declarations-in-barrel': rule } } },
    rules: { 'sovrium/no-declarations-in-barrel': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (
  source: string,
  filename = 'src/domain/models/app/tables/index.ts'
): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, filename)
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const count = (source: string, filename?: string): number => lint(source, filename).length

describe('what a barrel may hold', () => {
  test('an import is silent', () => {
    expect(count(`import { a } from './a'\nexport { a }`)).toBe(1) // the `export { a }` half only
  })

  test('a star re-export is silent', () => {
    expect(count(`export * from './a'\nexport * from './b'`)).toBe(0)
  })

  test('a named re-export with a source is silent', () => {
    expect(count(`export { a, b } from './a'`)).toBe(0)
  })

  test('a type-only re-export is silent — it carries a source like any other', () => {
    expect(count(`export type { A } from './a'`)).toBe(0)
  })

  test('a licence header and comments are silent', () => {
    // Neither parser reports a comment as a statement, which is what keeps a
    // documented barrel legal. Asserted rather than assumed: every file in this
    // repository opens with a copyright block, so a rule that counted comments
    // would report all 190 barrels and be turned off the same day.
    expect(count(`/**\n * Copyright\n */\n\n// a note\nexport * from './a'`)).toBe(0)
  })
})

describe('what a barrel may not hold', () => {
  test('flags a const declaration', () => {
    const messages = lint(`export const Schema = 1`)
    expect(messages).toHaveLength(1)
    expect(messages[0]?.messageId).toBe('declaresInBarrel')
    expect(messages[0]?.message).toContain('declares `const`')
  })

  test('flags a function, a class, an interface, a type alias and an enum', () => {
    expect(count(`function f() {}`)).toBe(1)
    expect(count(`class C {}`)).toBe(1)
    expect(count(`interface I { a: string }`)).toBe(1)
    expect(count(`type T = string`)).toBe(1)
    expect(count(`enum E { A }`)).toBe(1)
  })

  test('flags `export { x }` with no `from` — it reads like a re-export and is not one', () => {
    // The binding has to be imported or declared first, so either the
    // declaration is in the file or the import is; `export { x } from './x'` is
    // both shorter and findable.
    expect(count(`import { x } from './x'\nexport { x }`)).toBe(1)
  })

  test('flags a default export', () => {
    expect(lint(`export default { a: 1 }`)[0]?.message).toContain('default export')
  })

  test('flags a bare expression — a side effect every importer of the directory pays', () => {
    expect(lint(`console.log('hi')`)[0]?.message).toContain('module scope')
  })

  test('reports EVERY offending statement, not just the first', () => {
    // One report per line is what makes the baseline drainable a file at a
    // time; a single per-file report would freeze the whole file behind one
    // suppression entry.
    expect(count(`const a = 1\nconst b = 2\nconst c = 3`)).toBe(3)
  })
})

describe('the pinned composition roots', () => {
  test('are derived from PINNED, not typed out', () => {
    // Asserted as a DERIVATION rather than as a literal list. What must hold is
    // that this set is exactly PINNED's index-spelled members and never a
    // hand-copy of them.
    expect([...EXEMPT_BARRELS].sort()).toEqual(
      PINNED.map((pin) => pin.path)
        .filter((path) => /(?:^|\/)index\.tsx?$/.test(path))
        .sort()
    )
  })

  test('every exempt barrel carries a written reason', () => {
    // The derivation above says WHICH files are exempt; this says the exemption
    // is accountable. An entry whose `reason` is blank exempts a file for no
    // recorded cause, which is how a pin list stops being reviewable.
    const unreasoned = PINNED.filter(
      (pin) => EXEMPT_BARRELS.includes(pin.path) && pin.reason.trim().length < 10
    )
    expect(unreasoned).toEqual([])
  })

  test('src/index.ts may declare — it is the Live composition root', () => {
    expect(count(`const server = 1\nexport { server }`, 'src/index.ts')).toBe(0)
  })

  test('src/cli/index.ts may declare — it is the argv entry point', () => {
    expect(count(`const argv = process.argv`, 'src/cli/index.ts')).toBe(0)
  })

  test('an absolute path to a pinned root is still exempt', () => {
    // ESLint hands a rule an ABSOLUTE filename in a real `eslint .` run and
    // whatever was passed under `linter.verify`, so the exemption has to
    // survive both or it holds only in the tests. The path is built from the
    // real cwd rather than typed out: flat config matches `files` against the
    // path relative to the base path, and an absolute path OUTSIDE the
    // repository is reported as "ignored because outside base path" — a
    // non-fatal message that would make this assertion fail for a reason that
    // has nothing to do with the exemption.
    expect(count(`const a = 1`, `${process.cwd()}/src/index.ts`)).toBe(0)
  })

  test('a DIFFERENT index.ts is not exempt by sharing a basename', () => {
    expect(count(`const a = 1`, 'src/domain/errors/index.ts')).toBe(1)
  })
})

describe('the shared predicate', () => {
  test('is the one `Layout Drift` calls — the two gates cannot disagree', () => {
    expect(isBarrelPassThrough({ type: 'ImportDeclaration' })).toBe(true)
    expect(isBarrelPassThrough({ type: 'ExportAllDeclaration', source: { value: './a' } })).toBe(
      true
    )
    expect(isBarrelPassThrough({ type: 'ExportNamedDeclaration', source: { value: './a' } })).toBe(
      true
    )
    expect(isBarrelPassThrough({ type: 'ExportNamedDeclaration' })).toBe(false)
    expect(isBarrelPassThrough({ type: 'VariableDeclaration' })).toBe(false)
  })

  test('describeStatement names the kind rather than restating the rule', () => {
    expect(describeStatement({ type: 'VariableDeclaration', kind: 'let' })).toBe('declares `let`')
    expect(describeStatement({ type: 'SomethingNew' })).toContain('SomethingNew')
  })

  test('isExemptBarrel is exact on the path, not on the basename', () => {
    expect(isExemptBarrel('src/index.ts')).toBe(true)
    expect(isExemptBarrel('scripts/lib/index.ts')).toBe(false)
  })
})
