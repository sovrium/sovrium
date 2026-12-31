/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { hydratedFieldIdOf, singleUserFieldNames, withHydratedId } from './hydrated-field-reference'
import { singleRelationshipFields } from './record-trigger-relations'
import type { TriggerData } from './resolve-trigger-data'
import type { App } from '@/domain/models/app'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/**
 * The trigger data of a run read back from its row, its record's hydrated
 * fields reading as they did when the run started.
 *
 * A record trigger hands its steps the related record and the person a
 * relationship or a `user` field names, each as an object that READS as the id
 * it stands for (`withHydratedId`). That reading lives on the object's
 * prototype, which the row's JSON does not keep: read back after a pause, the
 * field would print as `[object Object]`. So each such field holding an object
 * with an `id` is wrapped again, and `{{trigger.data.record.<field>}}` reads
 * the same id before and after the pause.
 */
export const restoreHydratedTrigger = (
  app: App,
  trigger: Trigger,
  triggerData: TriggerData
): TriggerData => {
  if (trigger.type !== 'record') return triggerData
  const { record } = triggerData as { readonly record?: unknown }
  if (typeof record !== 'object' || record === null || Array.isArray(record)) return triggerData
  const fields = [
    ...singleUserFieldNames(app, trigger.table),
    ...singleRelationshipFields(app, trigger.table).map(({ field }) => field),
  ]
  const columns = record as Readonly<Record<string, unknown>>
  const restored = fields.flatMap((field) => {
    const value = columns[field]
    if (typeof value !== 'object' || value === null || hydratedFieldIdOf(value) !== undefined) {
      return []
    }
    const { id } = value as { readonly id?: unknown }
    return typeof id === 'string' || typeof id === 'number'
      ? [[field, withHydratedId(value as Readonly<Record<string, unknown>>, String(id))] as const]
      : []
  })
  return restored.length === 0
    ? triggerData
    : ({ ...triggerData, record: { ...columns, ...Object.fromEntries(restored) } } as TriggerData)
}
