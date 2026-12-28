/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an API key limited to some records of one table (`scope.records`)
 * reaches in each table of the app: the records it names, the records whose own
 * relationship field links to one of them, and nothing of any other table. A
 * table common to every organisation stays readable, and is never written.
 *
 * Pure: which rows of a linking table hold a link is a read, made by the
 * application (`key-record-reach.ts`) from the links listed here.
 */

import { belongsToOrganizations, servesOrganizations } from '../auth/organizations-service'
import { findTableByName } from './table-lookup-service'
import type { RowReadAdmission } from './row-read-admission-service'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'
import type { App } from '@/domain/models/app'

/** The records a key is limited to. */
export type KeyRecords = NonNullable<ApiKeyScopeAnswer['records']>

/** A relationship field of a table that points at the table the key names. */
export interface KeyLinkField {
  readonly name: string
  /** Its links live in a link table rather than in a column of the row. */
  readonly manyToMany: boolean
}

/** What the key reaches in one table. */
export type KeyTableReach =
  /** Every row its owner reads: a table common to every organisation. */
  | { readonly kind: 'shared' }
  /** The records it names. */
  | { readonly kind: 'named' }
  /** The rows holding a link to one of them, through one of these fields. */
  | { readonly kind: 'linking'; readonly links: readonly KeyLinkField[] }
  | { readonly kind: 'closed' }

type LinkingField = {
  readonly name: string
  readonly type: string
  readonly relatedTable?: unknown
  readonly relationType?: unknown
}

/**
 * The fields of `tableName` whose own value links a row to `target`. A
 * one-to-many field holds no link of its own: the related rows do.
 */
const linkFieldsTo = (app: App, tableName: string, target: string): readonly KeyLinkField[] =>
  ((findTableByName(app.tables, tableName)?.fields ?? []) as readonly LinkingField[])
    .filter(
      (field) =>
        field.type === 'relationship' &&
        field.relatedTable === target &&
        field.relationType !== 'one-to-many'
    )
    .map((field) => ({ name: field.name, manyToMany: field.relationType === 'many-to-many' }))

/** What a key limited to `records` reaches in `tableName`. */
export const keyTableReach = (app: App, tableName: string, records: KeyRecords): KeyTableReach => {
  if (tableName === records.table) return { kind: 'named' }
  const links = linkFieldsTo(app, tableName, records.table)
  if (links.length > 0) return { kind: 'linking', links }
  const shared =
    servesOrganizations(app) &&
    findTableByName(app.tables, tableName) !== undefined &&
    !belongsToOrganizations(app, tableName)
  return shared ? { kind: 'shared' } : { kind: 'closed' }
}

/** The rows both `admission` and a key reaching `ids` admit. */
export const admissionWithin = (
  admission: RowReadAdmission,
  ids: readonly string[]
): RowReadAdmission => {
  if (admission.kind === 'no-row') return admission
  if (admission.kind === 'every-row') return { kind: 'granted-rows', ids }
  const reached = new Set(ids)
  return { kind: 'granted-rows', ids: admission.ids.filter((id) => reached.has(id)) }
}

/** The record ids a relationship value names, whatever form a write sends it in. */
const linkedIdsOf = (value: unknown): readonly string[] =>
  (Array.isArray(value) ? value : [value])
    .filter((item) => item !== null && item !== undefined && item !== '')
    .map((item) =>
      typeof item === 'object' ? String((item as { readonly id?: unknown }).id) : String(item)
    )

/** Whether the values of `links` in `fields` name only records of the key. */
const linksStayWithin = (
  links: readonly KeyLinkField[],
  fields: Readonly<Record<string, unknown>>,
  records: KeyRecords
): boolean =>
  links.every((link) => linkedIdsOf(fields[link.name]).every((id) => records.ids.includes(id)))

/**
 * Whether a key limited to `records` may add a record holding `fields` to
 * `tableName`: only to a table linking to its own, and only linked to a record
 * it names, so what it adds is one it reaches.
 */
export const keyMayAddRecord = (
  app: App,
  tableName: string,
  fields: Readonly<Record<string, unknown>>,
  records: KeyRecords
): boolean => {
  const reach = keyTableReach(app, tableName, records)
  if (reach.kind !== 'linking') return false
  return (
    linksStayWithin(reach.links, fields, records) &&
    reach.links.some((link) => linkedIdsOf(fields[link.name]).length > 0)
  )
}

/**
 * Whether `fields` links a record of the named table to another through a link
 * table the other side reads as its own link: the key would then reach a record
 * it did not.
 */
const linksARecordIn = (
  app: App,
  fields: Readonly<Record<string, unknown>>,
  records: KeyRecords
): boolean =>
  ((findTableByName(app.tables, records.table)?.fields ?? []) as readonly LinkingField[]).some(
    (field) =>
      field.type === 'relationship' &&
      field.relationType === 'many-to-many' &&
      typeof field.relatedTable === 'string' &&
      field.relatedTable !== records.table &&
      linkedIdsOf(fields[field.name]).length > 0 &&
      linkFieldsTo(app, field.relatedTable, records.table).some(({ manyToMany }) => manyToMany)
  )

/**
 * Whether a key limited to `records` may write `fields` onto a row of
 * `tableName` it reaches: never in a shared table, never a link to a record it
 * does not name, and never a link that would bring another record within its
 * reach. Whether it reaches the row is asked apart.
 */
export const keyMayWriteFields = (
  app: App,
  tableName: string,
  fields: Readonly<Record<string, unknown>>,
  records: KeyRecords
): boolean => {
  const reach = keyTableReach(app, tableName, records)
  if (reach.kind === 'named') return !linksARecordIn(app, fields, records)
  return reach.kind === 'linking' && linksStayWithin(reach.links, fields, records)
}
