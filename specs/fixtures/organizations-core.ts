/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure half of `startTenantApp` (`./organizations.ts`): the statements that write
 * two customer organisations on either database, the marker words of their records, and
 * the message a helper stops with when it needs a part the engine under test lacks.
 * Free of Playwright, so a Bun unit test covers it without a boot.
 */

import type { DatabaseDialect } from './dialect-parameterize'
import type { OrganizationRole } from '@/domain/models/app/auth/organizations-service'

/** The column holding the organisation of a row, on customer and engine tables alike (ADR-185 D5). */
export const ORGANIZATION_COLUMN = 'organization_id'

/** One statement and its bound values. */
export interface Statement {
  readonly sql: string
  readonly params: readonly unknown[]
}

// --- What the engine may lack ---------------------------------------------------

/**
 * The error a helper stops with when the engine lacks a part it writes to. A
 * spec that ends on it is RED for the missing part, and says which one.
 */
export const missingEnginePiece = (piece: string): Error =>
  new Error(`This helper needs ${piece}, and the engine under test does not have it (ADR-185).`)

/**
 * The error of a contract route that did not succeed. A 404 is also what a missing
 * route answers, so the message names the contract.
 */
export const unsuccessfulAnswer = (
  request: string,
  answer: { readonly status: number; readonly body: string }
): Error =>
  new Error(
    `${request} answered ${answer.status}: ${answer.body.slice(0, 300) || '(no body)'}. ` +
      `This helper expects it to succeed; the route is part of tenant mode (ADR-185). ` +
      `To assert a refusal, send the request through the person's own \`request\`.`
  )

// --- Names and values on each database ---------------------------------------

const quoted = (identifier: string): string => `"${identifier.replaceAll('"', '""')}"`

/**
 * A table as each database spells it. An engine table is written with its
 * schema (`auth.member`), which SQLite folds into the name (`auth_member`); a
 * table of the app is written as its bare physical name.
 */
export const tableReference = (dialect: DatabaseDialect, table: string): string =>
  dialect === 'sqlite' ? quoted(table.replace('.', '_')) : table.split('.', 2).map(quoted).join('.')

/**
 * A value as each database stores it. SQLite keeps an engine date as a number
 * of milliseconds, a boolean as 0 or 1, and a list or an object as JSON text.
 */
export const storedValue = (dialect: DatabaseDialect, value: unknown): unknown => {
  if (value instanceof Date) return dialect === 'sqlite' ? value.getTime() : value.toISOString()
  if (dialect !== 'sqlite') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  return typeof value === 'object' && value !== null ? JSON.stringify(value) : value
}

const placeholder = (dialect: DatabaseDialect, index: number): string =>
  dialect === 'sqlite' ? '?' : `$${index + 1}`

type Row = Readonly<Record<string, unknown>>

/** Insert one row, every value bound, and give its `id` back. */
export const insertRow = (dialect: DatabaseDialect, table: string, row: Row): Statement => {
  const columns = Object.keys(row)
  return {
    sql:
      `INSERT INTO ${tableReference(dialect, table)} (${columns.map(quoted).join(', ')}) ` +
      `VALUES (${columns.map((_, index) => placeholder(dialect, index)).join(', ')}) RETURNING id`,
    params: columns.map((column) => storedValue(dialect, row[column])),
  }
}

const matching = (dialect: DatabaseDialect, row: Row, from = 0): string =>
  Object.keys(row)
    .map((column, index) => `${quoted(column)} = ${placeholder(dialect, from + index)}`)
    .join(' AND ')

const valuesOf = (dialect: DatabaseDialect, row: Row): readonly unknown[] =>
  Object.values(row).map((value) => storedValue(dialect, value))

/** Change every row matching `where`. */
export const updateRows = (
  dialect: DatabaseDialect,
  table: string,
  change: Row,
  where: Row
): Statement => ({
  sql:
    `UPDATE ${tableReference(dialect, table)} SET ` +
    `${Object.keys(change)
      .map((column, index) => `${quoted(column)} = ${placeholder(dialect, index)}`)
      .join(', ')} WHERE ${matching(dialect, where, Object.keys(change).length)}`,
  params: [...valuesOf(dialect, change), ...valuesOf(dialect, where)],
})

/** Read the rows matching `where`, or every row. */
export const selectRows = (
  dialect: DatabaseDialect,
  table: string,
  where: Row = {}
): Statement => ({
  sql:
    `SELECT * FROM ${tableReference(dialect, table)}` +
    (Object.keys(where).length === 0 ? '' : ` WHERE ${matching(dialect, where)}`),
  params: valuesOf(dialect, where),
})

/** Every table holding a column of this name, as `selectRows` takes it. */
export const tablesHolding = (dialect: DatabaseDialect, column: string): Statement =>
  dialect === 'sqlite'
    ? {
        sql:
          `SELECT m.name AS "table" FROM sqlite_master m JOIN pragma_table_info(m.name) c ` +
          `WHERE m.type = 'table' AND c.name = ? ORDER BY m.name`,
        params: [column],
      }
    : {
        sql:
          `SELECT CASE WHEN c.table_schema = 'public' THEN c.table_name ` +
          `ELSE c.table_schema || '.' || c.table_name END AS "table" ` +
          `FROM information_schema.columns c JOIN information_schema.tables t ` +
          `ON t.table_schema = c.table_schema AND t.table_name = c.table_name ` +
          `WHERE t.table_type = 'BASE TABLE' AND c.column_name = $1 ` +
          `AND c.table_schema NOT IN ('information_schema', 'pg_catalog') ORDER BY 1`,
        params: [column],
      }

/** Whether a list `tablesHolding` answered names this table. */
export const holds = (
  dialect: DatabaseDialect,
  tables: readonly string[],
  table: string
): boolean => tables.includes(dialect === 'sqlite' ? table.replace('.', '_') : table)

// --- The rows of an organisation ---------------------------------------------

/** An organisation as the scene knows it. */
export interface SceneOrganization {
  readonly id: string
  readonly name: string
}

/**
 * The organisation row, as Better Auth's plugin writes it. SQLite fills in
 * neither the id nor the date on its own, so both are given on each database.
 */
export const organizationRow = (dialect: DatabaseDialect, organization: SceneOrganization) =>
  insertRow(dialect, 'auth.organization', {
    id: organization.id,
    name: organization.name,
    slug: organization.id,
    created_at: new Date(),
  })

/** The row saying a person belongs to an organisation, with her role there. */
export const memberRow = (
  dialect: DatabaseDialect,
  member: {
    readonly organization: SceneOrganization
    readonly userId: string
    readonly role: OrganizationRole
  }
) =>
  insertRow(dialect, 'auth.member', {
    id: crypto.randomUUID(),
    organization_id: member.organization.id,
    user_id: member.userId,
    role: member.role,
    created_at: new Date(),
  })

// --- Marker words ------------------------------------------------------------

/** The two organisations every scene starts with. */
export type OrganizationKey = 'a' | 'b'

/**
 * The word each organisation's records carry. Neither contains the other, nor
 * appears in an organisation's name or a person's address, so finding one
 * anywhere means a record was served.
 */
const MARKER_WORDS: Readonly<Record<OrganizationKey, string>> = {
  a: 'quartzite',
  b: 'feldspar',
}

/**
 * The marker of an organisation's record in a table: one word, letters and
 * digits only, so a full-text search finds it whole.
 */
export const markerOf = (organization: OrganizationKey, table: string): string =>
  `${MARKER_WORDS[organization]}${table.toLowerCase().replace(/[^a-z0-9]/g, '')}`
