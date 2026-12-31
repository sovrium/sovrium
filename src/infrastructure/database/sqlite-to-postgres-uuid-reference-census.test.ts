/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { is } from 'drizzle-orm'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import * as engineSchema from './drizzle/schema'
import { commentReadState } from './drizzle/schema/comment-read-state'
import { UUID_REFERENCE_CENSUS } from './sqlite-to-postgres-uuid-reference-census'

/** A text column whose name says it holds a record's id. */
const NAMES_A_RECORD = /(^|_)(record_ids?|entity_id|resource_id|source_id|source_ref)$/

/**
 * Text columns that match {@link NAMES_A_RECORD} but name no record of an app
 * table, each with the reason. Anything else matching must be in the census.
 */
const SET_ASIDE: Readonly<Record<string, string>> = {
  'system._admin_search_index.entity_id':
    'rewritten on its own (`<table>:<id>` key and its link) by rewriteSearchIndex',
  'auth.oauth_client_resource.resource_id': 'an OAuth resource server, not a record of a table',
}

const engineTables: readonly PgTable[] = [
  ...Object.values(engineSchema as Readonly<Record<string, unknown>>),
  commentReadState,
].flatMap((value) => (is(value, PgTable) ? [value] : []))

const textColumnsNamingARecord = engineTables.flatMap((table) => {
  const config = getTableConfig(table)
  const schema = config.schema ?? 'public'
  return config.columns
    .filter((column) => column.getSQLType().startsWith('text') && NAMES_A_RECORD.test(column.name))
    .map((column) => `${schema}.${config.name}.${column.name}`)
})

const censused = new Set(
  UUID_REFERENCE_CENSUS.map((reference) => {
    const { schema, table } = reference.relation
    const column = reference.kind === 'embedded' ? reference.column : reference.id
    return `${schema}.${table}.${column}`
  })
)

describe('UUID_REFERENCE_CENSUS', () => {
  test('reads the engine schema (a broken walk would make the next check vacuous)', () => {
    expect(engineTables.length).toBeGreaterThan(50)
    expect(textColumnsNamingARecord).toContain('system.record_comments.record_id')
    expect(textColumnsNamingARecord).toContain('system.user_access.record_ids')
    expect(textColumnsNamingARecord).toContain('system.audit_log.resource_id')
  })

  test('lists every engine text column that names a record, or sets it aside with a reason', () => {
    const missing = textColumnsNamingARecord.filter(
      (column) => !censused.has(column) && SET_ASIDE[column] === undefined
    )
    expect(missing).toEqual([])
  })

  test('lists only columns the engine schema declares', () => {
    const declared = new Set(
      engineTables.flatMap((table) => {
        const config = getTableConfig(table)
        return config.columns.map((c) => `${config.schema ?? 'public'}.${config.name}.${c.name}`)
      })
    )
    const tableColumns = UUID_REFERENCE_CENSUS.flatMap((reference) => {
      const { schema, table } = reference.relation
      const base = `${schema}.${table}`
      const own = reference.kind === 'embedded' ? [reference.column] : [reference.id]
      const named = reference.kind === 'embedded' ? [] : [reference.table.column]
      const only =
        reference.kind === 'array' || reference.only === undefined ? [] : [reference.only.column]
      return [...own, ...named, ...only].map((column) => `${base}.${column}`)
    })
    expect(tableColumns.filter((column) => !declared.has(column))).toEqual([])
  })

  test('touches only the engine: the system schema, never an app table', () => {
    const outside = UUID_REFERENCE_CENSUS.map((reference) => reference.relation).filter(
      ({ schema }) => schema !== 'system'
    )
    expect(outside).toEqual([])
  })
})
