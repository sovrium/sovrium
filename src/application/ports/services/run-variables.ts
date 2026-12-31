/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'
import type { ProcessEnvShape } from './process-env'

/**
 * What the variables the app declares read from during a run: the server's
 * environment, with the values the run read from the operator's secret store
 * over it. It answers `$env.NAME` and tells the run's history what to mask,
 * and nothing else: a setting of the server is read from `ProcessEnv`, which
 * holds no value of the store.
 *
 * A `Context.Reference` that is `undefined` outside a run, where the store is
 * not read and the variables come from `ProcessEnv` alone. A use-case reads it
 * through `variableEnv` (`use-cases/automations/run/run-environment.ts`).
 */
export const RunVariables = Context.Reference<ProcessEnvShape | undefined>('sovrium/RunVariables', {
  defaultValue: () => undefined,
})
