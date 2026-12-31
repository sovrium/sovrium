/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The run repository's reads by id: one run or its steps, and several at once, for a list
 * whose cost must not grow with its rows. They are the engine's own lookups, whoever the
 * runs are of: a person's goes through `findReadable` and the lists beside it.
 */

import type {
  AutomationRunDatabaseError,
  PersistedRun,
  PersistedStep,
} from './automation-run-repository'
import type { Effect } from 'effect'

/** The by-id members of `AutomationRunRepository`. */
export interface RunByIdMethods {
  readonly findById: (
    id: string
  ) => Effect.Effect<PersistedRun | undefined, AutomationRunDatabaseError>
  /** The runs of `ids` still in the history, in no order: one statement, none for no id. */
  readonly findRunsByIds: (
    ids: readonly string[]
  ) => Effect.Effect<readonly PersistedRun[], AutomationRunDatabaseError>
  readonly findStepsByRunId: (
    runId: string
  ) => Effect.Effect<readonly PersistedStep[], AutomationRunDatabaseError>
  /** The steps of the runs `runIds`, each run's in its order: one statement, none for no id. */
  readonly findStepsByRunIds: (
    runIds: readonly string[]
  ) => Effect.Effect<readonly PersistedStep[], AutomationRunDatabaseError>
}
