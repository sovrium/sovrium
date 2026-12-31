/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The data sources around a signature pad, the page's own first, and how the
 * conditions of one name the record of another: by a field of the record around
 * it (`$record.id`), of the page's collection, or by the address segment that
 * record is read by.
 */

import { arrayOf, isRecord, type Raw } from '@/domain/kernel/config-parsing/plain-object'
import { extractParamNames } from '@/domain/kernel/matching/route-matcher'
import { normalizeRouteParamRef } from '@/domain/models/app/pages/route-param-ref'
import type { PadChain } from './pad-places'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'

/** One data source around a pad: the page's own, or a component's. */
export interface Level {
  /** The component declaring it; `undefined` for the page. */
  readonly node: Raw | undefined
  readonly kind: 'collection' | 'single' | 'rows'
  /** The table it reads; `undefined` for a source that is no table. */
  readonly table: string | undefined
  readonly binding: Raw
  /** The segment of the address naming a `single` record, when one does. */
  readonly param: string | undefined
}

const isCondition = (value: unknown): value is DataFilter =>
  isRecord(value) && typeof value['field'] === 'string'

export const conditionsOf = (binding: Raw): readonly DataFilter[] =>
  arrayOf(binding['filter']).filter(isCondition)

const tableNamed = (app: App, name: string | undefined) =>
  app.tables?.find((candidate) => candidate.name === name)

/** The column a segment named `param` is compared with (`routeParamLookupOf`'s rule). */
export const columnOf = (app: App, { table }: Level, param: string): string =>
  tableNamed(app, table)?.fields.some((field) => field.name === param) === true ? param : 'id'

const segmentsOf = ({ path }: Page): readonly string[] =>
  (typeof path === 'string' ? [path] : Object.values(path)).flatMap(extractParamNames)

const levelOf = (page: Page, binding: Raw, node: Raw | undefined): Level => {
  const { table, mode, param } = binding
  const named = typeof table === 'string' ? table : undefined
  const kind = mode === 'single' ? 'single' : 'rows'
  const implied = named !== undefined && segmentsOf(page).includes(named) ? named : undefined
  const segment = typeof param === 'string' ? param : implied
  return { node, kind, table: named, binding, param: kind === 'single' ? segment : undefined }
}

/** The data sources around the pads of `chain`, the page's own first. */
export const levelsAround = (page: Page, chain: PadChain): readonly Level[] => {
  const { collection, dataSource } = page
  const own: readonly Level[] =
    collection !== undefined
      ? [
          {
            ...{ node: undefined, kind: 'collection', table: collection.table },
            ...{ binding: { ...collection }, param: undefined },
          },
        ]
      : isRecord(dataSource)
        ? [levelOf(page, dataSource, undefined)]
        : []
  return [
    ...own,
    ...chain.bound.flatMap((node) =>
      isRecord(node['dataSource']) ? [levelOf(page, node['dataSource'], node)] : []
    ),
  ]
}

/** A condition's link to a record around it: which data source reads that one, and its field. */
export const linkOf = (
  app: App,
  levels: readonly Level[],
  index: number,
  { value }: DataFilter
): { readonly at: number; readonly field: string } | undefined => {
  const around = typeof value === 'string' ? /^\$(record|collection)\.(\w+)$/.exec(value) : null
  if (around !== null && index > 0) {
    return { at: around[1] === 'record' ? index - 1 : 0, field: around[2] ?? 'id' }
  }
  const segment = normalizeRouteParamRef(value)?.name
  if (segment === undefined) return undefined
  const at = levels.findIndex((level, place) => place < index && level.param === segment)
  const level = levels[at]
  return level === undefined ? undefined : { at, field: columnOf(app, level, segment) }
}

/** Whether a condition is read from the address of the page: its query, its window, a segment. */
export const readsAddress = (levels: readonly Level[], { value }: DataFilter): boolean => {
  if (typeof value === 'string' && /^\$(query|window)\./.test(value)) return true
  const segment = normalizeRouteParamRef(value)?.name
  return segment !== undefined && !levels.some((level) => level.param === segment)
}

/** Whether a condition names a record around its data source by anything but one whole value. */
export const linksLoosely = (index: number, { operator, value }: DataFilter): boolean =>
  index > 0 &&
  operator !== 'eq' &&
  JSON.stringify(value ?? '').match(/\$(record|collection)\./) !== null
