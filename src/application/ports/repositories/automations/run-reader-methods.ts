/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The run repository's methods that answer a PERSON: the run lists and one run
 * by its id. Each reads within the reach of whoever asks, so in an app serving
 * several customer organisations a run of another one is a run that does not
 * exist, and is not counted. The engine takes its own runs up by `findById`.
 */

import type {
  AutomationRunDatabaseError,
  ListRunsOptions,
  ListRunsResult,
  PersistedRun,
  RunReaderScope,
} from './automation-run-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { Effect } from 'effect'

/** A run under way, waiting or held. */
export interface UnendedRun {
  readonly id: string
  readonly automationName: string
  readonly triggerName: string | null
  readonly status: string
}

/** The members of `AutomationRunRepository` limited to the caller's organisation. */
export interface RunReaderMethods {
  /** One run by its id, `undefined` alike for none and for one of another organisation. */
  readonly findReadable: (
    id: string
  ) => Effect.Effect<PersistedRun | undefined, AutomationRunDatabaseError, OrganizationBoundary>
  readonly listByAutomationName: (
    automationName: string,
    readableBy?: RunReaderScope
  ) => Effect.Effect<readonly PersistedRun[], AutomationRunDatabaseError, OrganizationBoundary>
  /**
   * The runs not yet ended of that organisation, by id past `after`, at most
   * `limit`: what its closing ends.
   */
  readonly listUnended: (input: {
    readonly after: string | undefined
    readonly limit: number
  }) => Effect.Effect<readonly UnendedRun[], AutomationRunDatabaseError, OrganizationBoundary>
  readonly listAll: (
    options: ListRunsOptions
  ) => Effect.Effect<ListRunsResult, AutomationRunDatabaseError, OrganizationBoundary>
}
