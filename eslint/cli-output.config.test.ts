/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pins the SCOPE of `sovrium/no-coloured-stderr-sink` against the real
 * `eslint.config.ts`.
 *
 * WHY THIS NEEDS ITS OWN TEST
 *
 * `no-coloured-stderr-sink.test.ts` proves the rule reports correctly when it
 * runs. It cannot prove the rule RUNS on the files it was written for, and that
 * is the failure mode with precedent here: `eslint/playwright.config.ts` once
 * declared two `no-restricted-syntax` selectors for `specs/**` that were dead
 * on arrival, because `eslint/testing.config.ts` loads last and switches that
 * rule off for exactly those files. Both selectors matched their fixture when
 * forced on, and reported nothing at all under the real config — a silence
 * indistinguishable from compliance.
 *
 * `calculateConfigForFile` resolves the REAL config array for a path, so it
 * answers the only question at issue: is this rule on, at `error`, for this
 * file, after every later config has had its say.
 *
 * ANTI-VACUITY
 *
 * The negative case asserts a specific ABSENCE (`undefined`, not merely
 * "not error"), and the positive cases assert the severity rather than mere
 * presence — a rule silently downgraded to `warn` still fails `bun run quality`
 * (`--max-warnings 0`) but passes a presence-only check, which would make this
 * test a worse signal than no test.
 *
 * `calculateConfigForFile` returns the NORMALISED config, so severity comes
 * back as the numeric `2` rather than the string `'error'` the config file
 * writes. Asserting the number is asserting what ESLint will actually run.
 */

import { describe, expect, test } from 'bun:test'
import { ESLint } from 'eslint'

const REPO_ROOT = new URL('..', import.meta.url).pathname
const RULE = 'sovrium/no-coloured-stderr-sink'

const eslint = new ESLint({ cwd: REPO_ROOT })

/** Normalised severity: `2` = error, `1` = warn, `undefined` = not enabled. */
const severityFor = async (filePath: string): Promise<unknown> => {
  const config = await eslint.calculateConfigForFile(filePath)
  return config.rules?.[RULE]?.[0]
}

const ERROR = 2

/**
 * The FIRST resolution loads and evaluates the whole config array — every
 * plugin, `boundaries.config.ts` included — which is seconds, not the 5 s
 * default. `infrastructure.config.test.ts` carries the same allowance for the
 * same reason.
 */
const TIMEOUT_MS = 120_000

/** One real file per glob in `eslint/cli-output.config.ts`. */
const IN_SCOPE = [
  'src/cli/index.ts',
  'src/cli/commands/start.ts',
  'src/infrastructure/logging/cli-output.ts',
  'src/infrastructure/logging/logger.ts',
]

/**
 * Trees the rule deliberately does not reach. `no-console` in
 * `eslint/ecoconception.config.ts` already covers `src/domain` and
 * `src/application`, and the islands are the case where `console.*` is the
 * CORRECT sink — a rule that crept into them would be a regression, not extra
 * safety.
 */
const OUT_OF_SCOPE = [
  'src/domain/models/app/badge/badge.ts',
  'src/infrastructure/server/server.ts',
  'src/presentation/islands/island-client.tsx',
]

describe('sovrium/no-coloured-stderr-sink — scope under the real config', () => {
  test.each(IN_SCOPE)(
    'is enabled at error for: %s',
    async (filePath) => {
      expect(await severityFor(filePath), `${RULE} must apply to ${filePath}`).toBe(ERROR)
    },
    TIMEOUT_MS
  )

  test.each(OUT_OF_SCOPE)(
    'is not enabled for: %s',
    async (filePath) => {
      expect(await severityFor(filePath)).toBeUndefined()
    },
    TIMEOUT_MS
  )

  test(
    'a co-located CLI test file is still covered',
    async () => {
      // `eslint/testing.config.ts` loads LAST and re-declares several rule keys
      // for test files. It does not touch this one — asserted here rather than
      // assumed, since that ordering is exactly what killed the Playwright
      // selectors.
      expect(await severityFor('src/cli/commands/start.test.ts')).toBe(ERROR)
    },
    TIMEOUT_MS
  )
})
