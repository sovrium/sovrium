/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { nestedLists } from './reserved-step-name-validation'

/**
 * A `flow/commit` step keeps the record writes made before it from the undo
 * `onFailure: rollback` performs: in an automation that keeps every write (the
 * default), it would mean nothing. Each one is refused, naming the step, at
 * its own path.
 */

/** One refused commit step: where it sits under the automation, and why. */
export interface CommitStepIssue {
  readonly path: readonly (string | number)[]
  readonly issue: string
}

const isCommit = (action: Readonly<Record<string, unknown>>): boolean =>
  action['type'] === 'flow' && action['operator'] === 'commit'

/** The commit steps of one action list, at any depth, with paths under `at`. */
const commitsIn = (
  actions: unknown,
  at: readonly (string | number)[]
): readonly { readonly path: readonly (string | number)[]; readonly name: string }[] =>
  Array.isArray(actions)
    ? actions.flatMap((action: unknown, index) => {
        if (!isRecord(action)) return []
        const path = [...at, index]
        const own = isCommit(action) ? [{ path, name: String(action['name'] ?? '') }] : []
        const nested = nestedLists(action).flatMap(([list, below]) =>
          commitsIn(list, [...path, ...below])
        )
        return [...own, ...nested]
      })
    : []

/**
 * One issue per `flow/commit` step of an automation without
 * `onFailure: rollback`, at any depth, each with its path from the automation.
 */
export const findCommitStepIssues = (automation: {
  readonly onFailure?: 'keep' | 'rollback' | undefined
  readonly actions: unknown
}): readonly CommitStepIssue[] =>
  automation.onFailure === 'rollback'
    ? []
    : commitsIn(automation.actions, ['actions']).map(({ path, name }) => ({
        path,
        issue: `Step '${name}' (flow/commit) keeps the record writes made before it from being undone, which only an automation with onFailure: rollback does; set onFailure: rollback on the automation, or remove the step.`,
      }))
