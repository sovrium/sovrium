/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Guards the Effect 4 lint decision: `functional/prefer-immutable-types` is
 * scoped OFF types declared in the `effect` package, and nothing else.
 *
 * It lives beside the configuration it guards.
 *
 * Why this needs a test rather than a code comment. The rule is type-aware, so
 * without a scope it judges Effect's own `Effect<A, E, R>` interface and reports
 * files with no config-surface dependency at all. The scope narrows the rule —
 * and a narrowed rule that has quietly become a rule reporting NOTHING looks
 * identical from the outside. Only a fixture asserting that it still FIRES tells
 * the two apart.
 *
 * The assertions are a pair on purpose:
 *   - a mutable NON-Effect return must still be reported (the exemption is not
 *     too wide);
 *   - a mutable Effect-typed return must not be (the exemption still applies).
 *
 * Both use the exact option object `eslint/functional.config.ts` ships.
 */

import { describe, expect, test } from 'bun:test'
import { ESLint } from 'eslint'
import functionalPlugin from 'eslint-plugin-functional'
import tseslint from 'typescript-eslint'
import { EFFECT_OWNED_TYPE_PATTERNS } from './effect-owned-types'

const repoRoot = `${import.meta.dirname}/..`
const FIXTURE = `${import.meta.dirname}/__fixtures__/prefer-immutable-types.fixture.ts`

/**
 * Mirrors `eslint/functional.config.ts`. The pattern list is IMPORTED rather
 * than restated, so widening it there cannot silently leave this guard testing
 * an older, narrower configuration.
 */
const RULE_OPTIONS = {
  enforcement: 'ReadonlyShallow',
  ignoreInferredTypes: true,
  ignoreClasses: true,
  ignoreTypePattern: EFFECT_OWNED_TYPE_PATTERNS,
} as const

const lintFixture = async (): Promise<readonly ESLint.LintResult[]> => {
  const eslint = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ['**/*.ts'],

        plugins: { functional: functionalPlugin as any },
        languageOptions: {
          parser: tseslint.parser as any,
          parserOptions: { projectService: true, tsconfigRootDir: repoRoot },
        },
        rules: { 'functional/prefer-immutable-types': ['error', RULE_OPTIONS] },
      },
    ],
  })
  return eslint.lintFiles([FIXTURE])
}

describe('functional/prefer-immutable-types — Effect 4 scope', () => {
  test('still reports a mutable NON-Effect return, and exempts the Effect-typed one', async () => {
    const [result] = await lintFixture()
    expect(result).toBeDefined()

    const reported = result!.messages
      .filter((m) => m.ruleId === 'functional/prefer-immutable-types')
      .map((m) => m.line)

    const source = await Bun.file(FIXTURE).text()
    const lines = source.split('\n')
    const lineOf = (needle: string): number => lines.findIndex((l) => l.includes(needle)) + 1

    const nonEffectLine = lineOf('mutableNonEffectReturn = ()')
    const effectLine = lineOf('mutableEffectReturn = ()')
    expect(nonEffectLine).toBeGreaterThan(0)
    expect(effectLine).toBeGreaterThan(0)

    // The rule is ALIVE: our own mutable return is still caught.
    expect(reported).toContain(nonEffectLine)
    // And it is SCOPED: Effect's own interface is not judged.
    expect(reported).not.toContain(effectLine)
  }, 120_000)
})
