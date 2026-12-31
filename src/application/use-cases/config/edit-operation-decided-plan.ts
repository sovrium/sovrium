/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A plan of an edit operation once what it asks of the app's own records is
 * read: how many a change touches, or the address of the owner of the app.
 * Part of `run-edit-operation.ts`.
 */

import { Effect } from 'effect'
import { ConfigEditWorkspace } from '@/application/ports/services/config-edit-workspace'
import type { EditPlan } from '@/domain/models/app/edit-operation-plan-service'

/** A plan that decided: an answer, or a write. */
export type DecidedPlan = Extract<EditPlan, { readonly kind: 'answer' | 'write' }>

const decided = (plan: EditPlan): Effect.Effect<DecidedPlan, never, ConfigEditWorkspace> => {
  if (plan.kind === 'answer' || plan.kind === 'write') return Effect.succeed(plan)
  return Effect.gen(function* () {
    const workspace = yield* ConfigEditWorkspace
    return yield* decided(
      plan.kind === 'count'
        ? plan.then(yield* workspace.count(plan.targets))
        : plan.then(yield* workspace.owner)
    )
  })
}

/** The plan once everything it asks for is read, one thing after the other. */
export const decidedPlan = (
  plan: EditPlan
): Effect.Effect<DecidedPlan, never, ConfigEditWorkspace> =>
  decided(plan).pipe(Effect.withSpan('config.edit-operation-decided-plan'))
