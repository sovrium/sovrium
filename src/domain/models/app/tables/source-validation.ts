/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isOutsideTable, OUTSIDE_FIELD_TYPES, sourceDeclaresWrite } from './source-service'
import type { App } from '../app'
import type { OutsideWrite } from './source-service'

/**
 * What a table whose rows live in an outside database may declare, judged at
 * validate and at start. The engine does not own such a table: it creates,
 * migrates and indexes nothing there, sees no change made there, and joins no
 * two databases, so every declaration that would need one of those is refused
 * here, naming the table.
 */

type AppTable = NonNullable<App['tables']>[number]
type AppField = AppTable['fields'][number]

/** The SQL connection kinds a table source may name. */
const SQL_SOURCE_KINDS: ReadonlySet<string> = new Set(['postgres', 'mysql'])

/** Table keys an outside table does not have, in the order they are reported. */
const ENGINE_TABLE_KEYS = [
  'unique',
  'comments',
  'templates',
  'retention',
  'cellColors',
  'dateDependencies',
  'calendarFeed',
  'webhooks',
] as const

/** Field keys an outside table's fields do not have. */
const ENGINE_FIELD_KEYS = ['unique', 'encrypted', 'writeOnly', 'translatable'] as const

/** The field types that read another table's rows. */
const LINKING_FIELD_TYPES: ReadonlySet<string> = new Set(['relationship', 'lookup', 'rollup'])

/** The write each table permission needs. */
const PERMISSION_WRITES: readonly OutsideWrite[] = ['create', 'update', 'delete']

const declares = (node: object, key: string): boolean => {
  const value = (node as Readonly<Record<string, unknown>>)[key]
  return value !== undefined && value !== false
}

const connectionIssue = (app: App, table: AppTable): string | undefined => {
  const name = table.source?.connection ?? ''
  const connection = (app.connections ?? []).find((candidate) => candidate.name === name)
  if (connection === undefined) {
    return `Table '${table.name}' reads its rows from connection '${name}', which does not exist.`
  }
  if (connection.type === 'mysql') {
    return `Table '${table.name}' reads its rows from connection '${name}', a mysql connection: this version reads outside tables from PostgreSQL only.`
  }
  return SQL_SOURCE_KINDS.has(connection.type)
    ? undefined
    : `Table '${table.name}' reads its rows from connection '${name}', which is a ${connection.type} connection: a table source needs a postgres or mysql connection.`
}

const fieldTypeIssue = (table: AppTable): string | undefined => {
  const refused = table.fields.find((field) => !OUTSIDE_FIELD_TYPES.has(field.type))
  return refused === undefined
    ? undefined
    : `Field '${refused.name}' of table '${table.name}' is a ${refused.type} field: a table whose rows live in an outside database holds only text, long text, email, URL, phone, integer, decimal, currency, percentage, checkbox, date, date and time, single select and JSON fields.`
}

const refusedKeyIssue = (table: AppTable): string | undefined => {
  const tableKey = ENGINE_TABLE_KEYS.find((key) => declares(table, key))
  const fieldKey =
    tableKey ?? ENGINE_FIELD_KEYS.find((key) => table.fields.some((f) => declares(f, key)))
  return fieldKey === undefined
    ? undefined
    : `Table '${table.name}' declares ${fieldKey}, which a table whose rows live in an outside database does not have.`
}

/** The roles a permission value names, as the refusal prints them. */
const rolesOf = (value: unknown): string =>
  Array.isArray(value) ? value.map(String).join(', ') : String(value)

/**
 * A data-protection rule is applied where the engine reads and writes its own
 * rows; rows read from or written to another database pass none of its
 * detectors, so a rule there would promise a mask or a block nothing applies.
 */
const dataProtectionIssue = (table: AppTable): string | undefined =>
  (table.dataProtection ?? []).length === 0
    ? undefined
    : `Table '${table.name}' declares dataProtection, which a table whose rows live in an outside database does not have: no rule masks or blocks a value read from or written to that database. Remove the key, or keep the values that need it in a table the app stores.`

