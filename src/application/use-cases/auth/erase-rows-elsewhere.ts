/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { accountRemovalRefusalOrUnread } from '@/application/use-cases/auth/last-admin-rail'
import {
  erasesRowsElsewhere,
  heldElsewhereErasure,
} from '@/application/use-cases/tables/outside-personal-data-programs'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { OrganizationMemberRepository } from '@/application/ports/repositories/auth/organization-member-repository'
import type { TableSource } from '@/application/ports/repositories/tables/table-source'
import type {
  ElsewhereStep,
  ElsewhereStepOutcome,
} from '@/application/ports/services/retention-sweeps'
import type { App } from '@/domain/models/app'

/**
 * The step of every erasure that erases an account's rows in the app's outside
 * tables, before the account itself.
 *
 * Those rows go in another database, outside the account's transaction, and
 * cannot be put back. So what refuses the account's erasure, the last
 * administrator or the only owner of an open organisation, is asked for first:
 * a refused erasure reads and touches no outside row, and neither does one
 * whose answer could not be read, which fails with the app's own database error
 * for the sweep or the door to log. `undefined` for an app that reads no outside
 * table; nothing is asked when no outside table declares a person's rows.
 */
export const rowsElsewhereStep = (
  app: Pick<App, 'auth' | 'tables'>
): Effect.Effect<
  ElsewhereStep | undefined,
  never,
  TableSource | AuthRepository | OrganizationMemberRepository
> =>
  Effect.gen(function* () {
    const erase = yield* heldElsewhereErasure(app)
    if (erase === undefined || !erasesRowsElsewhere(app)) return erase
    const context = yield* Effect.context<AuthRepository | OrganizationMemberRepository>()
    return (userId: string) =>
      Effect.gen(function* () {
        const refusal = yield* accountRemovalRefusalOrUnread(userId, app)
        return refusal === undefined
          ? yield* erase(userId)
          : ({ status: 'refused', refusal } as const)
      }).pipe(Effect.provideContext(context))
  }).pipe(Effect.withSpan('auth.rows-elsewhere-step'))

/**
 * {@link rowsElsewhereStep} for the doors that erase the account at once.
 * `undefined`, with nothing read, for an app whose outside tables declare no
 * person's rows.
 */
export const eraseRowsElsewhereAtOnce = (
  userId: string,
  app: Pick<App, 'auth' | 'tables'>
): Effect.Effect<
  ElsewhereStepOutcome | undefined,
  Effect.Error<ReturnType<ElsewhereStep>>,
  TableSource | AuthRepository | OrganizationMemberRepository
> =>
  Effect.gen(function* () {
    if (!erasesRowsElsewhere(app)) return undefined
    const step = yield* rowsElsewhereStep(app)
    return step === undefined ? undefined : yield* step(userId)
  }).pipe(Effect.withSpan('auth.erase-rows-elsewhere'))
