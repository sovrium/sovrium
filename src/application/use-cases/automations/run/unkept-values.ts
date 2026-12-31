/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A value the history replaced and did not keep is never used as a value.
 *
 * A run that starts from what another one recorded (a replay, a test on an
 * earlier run) or goes on from what an earlier version recorded holds a mark
 * where such a value stood (`replaced-values-service.ts`). A step whose props
 * read one, whole, inside a text or through a template helper, does not run: it
 * fails with a sentence, so no email, record, request or account is made of
 * three stars. A step that reads none of them runs.
 *
 * A write-only field a run may not read answers `***` to its steps on purpose:
 * it carries no mark, and stops nothing.
 */

import {
  holdsUnkeptValue,
  watchingUnkeptValues,
} from '@/domain/models/app/automations/replaced-values-service'
import { resolveRunContextValue } from '../resolve-trigger-data'
import type { RunAccumulator, StepContext } from './types'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'

type Props = Readonly<Record<string, unknown>>

/** Why a step that reads a value the history did not keep fails. */
export const VALUE_NOT_KEPT =
  'Not run: it reads a value, such as a password, that is not kept in the history: start the automation again'

/**
 * Whether a run starts from something that holds a value nothing kept: asked
 * once, so that the steps of every other run are never searched for one.
 */
export const startsFromUnkept = (
  ctx: Pick<StepContext, 'triggerData' | 'resume'>,
  seedOutputs: RunAccumulator['actions'] | undefined
): boolean => {
  const prior = ctx.resume?.container?.prior
  return (
    holdsUnkeptValue([ctx.triggerData, seedOutputs, prior?.output]) ||
    // The steps inside a container carry what their rows replaced beside them.
    prior?.nested.paths !== undefined ||
    prior?.nested.iterations !== undefined
  )
}

/**
 * The props of an action without the bodies it runs: each action inside a path
 * or a loop reads for itself, and is asked when it is reached.
 */
const ownPropsOf = (action: Props): unknown => {
  const props = action['props'] as Props | undefined
  if (props === undefined || props === null) return {}
  if (action['type'] === 'loop') {
    const { actions: _body, ...own } = props
    return own
  }
  if (action['type'] !== 'path' || !Array.isArray(props['paths'])) return props
  const paths = (props['paths'] as readonly Props[]).map(({ actions: _body, ...own }) => own)
  return { ...props, paths }
}

/** What of an action is filled in from the run: a script reads its `inputData`, never as a template. */
const readFromRun = (action: Props): unknown => {
  const own = ownPropsOf(action)
  const read = action['type'] === 'code' ? (own as Props)['inputData'] : own
  return [read ?? {}, action['$vars'] ?? {}]
}

/**
 * Why `action`, filled in against `context`, must not run: it reads a value the
 * history did not keep. `undefined` when it reads none, and at once for a run
 * that started from nothing of the kind.
 */
export const unkeptRefusal = (
  run: { readonly holdsUnkept?: boolean | undefined; readonly templates: TemplateRenderer },
  action: Props,
  context: Props
): string | undefined => {
  if (run.holdsUnkept !== true || !holdsUnkeptValue(context)) return undefined
  const reads = new Set<true>()
  // eslint-disable-next-line functional/immutable-data -- told by the getters below, read once after them
  const watched = watchingUnkeptValues(context, () => void reads.add(true)) as Props
  const filled = resolveRunContextValue(readFromRun(action), watched, run.templates)
  // A value read whole is handed on as it is, so it is searched; one a text or a helper read was told.
  return holdsUnkeptValue(filled) || reads.size > 0 ? VALUE_NOT_KEPT : undefined
}
