/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two environments of a run. Its steps read the SERVER'S SETTINGS from the
 * environment the server was started with (`ProcessEnv`), whatever the config
 * declares. The VARIABLES the app declares read from that environment with the
 * values of the operator's secret store over it (`RunVariables`): they answer
 * `$env.NAME`, and the run's history masks them.
 */

import { Effect } from 'effect'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import { RunVariables } from '@/application/ports/services/run-variables'
import { maskSecretText } from './redacted-text'
import type { StoreVariables } from './store-variables'
import type { App } from '@/domain/models/app'

/** The environments a run holds, as its step context carries them. */
export interface RunEnvironments {
  /** The server's own: every setting is read here, and no value of the store is in it. */
  readonly processEnv: ProcessEnvShape
  /** What the declared variables read from, and what the history masks. */
  readonly variableEnv: ProcessEnvShape
}

/** The environments of a run that read `stored` from the secret store. */
export const runEnvironmentsOf = (
  processEnv: ProcessEnvShape,
  stored: StoreVariables
): RunEnvironments => ({
  processEnv,
  variableEnv:
    'values' in stored && Object.keys(stored.values).length > 0
      ? { ...processEnv, ...stored.values }
      : processEnv,
})

/** What a declared variable reads from here: the run's variables, or the server's environment outside a run. */
export const variableEnv: Effect.Effect<ProcessEnvShape> = Effect.gen(function* () {
  return (yield* RunVariables) ?? (yield* ProcessEnv)
}).pipe(Effect.withSpan('automations.variable-env'))

/** Masks every secret value of `app` inside a text, the run's store values included. */
export const secretTextMask = (app: App): Effect.Effect<(text: string) => string> =>
  Effect.map(variableEnv, (env) => (text: string) => maskSecretText(text, app, env)).pipe(
    Effect.withSpan('automations.secret-text-mask')
  )

/** `program` reading the run's two environments, as every step does. */
export const inRunEnvironment = <A, E, R>(
  { processEnv, variableEnv: variables }: RunEnvironments,
  program: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
  program.pipe(
    Effect.provideService(ProcessEnv, processEnv),
    Effect.provideService(RunVariables, variables),
    Effect.withSpan('automations.in-run-environment')
  )
