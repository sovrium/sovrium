/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Scope-detection tests for the `@packaging` binary build gate.
 *
 * These exist because the gate's whole value rests on ONE judgement — "will this
 * Playwright invocation run a packaging spec?" — and both wrong answers are
 * costly: a false negative reinstates the `Compiled binary not found` hard throw
 * the gate was written to remove, a false positive taxes every narrow E2E run
 * with a binary build. Playwright's `FullConfig` does not expose positional
 * filters, so the answer comes from argv parsing, which is exactly the kind of
 * thing that must be asserted rather than assumed.
 *
 * Every argv below is a REAL invocation shape from this repo: `package.json`'s
 * test scripts, `scripts/quality/check-quality.ts`'s smart-E2E selection, and the
 * `bun test:e2e -- <file>` form the agent guidance prescribes.
 */

import { describe, expect, test } from 'bun:test'
import { PACKAGING_SPEC_DIR, packagingSpecsInScope, parsePositionalFilters } from './ensure-binary'

/** Playwright's argv always leads with the runtime and the CLI entry point. */
const argv = (...rest: readonly string[]): readonly string[] => [
  '/usr/bin/node',
  '/repo/node_modules/.bin/playwright',
  'test',
  ...rest,
]

describe('parsePositionalFilters', () => {
  test('returns nothing for a bare full-suite run', () => {
    expect(parsePositionalFilters(argv())).toEqual([])
  })

  test('ignores an equals-form flag value (package.json test:e2e:regression)', () => {
    expect(parsePositionalFilters(argv('--grep=@regression'))).toEqual([])
  })

  test('ignores a separated flag value (check-quality.ts smart-E2E)', () => {
    // `'--grep', '@regression'` is passed as two array entries by check-quality.ts.
    expect(parsePositionalFilters(argv('--grep', '@regression', '--reporter=dot,json'))).toEqual([])
  })

  test('extracts spec paths passed alongside flags', () => {
    const parsed = parsePositionalFilters(
      argv('--grep', '@regression', '--reporter=dot,json', 'specs/tables/formula-field.spec.ts')
    )
    expect(parsed).toEqual(['specs/tables/formula-field.spec.ts'])
  })

  test('does not mistake a value-taking flag argument for a path', () => {
    // `--config playwright.config.ts` ends in `.ts` and would pass the shape
    // heuristic; the flag list is what stops it.
    expect(parsePositionalFilters(argv('--config', 'playwright.config.ts'))).toEqual([])
  })

  test('rejects non-path-shaped leftovers', () => {
    // If a value-taking flag ever falls out of the list, the shape check is the
    // second line of defence: none of these is a plausible spec filter.
    expect(parsePositionalFilters(argv('--unknown-opt', 'chromium', '--workers', '4'))).toEqual([])
  })
})

describe('packagingSpecsInScope', () => {
  test('a bare run is in scope', () => {
    expect(packagingSpecsInScope(argv()).inScope).toBe(true)
  })

  test('bun test:e2e:regression is in scope — the bug this gate fixes', () => {
    // The six packaging specs carry @regression, so `--grep='@regression'`
    // selects them and the binary must exist before the run.
    expect(packagingSpecsInScope(argv('--grep=@regression')).inScope).toBe(true)
  })

  test('bun test:e2e:packaging is in scope', () => {
    expect(packagingSpecsInScope(argv('--grep=@packaging')).inScope).toBe(true)
  })

  test('a narrow run on an unrelated spec is NOT in scope', () => {
    const decision = packagingSpecsInScope(
      argv('--grep', '@regression', 'specs/tables/formula-field.spec.ts')
    )
    expect(decision.inScope).toBe(false)
    expect(decision.reason).toContain('no @packaging spec')
  })

  test('a smart-E2E selection of several unrelated specs is NOT in scope', () => {
    const decision = packagingSpecsInScope(
      argv(
        '--grep',
        '@regression',
        '--reporter=dot,json',
        'specs/tables/formula-field.spec.ts',
        'specs/theming/dark-mode.spec.ts'
      )
    )
    expect(decision.inScope).toBe(false)
  })

  test('a narrow run that names a packaging spec IS in scope', () => {
    const decision = packagingSpecsInScope(argv(`${PACKAGING_SPEC_DIR}/cli-command-parity.spec.ts`))
    expect(decision.inScope).toBe(true)
    expect(decision.reason).toContain('cli-command-parity.spec.ts')
  })

  test('a directory-level filter on the packaging tier IS in scope', () => {
    expect(packagingSpecsInScope(argv(PACKAGING_SPEC_DIR)).inScope).toBe(true)
  })

  test('a mixed selection containing one packaging spec IS in scope', () => {
    const decision = packagingSpecsInScope(
      argv('specs/tables/formula-field.spec.ts', `${PACKAGING_SPEC_DIR}/runtime-integrity.spec.ts`)
    )
    expect(decision.inScope).toBe(true)
  })

  test('a glob-style regex positional IS in scope — the fail-safe direction', () => {
    const decision = packagingSpecsInScope(argv('specs/.*packaging.*'))
    expect(decision.inScope).toBe(true)
    expect(decision.reason).toContain('regex')
  })

  test('an alternation positional IS in scope rather than silently narrowing out', () => {
    const decision = packagingSpecsInScope(argv('specs/(tables|theming)/formula-field.spec.ts'))
    expect(decision.inScope).toBe(true)
    expect(decision.reason).toContain('regex')
  })

  test('a literal path keeps its dots and still narrows out', () => {
    // Guards the one thing that would silently disable the gate: letting `.`
    // into REGEX_METACHARACTERS makes every real filter look like a regex.
    const decision = packagingSpecsInScope(argv('specs/tables/formula-field.spec.ts'))
    expect(decision.inScope).toBe(false)
  })

  test('a catastrophic-backtracking positional answers promptly', () => {
    // The positional is matched as text: `new RegExp('(a+)+b')` would backtrack here.
    const started = performance.now()
    expect(packagingSpecsInScope(argv('specs/(a+)+b.spec.ts')).inScope).toBe(true)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  test('a `./`-prefixed filter still matches', () => {
    expect(
      packagingSpecsInScope(argv(`./${PACKAGING_SPEC_DIR}/themed-css-pipeline.spec.ts`)).inScope
    ).toBe(true)
  })
})
