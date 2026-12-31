/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect, type Ref } from 'effect'

/** The database Sovrium's own connection opens, and the role it signs in with. */
export interface PostgresNames {
  readonly database: string
  readonly role: string
}

/**
 * How far a restore has come, for whoever started it.
 *
 * A restore that fails says itself what it left behind. One that is interrupted
 * answers nothing: its caller made this value, and reads it afterwards to word
 * the end truthfully.
 */
export class RestoreProgress extends Context.Service<
  RestoreProgress,
  {
    /**
     * Whether a part of the backup may be in the database, the data directory or
     * the project. `true` from the moment something could be kept, and `false`
     * again only once it is known that nothing was.
     */
    readonly mayHoldPart: Ref.Ref<boolean>
    /**
     * Run once, just before the database `names` names is given a PostgreSQL dump to
     * run, every check before it passed. Never run by a restore that replays none.
     */
    readonly beforeReplay: (names: PostgresNames) => Effect.Effect<void>
  }
>()('RestoreProgress') {}
