/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { nestedLists } from './reserved-step-name-validation'

/**
 * An approval's Approve and Reject links travel in its email, so an approval
 * that asks for them (`decideByEmail: true`) while notifying by webhook only
 * (`notifyVia: webhook`) would send them nowhere. It is refused when the
 * config is validated, naming the step, at any depth an approval can sit. So
 * are `reminders` on such an approval: a reminder is an email too.
 */

/** One refused approval: where it sits under the automation, and why. */
export interface ApprovalEmailIssue {
  readonly path: readonly (string | number)[]
  readonly issue: string
}

/** The props of an approval request step, or `undefined` for any other step. */
const approvalPropsOf = (
  action: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> | undefined => {
  if (action['type'] !== 'approval' || action['operator'] !== 'request') return undefined
  return isRecord(action['props']) ? action['props'] : {}
}

/** What an approval notifying by webhook only asks of an email it never sends. */
const webhookOnlyIssues = (action: Readonly<Record<string, unknown>>): readonly string[] => {
  const props = approvalPropsOf(action)
  if (props === undefined || props['notifyVia'] !== 'webhook') return []
  const step = String(action['name'] ?? '')
  return [
    ...(props['decideByEmail'] === true
      ? [
          `Step '${step}' sets decideByEmail with notifyVia: webhook: the Approve and Reject links travel in the approval email, and webhook sends none. Set notifyVia to email or both, or remove decideByEmail.`,
        ]
      : []),
    ...(props['reminders'] === undefined
      ? []
      : [
          `Step '${step}' sets reminders with notifyVia: webhook: reminders are emails, and webhook sends none. Set notifyVia to email or both, or remove reminders.`,
        ]),
  ]
}

const issuesIn = (
  actions: unknown,
  at: readonly (string | number)[]
): readonly ApprovalEmailIssue[] =>
  Array.isArray(actions)
    ? actions.flatMap((action: unknown, index) => {
        if (!isRecord(action)) return []
        const path = [...at, index]
        const own = webhookOnlyIssues(action).map((issue) => ({ path, issue }))
        const nested = nestedLists(action).flatMap(([list, below]) =>
          issuesIn(list, [...path, ...below])
        )
        return [...own, ...nested]
      })
    : []

/** One issue per approval asking for email links while notifying by webhook only. */
export const findApprovalEmailIssues = (actions: unknown): readonly ApprovalEmailIssue[] =>
  issuesIn(actions, ['actions'])
