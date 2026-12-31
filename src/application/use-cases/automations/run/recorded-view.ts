/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The template context a step's RECORD is rendered from.
 *
 * A step runs with its props rendered from the real values. What the run keeps
 * of them (the step's record, an approval request's message) is rendered a
 * second time, from the same context with every value the run masks for a
 * reader already `***`: a `$env` value, a literal connection secret, a secret
 * an earlier step answered, a write-only value the run was handed, read or
 * returned. A template helper given one (`uppercase`, a cut, an encoding, a
 * hash) then computes its result on `***`, never on the value. The text pass
 * over the record still runs after it.
 */

import { ENV_TEMPLATE_ROOT } from '../authored-references'
import { envLookupAsRecorded } from '../redact-secrets'
import { maskPasswords } from './account-passwords'
import { heldPasswordsOf, recordMaskValuesOf } from './step-record'
import { maskValues } from './write-only-values'
import type { RecordedView } from '../action-handlers/shared'
import type { RunAccumulator, StepContext } from './types'

/**
 * The {@link RecordedView} of a step dispatched at `priorOutputs` (the outputs
 * of the path or loop item it sits in; none at the top level).
 */
export const recordedViewOf =
  (
    acc: Pick<RunAccumulator, 'steps' | 'actions'>,
    ctx: StepContext,
    priorOutputs: RunAccumulator['actions'] = {}
  ): RecordedView =>
  (context, previousSteps) => {
    const outputs = { ...priorOutputs, ...previousSteps }
    const values = recordMaskValuesOf(acc, ctx, outputs)
    const passwords = heldPasswordsOf(ctx, { ...acc.actions, ...outputs })
    const env = envLookupAsRecorded(
      ctx.envLookup,
      ctx.app.env,
      ctx.variableEnv,
      ctx.app.connections
    )
    const envMasked = Object.keys(env).some((key) => env[key] !== ctx.envLookup[key])
    if (values.length === 0 && passwords.size === 0 && !envMasked) return undefined
    // The `$env` root is masked whole, value by value: a short secret is still a secret there.
    const masked = maskPasswords(maskValues(context, values), passwords)
    return { ...masked, [ENV_TEMPLATE_ROOT]: env }
  }