const permissionIssue = (table: AppTable): string | undefined => {
  const { source } = table
  if (source === undefined) return undefined
  const permissions = (table.permissions ?? {}) as Readonly<Record<string, unknown>>
  const refused = PERMISSION_WRITES.find(
    (write) => permissions[write] !== undefined && !sourceDeclaresWrite(source, write)
  )
  return refused === undefined
    ? undefined
    : `Table '${table.name}' grants ${refused} to ${rolesOf(permissions[refused])}, but its source does not declare the ${refused} write: add it to source.write, or remove the permission.`
}

const personalDataIssue = (table: AppTable): string | undefined => {
  const personal = table.source?.personalData
  if (table.source === undefined || personal === undefined) return undefined
  const field = table.fields.find((candidate) => candidate.name === personal.userField)
  if (field?.type !== 'email') {
    return `source.personalData.userField '${personal.userField}' of table '${table.name}' is not an email field of the table.`
  }
  const needed: OutsideWrite = personal.erasure === 'delete' ? 'delete' : 'update'
  return sourceDeclaresWrite(table.source, needed)
    ? undefined
    : `Table '${table.name}' erases a person's rows by ${personal.erasure}, which needs the ${needed} write in its source.`
}

/** The refusals one outside table earns on its own, the first only. */
const ownIssue = (app: App, table: AppTable): string | undefined =>
  connectionIssue(app, table) ??
  fieldTypeIssue(table) ??
  refusedKeyIssue(table) ??
  dataProtectionIssue(table) ??
  permissionIssue(table) ??
  personalDataIssue(table)

/** The table a linking field reads, when it names one. */
const linkedTableOf = (field: AppField, table: AppTable): string | undefined => {
  if (!LINKING_FIELD_TYPES.has(field.type)) return undefined
  const related = (field as Readonly<Record<string, unknown>>)['relatedTable']
  if (typeof related === 'string') return related
  const through = (field as Readonly<Record<string, unknown>>)['relationshipField']
  const link = table.fields.find((candidate) => candidate.name === through)
  const linked =
    link === undefined ? undefined : (link as Readonly<Record<string, unknown>>)['relatedTable']
  return typeof linked === 'string' ? linked : undefined
}

/** A relationship, lookup or rollup of any table reaching an outside one. */
const linkIssues = (app: App, outside: ReadonlySet<string>): readonly string[] =>
  (app.tables ?? []).flatMap((table) =>
    table.fields.flatMap((field) => {
      const linked = linkedTableOf(field, table)
      return linked !== undefined && outside.has(linked)
        ? [
            `Field '${field.name}' of table '${table.name}' links to table '${linked}', whose rows live in an outside database: a relationship, lookup or rollup cannot join two databases.`,
          ]
        : []
    })
  )

/**
 * One automation's record or comment trigger: the automation and the table it
 * watches; `on` is `records` when absent.
 */
export interface RecordTriggerOn {
  readonly automation: string
  readonly table: string
  readonly on?: 'records' | 'comments'
}

/**
 * A record trigger on an outside table, whose changes the app never sees, and
 * a comment trigger on one, which has no comments.
 */
const triggerIssues = (
  triggers: readonly RecordTriggerOn[],
  outside: ReadonlySet<string>
): readonly string[] =>
  triggers
    .filter((trigger) => outside.has(trigger.table))
    .map(({ automation, table, on }) =>
      on === 'comments'
        ? `Automation '${automation}' starts on the comments of table '${table}', whose rows live in an outside database: an outside table has no comments.`
        : `Automation '${automation}' starts on the records of table '${table}', whose rows live in an outside database: the app does not see changes made there.`
    )

/**
 * Every refusal the app's outside tables earn: each table's own, then a link
 * to one of them from any table, then a record trigger on one (`triggers`, the
 * record triggers of the app's automations). Empty for an app that declares none.
 */
export const validateOutsideTableSources = (
  app: App,
  triggers: readonly RecordTriggerOn[]
): readonly string[] => {
  const outsideTables = (app.tables ?? []).filter(isOutsideTable)
  if (outsideTables.length === 0) return []
  const outside = new Set(outsideTables.map((table) => table.name))
  const own = outsideTables.flatMap((table) => {
    const issue = ownIssue(app, table)
    return issue === undefined ? [] : [issue]
  })
  return [...own, ...linkIssues(app, outside), ...triggerIssues(triggers, outside)]
}
