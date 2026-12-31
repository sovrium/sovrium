/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The narrow ESLint pass: the three `functional/*` rules `bun lint` cannot run.
 *
 * `bun lint` (ADR-159) is the lint gate. It runs every rule of `eslint.config.ts`
 * natively or through its JavaScript plugin host, EXCEPT three rules that read
 * the full TypeScript type graph: `bun lint` hands a JavaScript rule only a
 * type's flags, signature counts and symbol name, and these three call
 * `checker.getBaseConstraintOfType` (`prefer-immutable-types` then walks the
 * whole type through `is-immutable-type`). `bun lint` refuses them with exit 2
 * rather than skip them, so `scripts/quality/check-lint.ts` turns them off for
 * `bun lint` by name and runs THIS config with ESLint over the same files.
 *
 * DERIVED, never restated. Every block of the root config is kept — `files`,
 * `ignores`, parser options, plugins, linter options — and only its `rules`
 * are cut down to {@link TYPED_FUNCTIONAL_RULES}. So the files each rule binds,
 * its options and every downstream `'off'` (tests, scripts, infrastructure,
 * UI components) are exactly the root config's, by construction: a change to
 * `eslint/functional.config.ts` or to an override moves this pass with it.
 *
 * Every plugin stays registered so a directive naming any rule still resolves
 * (an unregistered one is "Definition for rule … was not found"). The unused
 * directives this pass reports for the rules it turned off are dropped by the
 * driver, which keeps only the ones naming a typed functional rule.
 */

import rootConfig from '../eslint.config'
import { TYPED_FUNCTIONAL_RULES } from './functional-typed-rules'
import type { Linter } from 'eslint'

const isTypedFunctionalRule = (rule: string): boolean =>
  (TYPED_FUNCTIONAL_RULES as readonly string[]).includes(rule)

/** One root block with its rules cut down to the typed functional ones. Pure. */
export const narrowBlock = (block: Linter.Config): Linter.Config => {
  if (block.rules === undefined) return block
  const rules = Object.fromEntries(
    Object.entries(block.rules).filter(([rule]) => isTypedFunctionalRule(rule))
  )
  return { ...block, rules }
}

export default (rootConfig as readonly Linter.Config[]).map(narrowBlock) satisfies Linter.Config[]
