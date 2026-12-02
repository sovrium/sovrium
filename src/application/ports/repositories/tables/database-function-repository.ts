/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { PostgresFunction } from '@/domain/models/app/postgres'
import type { FunctionCallRefusal } from '@/domain/models/app/postgres/functions/function-call-service'
import type { SecretSetting } from '@/domain/models/app/postgres/secrets/secret-setting-service'

/** What a call answered: one value, or rows read up to one past the cap. */
export type DatabaseFunctionOutcome =
  | { readonly _tag: 'Value'; readonly value: unknown }
  | { readonly _tag: 'Rows'; readonly rows: ReadonlyArray<Readonly<Record<string, unknown>>> }

/**
 * Why the database refused a call, as the route answers it:
 * - `out-of-reach`: the body read a relation, a column or a privilege the
 *   caller's role does not hold (no name is carried);
 * - `write`: the body tried to write;
 * - `raised`: the body raised an exception, its message carried;
 * - `invalid-argument`: an argument the declared type does not take;
 * - `timeout`: the call ran out of time;
 * - `busy`: as many calls as the instance runs at once were already running,
 *   so this one was refused before it took a connection;
 * - `failed`: anything else, its SQLSTATE kept for the log only.
 */
export class DatabaseFunctionCallError extends Data.TaggedError('DatabaseFunctionCallError')<{
  readonly reason: FunctionCallRefusal
  readonly argument?: string | undefined
  readonly raised?: string | undefined
  readonly sqlState?: string | undefined
  readonly cause?: unknown
}> {}

/**
 * Calls of the database functions an app declares, each in a transaction of
 * its own: read-only, under a statement timeout, switched to the database role
 * of the caller's app role for the call, the switch undone when the
 * transaction ends however it ends.
 */
export class DatabaseFunctionRepository extends Context.Service<
  DatabaseFunctionRepository,
  {
    readonly call: (input: {
      readonly appRole: string
      readonly declared: Pick<PostgresFunction, 'name' | 'arguments' | 'returns'>
      /** Each argument's value as text, in declaration order; `null` for a JSON null. */
      readonly values: readonly (string | null)[]
      /**
       * The declared secrets' settings, each set for the call's transaction
       * only, as bound values; none for an app that declares no secret.
       */
      readonly secrets?: readonly SecretSetting[]
    }) => Effect.Effect<DatabaseFunctionOutcome, DatabaseFunctionCallError>
  }
>()('DatabaseFunctionRepository') {}
