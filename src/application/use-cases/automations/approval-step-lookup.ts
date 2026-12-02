/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { nestedLists } from '@/domain/models/app/automations/reserved-step-name-validation'
import { parseResumeCursor } from '@/domain/models/app/automations/run-resume-cursor-service'
import type { App } from '@/domain/models/app'

/**
 * The approval step a paused run waits on, and its `onReject` / `onTimeout`.
 *
 * A run that parked on its approval names the step in its resume cursor, by
 * the step's name, which is unique in an automation at any depth: so an
 * approval inside a path branch or a loop body is found where it sits. A run
 * paused before approvals parked (no cursor) waits on a top-level approval,
 * found at the request's `stepIndex`.
 */

type RawAction = Readonly<Record<string, unknown>>

/** The action named `name` among `actions`, at any depth. */
const findByName = (actions: unknown, name: string): RawAction | undefined => {
  if (!Array.isArray(actions)) return undefined
  return actions
    .filter(isRecord)
    .map((action) =>
      action['name'] === name
        ? action
        : nestedLists(action)
            .map(([list]) => findByName(list, name))
            .find((found) => found !== undefined)
    )
    .find((found) => found !== undefined)
}

/** What the resolution reads of the paused run's target. */
interface PausedTarget {
  readonly automation: NonNullable<App['automations']>[number]
  readonly stepIndex: number
  readonly resumeCursor?: unknown
}

/** The approval step itself: by the cursor's last frame, else at the request's `stepIndex`. */
export const pausedApprovalAction = (target: PausedTarget): RawAction | undefined => {
  const waitFrame = parseResumeCursor(target.resumeCursor)?.frames.at(-1)
  if (waitFrame !== undefined) return findByName(target.automation.actions, waitFrame.step)
  const step: unknown = target.automation.actions[target.stepIndex]
  return isRecord(step) ? step : undefined
}

/** The paused approval step's name and its `onReject` / `onTimeout` choices. */
export const approvalStepOf = (
  target: PausedTarget
): { readonly name?: string; readonly onReject?: unknown; readonly onTimeout?: unknown } => {
  const step = pausedApprovalAction(target)
  const props = isRecord(step?.['props']) ? step['props'] : undefined
  return {
    ...(typeof step?.['name'] === 'string' ? { name: step['name'] } : {}),
    onReject: props?.['onReject'],
    onTimeout: props?.['onTimeout'],
  }
}
