/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The items a batch record step writes, and the step-level rule judged on all
 * of them before the first is written.
 */

import { Effect } from 'effect'
import {
  engineKeptPayloadRefusal,
  type GateRequirements,
  type RecordStepTarget,
} from './caller-gate'
import type { ActionOutcome } from '../shared'

/** A step's resolved props. */
export type BatchProps = Readonly<Record<string, unknown>>

/**
 * The declared item array. `records` is documented as an alias of `items`
 * (batchCreate declares both; the others only `items`), so `items` wins when a
 * config improbably sets both — matching the schema's own framing rather than
 * the alias.
 */
export const itemsOf = (props: BatchProps): readonly unknown[] => {
  const raw = props['items'] ?? props['records']
  return Array.isArray(raw) ? (raw as readonly unknown[]) : []
}

export const asRecord = (value: unknown): BatchProps | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

/** The values one item writes: a batchUpdate item's `data` (or `fields`), else the item. */
const itemValues = (item: unknown, operator: BatchWriteOperator): BatchProps | undefined => {
  const entry = asRecord(item)
  if (operator !== 'batchUpdate' || entry === undefined) return entry
  return asRecord(entry['data']) ?? asRecord(entry['fields'])
}

/** The batch operators that write values. */
export type BatchWriteOperator = 'batchCreate' | 'batchUpdate' | 'batchUpsert'

/**
 * The step's refusal when any item names a column the engine keeps that the
 * table does not declare (`engineKeptPayloadRefusal`), in every run: judged on
 * every item before the first is written, so the step writes none of them,
 * whatever `continueOnItemError` says. `undefined` when the step may go on.
 */
export const engineKeptItemsOutcome = (
  target: RecordStepTarget,
  items: readonly unknown[],
  operator: BatchWriteOperator
): Effect.Effect<ActionOutcome | undefined, never, GateRequirements> => {
  const payloads = items.flatMap((item): readonly BatchProps[] => {
    const values = itemValues(item, operator)
    return values === undefined ? [] : [values]
  })
  const write = operator === 'batchCreate' ? 'create' : 'update'
  return engineKeptPayloadRefusal(target, payloads, write).pipe(
    Effect.map((error) =>
      error === undefined ? undefined : { status: 'failure' as const, error }
    ),
    Effect.withSpan('automations.engine-kept-items-outcome')
  )
}
