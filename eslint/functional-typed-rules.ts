/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The data of the narrow typed ESLint pass (ADR-159), with no import: the lint
 * driver and the canary read it without loading the ESLint config tree.
 * `eslint/functional-typed.config.ts` builds the pass from it.
 */

/** The rules `bun lint` cannot run, and only those: the canary holds this list. */
export const TYPED_FUNCTIONAL_RULES = [
  'functional/immutable-data',
  'functional/no-expression-statements',
  'functional/prefer-immutable-types',
] as const

/**
 * Where those rules can be on: the `files` of `eslint/functional.config.ts`,
 * the only block that attaches the plugin and its type-aware parser options.
 * The driver lints these and nothing else; `scripts/drift/check-lint-canary.ts`
 * fails when a block turns one of the rules on outside them.
 */
export const TYPED_FUNCTIONAL_TARGETS = ['src', '*.config.ts'] as const
