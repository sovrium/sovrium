/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The small readers every action handler shares: the dispatch key, the
 * environment an operator switch is read from, the select-option check on a
 * record payload, and the defensive prop extractors.
 */

import { Effect } from 'effect'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import {
  findMultiSelectSelectionOverflows,
  findUndeclaredMultiSelectValues,
} from '@/domain/models/app/tables/multi-select-values-validation'
import { findUndeclaredSingleSelectValues } from '@/domain/models/app/tables/single-select-values-validation'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import type { ActionRunContext } from './shared'
import type { App } from '@/domain/models/app'

/**
 * The first select-option contract violation (`single-select` / `status`
 * membership, then `multi-select` membership and cardinality) in an automation's record
 * payload, phrased for an {@link ActionOutcome} `error` — or `undefined` when
 * the payload is clean.
 *
 * Why this lives here rather than in `domain/models/app/tables/multi-select-values-validation.ts`:
 * that module deliberately reports WHICH columns were violated and never how to
 * phrase it, because each write path owns its own error envelope. This is the
 * automation envelope.
 *
 * Why automations need their own check at all: the records API judges these
 * rules in `presentation/api/tables/`, before `createRecordProgram` /
 * `updateRecordProgram` run, and an automation never passes through there.
 * `ActionHandler` already receives `app` as its second parameter, so the table
 * declarations are in hand here.
 *
 * The membership rule is checked before the cardinality rule so an automation
 * gets the same message, for the same payload, that the records API returns
 * (`validateSingleSelectOptions`, `validateMultiSelectOptions` then
 * `validateMultiSelectSelectionLimits` in `presentation/api/tables/`). One contract
 * across every write path was the entire point of extracting the rules.
 *
 * An unknown `tableName` returns `undefined` — resolving the table is not this
 * helper's job, and the downstream write reports it far more precisely.
 */
export const findOptionViolationMessage = (
  app: App,
  tableName: string,
  fields: Readonly<Record<string, unknown>>
): string | undefined => {
  const table = findTableByName(app.tables, tableName)
  if (!table) return undefined
  const undeclaredOne = findUndeclaredSingleSelectValues(table.fields, fields)[0]
  if (undeclaredOne) {
    return `Invalid option for field '${undeclaredOne.field}'. Allowed options: ${undeclaredOne.allowed.join(', ')}`
  }

  const undeclared = findUndeclaredMultiSelectValues(table.fields, fields)[0]
  if (undeclared) {
    return `Invalid option for field '${undeclared.field}'. Allowed options: ${undeclared.allowed.join(', ')}`
  }

  const overflow = findMultiSelectSelectionOverflows(table.fields, fields)[0]
  if (overflow) {
    return `Too many selections for field '${overflow.field}'. max selections allowed: ${overflow.maxSelections}`
  }

  return undefined
}

/**
 * Registry key shape for action dispatch.
 *
 * Actions are keyed by `${type}/${operator}` (e.g. `record/create`,
 * `http/request`). Some action types do not have an operator; for those we
 * key on `${type}` alone (handled by the lookup function below).
 */
export type ActionKey = string

/**
 * Compute the dispatch key for an action.
 *
 * Exposed so tests / logs can use the same canonicalisation the registry uses.
 */
export const actionKey = (type: string | undefined, operator: string | undefined): ActionKey =>
  operator ? `${type ?? ''}/${operator}` : (type ?? '')

/** The environment an operator switch is read from: the run's, or the host's outside a run. */
export const runEnvOf = (
  runContext: ActionRunContext | undefined
): Effect.Effect<ProcessEnvShape> =>
  (runContext?.env === undefined
    ? Effect.service(ProcessEnv)
    : Effect.succeed(runContext.env)
  ).pipe(Effect.withSpan('automations.run-env'))

// ---------------------------------------------------------------------------
// Internal prop-extraction helpers shared across handlers
// ---------------------------------------------------------------------------

export const stringProp = (props: Readonly<Record<string, unknown>>, key: string): string =>
  String(props[key] ?? '')

/**
 * The table a step names: text only. A configured step names its table as
 * text, but an agent's or a code step's props are whatever was sent, and a list
 * read as text (`["ledger"]` → `ledger`) would name a table its gates never
 * saw: anything but text names no table.
 */
export const tableProp = (props: Readonly<Record<string, unknown>>): string => {
  const { table } = props
  return typeof table === 'string' ? table : ''
}

export const recordProp = (
  props: Readonly<Record<string, unknown>>,
  key: string
): Readonly<Record<string, unknown>> | undefined =>
  props[key] as Record<string, unknown> | undefined

export const numberProp = (
  props: Readonly<Record<string, unknown>>,
  key: string,
  fallback: number
): number => {
  const raw = props[key]
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}
