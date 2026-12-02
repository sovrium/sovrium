/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'
import type { SecretSetting } from '@/domain/models/app/postgres/secrets/secret-setting-service'

/**
 * The database secrets a record write hands its triggers, as the settings its
 * transaction is given: one per secret marked `triggers: true`, holding its
 * value when the secret lists the caller's role.
 *
 * Empty by default, so a write reads nothing. Only the records API routes
 * provide it, for a signed-in caller, from her session's role (never from
 * client input), on a table carrying a declared trigger; the shared write
 * orchestration never does, so a form, an automation, an MCP tool, an agent,
 * an import or a seed write hands nothing whatever reaches it. The write's
 * transaction stamps it beside the requester (`webhook-outbox-queries.ts`),
 * and work a write starts in the background is handed none
 * (`tracked-background.ts`).
 */
export const TriggerSecrets = Context.Reference<readonly SecretSetting[]>(
  'sovrium/TriggerSecrets',
  {
    defaultValue: () => [],
  }
)

/**
 * The request variable the records routes keep a write's trigger secrets in,
 * for the request's program to be run with them.
 */
export const TRIGGER_SECRETS_VARIABLE = 'triggerSecrets'

/** Run `program` handing `settings` to its writes' triggers; unchanged when there are none. */
export const withTriggerSecrets =
  (settings: readonly SecretSetting[] | undefined) =>
  <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    settings === undefined || settings.length === 0
      ? program
      : Effect.provideService(program, TriggerSecrets, settings)

/** Run `program` handing nothing to its writes' triggers, whatever its caller was handed. */
export const withoutTriggerSecrets = <A, E, R>(
  program: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> => Effect.provideService(program, TriggerSecrets, [])
