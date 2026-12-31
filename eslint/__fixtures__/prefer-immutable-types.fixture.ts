/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Known-bad fixture for `functional/prefer-immutable-types`.
 *
 * The Effect 4 migration scoped that rule off types declared in the `effect`
 * package (see `eslint/functional.config.ts` for why). Scoping a rule is one
 * character away from disabling it, and a rule that reports nothing passes every
 * gate — the exact failure this branch hit three separate times with AST walkers.
 * So the decision is pinned by a pair, not by a single case:
 *
 *   - `mutableNonEffectReturn` MUST still be reported. If it stops being
 *     reported, the exemption is too wide and the rule is dead.
 *   - `mutableEffectReturn` MUST NOT be reported. If it starts being reported,
 *     the exemption has stopped applying and the 496-report state is back.
 *
 * This file is deliberately under `scripts/`, where `eslint/scripts.config.ts`
 * disables every `functional/*` rule, so `bun run lint` does not report it. The
 * sibling `.test.ts` lints it through the plugin directly, with the same option
 * object the real config uses.
 */

import { Effect } from 'effect'

/** A mutable array from OUR code. The rule must keep reporting this. */
export const mutableNonEffectReturn = (): string[] => ['a', 'b']

/**
 * A mutable array wrapped in an Effect. The payload is just as mutable, but the
 * REPORTED type is Effect's, which we do not own and cannot make readonly.
 */
// FIXTURE — this declaration exists precisely to DEMONSTRATE the flagged
// shape for prefer-immutable-types-scope.test.ts (named as a guard in
// ADR-026). "Fixing" it deletes the case the test asserts on.
// @effect-diagnostics-next-line lazyEffect:off
export const mutableEffectReturn = (): Effect.Effect<string[]> => Effect.succeed(['a', 'b'])
