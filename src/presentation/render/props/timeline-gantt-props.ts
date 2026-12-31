/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { componentFields } from '@/presentation/render/resolve/component-rewrite'
import { callerTableOf, readableFieldsForComponent } from './caller-table-inputs'
import type { TypeSpecificResolvedInputs } from './resolve-type-specific-inputs'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

type Bag = Readonly<Record<string, unknown>>

/**
 * The relationship a timeline draws its connectors from when it names no
 * `dependencyField`: the `predecessors` link of the table's `dateDependencies`,
 * so a plan whose table already says what follows what draws it without the
 * author saying it twice.
 *
 * Named by the SERVER, because only the server knows the table: the island
 * receives records, never the table's declaration. `undefined` when the
 * timeline draws no dependencies, names its own field, reads a table without
 * date dependencies, or is read by someone the records API does not let read
 * the link (a link she may not read draws no connector at all, and its name
 * never reaches her page).
 */
export function timelinePredecessorsField(
  component: Component,
  table: Tables[number]
): string | undefined {
  const props = (componentFields(component)['props'] ?? {}) as Bag
  if (props['showDependencies'] !== true || props['dependencyField'] !== undefined) return undefined
  const predecessors = table.dateDependencies?.predecessors
  if (predecessors === undefined) return undefined
  const callerTable = callerTableOf(component)
  if (callerTable === undefined) return predecessors
  return readableFieldsForComponent(table, component, callerTable).includes(predecessors)
    ? predecessors
    : undefined
}

/**
 * The one zone a timeline reads calendar days in, from its start field: UTC
 * for a `date` field, whose value is a calendar date; for a `datetime` field
 * the IANA zone it declares; `undefined` otherwise (no zone, or one the
 * runtime does not know), which the island reads as the reader's own zone.
 */
export function timelineTimeZone(
  startField: unknown,
  resolved: Pick<TypeSpecificResolvedInputs, 'dateOnlyFields' | 'fieldTimeZones'>
): string | undefined {
  if (typeof startField !== 'string') return undefined
  if (resolved.dateOnlyFields?.includes(startField) === true) return 'UTC'
  return knownTimeZone(resolved.fieldTimeZones?.[startField])
}

/** A zone the runtime knows by its IANA name, else `undefined`. */
function knownTimeZone(zone: string | undefined): string | undefined {
  if (zone === undefined || zone === '') return undefined
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone
  } catch {
    return undefined
  }
}

/**
 * Lift a timeline's Gantt affordances out of its freeform `props` object: the
 * today rule, the dependency connectors (from the declared `dependencyField`,
 * else the table's predecessors link), milestones, the critical path, the
 * summary row and the zone its calendar days are read in.
 *
 * `showToday` is forwarded exactly as declared — `undefined` when absent — so
 * the island can tell "said nothing", which draws the marker, from "said
 * false", which does not. Collapsing it to a boolean here would lose that
 * distinction before its only reader ever sees it.
 *
 * `summary` reaches here already narrowed to the reader: dropped whole when
 * its field or its capacity is a field she may not read
 * (`record-view-for-reader.ts`).
 */
export function liftTimelineGanttProps(
  componentProps: Component['props'],
  resolved: TypeSpecificResolvedInputs
): Record<string, unknown> {
  return {
    showToday: componentProps?.showToday,
    showDependencies: componentProps?.showDependencies,
    dependencyField: componentProps?.dependencyField ?? resolved.timelinePredecessors,
    milestones: componentProps?.milestones,
    criticalPath: componentProps?.criticalPath,
    summary: componentProps?.summary,
    timeZone: timelineTimeZone(componentProps?.startField, resolved),
  }
}
