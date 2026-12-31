/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { nestedLists } from './reserved-step-name-validation'

/**
 * Where a `flow/goto` may jump: back to an EARLIER step of the sequence it sits
 * in — the automation's top level, or the same loop body or path branch. A
 * jump forward is what a `path` branch is for, a jump to itself could only
 * spin, and a jump into or out of another sequence would leave a loop item or
 * a branch half run. Each refusal names the jump step and the target it named,
 * at the jump's own path.
 */

/** One refused jump: where it sits under the automation, and why. */
export interface GotoTargetIssue {
  readonly path: readonly (string | number)[]
  readonly issue: string
}

type Raw = Readonly<Record<string, unknown>>

/** Every step name of an action list, at any depth. */
const allNames = (actions: unknown): readonly string[] =>
  Array.isArray(actions)
    ? actions.flatMap((action: unknown) =>
        isRecord(action)
          ? [
              ...(typeof action['name'] === 'string' ? [action['name']] : []),
              ...nestedLists(action).flatMap(([list]) => allNames(list)),
            ]
          : []
      )
    : []

const isGoto = (action: Raw): boolean => action['type'] === 'flow' && action['operator'] === 'goto'

/** Why one jump at `index` of `siblings` is refused, or `undefined` when it goes back. */
const refusalOf = (
  action: Raw,
  index: number,
  siblings: readonly unknown[],
  everyName: ReadonlySet<string>
): string | undefined => {
  const name = String(action['name'] ?? '')
  const props = isRecord(action['props']) ? action['props'] : {}
  const target = typeof props['step'] === 'string' ? props['step'] : ''
  const at = siblings.findIndex((step) => isRecord(step) && step['name'] === target)
  if (at >= 0 && at < index) return undefined
  const lead = `Step '${name}' (flow/goto) cannot jump to '${target}'`
  if (target === name) return `${lead}: a step cannot jump to itself.`
  if (at > index) {
    return `${lead}: it comes later in the sequence. A jump goes back only; to skip steps, use a path branch.`
  }
  if (everyName.has(target)) {
    return `${lead}: it sits in another sequence. A jump goes back to an earlier step of its own sequence: the top level, or the same loop body or path branch.`
  }
  return `${lead}: no step has that name. Name an earlier step of the same sequence.`
}

/** The refused jumps of one action list, at any depth, with paths under `at`. */
const issuesIn = (
  actions: unknown,
  at: readonly (string | number)[],
  everyName: ReadonlySet<string>
): readonly GotoTargetIssue[] =>
  Array.isArray(actions)
    ? actions.flatMap((action: unknown, index) => {
        if (!isRecord(action)) return []
        const path = [...at, index]
        const refusal = isGoto(action) ? refusalOf(action, index, actions, everyName) : undefined
        const own = refusal === undefined ? [] : [{ path, issue: refusal }]
        const nested = nestedLists(action).flatMap(([list, below]) =>
          issuesIn(list, [...path, ...below], everyName)
        )
        return [...own, ...nested]
      })
    : []

/**
 * One issue per `flow/goto` among an automation's actions, at any depth, whose
 * target is not an earlier step of its own sequence, each with its path from
 * the automation (`['actions', 2]`).
 */
export const findGotoTargetIssues = (actions: unknown): readonly GotoTargetIssue[] =>
  issuesIn(actions, ['actions'], new Set(allNames(actions)))
