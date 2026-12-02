/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readStateCountsOf } from './read-state-service'
import { READ_TRACKING_VALUE_NAME } from './read-tracking'
import type { App } from '@/domain/models/app'

/**
 * On a table declaring `readTracking`, `unread` is the reader's own state
 * among the row's fields: a declared field of that name, or a `readState`
 * count named so on a relationship pointing at the table, would answer two
 * values under one key. Both are refused, naming the clash.
 */
export const validateReadTrackingName = (app: Pick<App, 'tables'>): true | string => {
  const tracked = (app.tables ?? []).filter((table) => table.readTracking === true)
  const field = tracked.find((table) =>
    table.fields.some((candidate) => candidate.name === READ_TRACKING_VALUE_NAME)
  )
  if (field !== undefined) {
    return `Table '${field.name}' declares readTracking, which gives each row a read-only '${READ_TRACKING_VALUE_NAME}' value; rename its field '${READ_TRACKING_VALUE_NAME}'`
  }
  const count = tracked
    .flatMap((table) =>
      readStateCountsOf(app, table.name).map((candidate) => ({ table, candidate }))
    )
    .find(({ candidate }) => candidate.name === READ_TRACKING_VALUE_NAME)
  if (count === undefined) return true
  return `Table '${count.table.name}' declares readTracking, which gives each row a read-only '${READ_TRACKING_VALUE_NAME}' value; give the readState of ${count.candidate.childTable}.${count.candidate.linkField} another name with readState: { as: <name> }`
}

/**
 * Two relationships with `readState` pointing at one parent name their counts
 * apart: each count is a key of the parent's row, so two under one name would
 * silently answer one of them. `readState: { as }` gives the second its name.
 */
export const validateReadStateCountNames = (app: Pick<App, 'tables'>): true | string => {
  const clash = (app.tables ?? [])
    .map((parent) => ({ parent: parent.name, counts: readStateCountsOf(app, parent.name) }))
    .flatMap(({ parent, counts }) =>
      counts
        .filter((count, index) => counts.findIndex((other) => other.name === count.name) !== index)
        .map((count) => ({ parent, count }))
    )
    .at(0)
  if (clash === undefined) return true
  return `Two relationships with readState on table '${clash.parent}' share the count name '${clash.count.name}'; give one of them its own with readState: { as: <name> } (the second is ${clash.count.childTable}.${clash.count.linkField})`
}
