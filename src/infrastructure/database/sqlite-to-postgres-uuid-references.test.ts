/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  UUID_REFERENCE_CENSUS,
  type EmbeddedReference,
  type UuidReference,
} from './sqlite-to-postgres-uuid-reference-census'
import {
  namesStatement,
  namesUuidTable,
  normaliseUuidReferences,
  rewriteStatement,
  SQLITE_HEX_UUID,
} from './sqlite-to-postgres-uuid-references'
import type { Sql } from './sqlite-to-postgres-copy-statements'

const HEX = 'd9894ba2f39c6a15b22415c8f670b552'

const find = (schema: string, table: string, column: string): UuidReference => {
  const found = UUID_REFERENCE_CENSUS.find(
    (reference) =>
      reference.relation.schema === schema &&
      reference.relation.table === table &&
      (reference.kind === 'embedded' ? reference.column : reference.id) === column
  )
  if (found === undefined) throw new Error(`${schema}.${table}.${column} is not in the census`)
  return found
}

const auditLog = find('system', 'audit_log', 'resource_id')
const sourceId = find('system', 'ai_embeddings', 'source_id') as EmbeddedReference
const sourceRef = find('system', 'ai_embeddings', 'source_ref') as EmbeddedReference

/** The four groups the SQL reads from an embedded reference, read the same way here. */
const groupsOf = (reference: EmbeddedReference, value: string) => {
  const match = new RegExp(reference.pattern).exec(value)
  return match === null ? undefined : match.slice(1, 5)
}

describe('the audit log', () => {
  test('rewrites a record resource whose table, read from its metadata, is UUID-keyed', () => {
    const statement = rewriteStatement(auditLog, ['clients'])
    expect(statement.text).toContain(
      'UPDATE "system"."audit_log" SET "resource_id" = "resource_id"::uuid::text'
    )
    expect(statement.text).toContain('"metadata" ->> $2::text IN ($3)')
    expect(statement.text).toContain('AND "resource_type" = $4')
    expect(statement.params).toEqual([SQLITE_HEX_UUID, 'table', 'clients', 'table.record'])
  })

  test('asks for the table names of record resources only', () => {
    const statement = namesStatement(auditLog)
    expect(statement.text).toContain(
      'SELECT DISTINCT "metadata" ->> $2::text AS name FROM "system"."audit_log"'
    )
    expect(statement.text).toContain('AND "resource_type" = $3')
    expect(statement.params).toEqual([SQLITE_HEX_UUID, 'table', 'table.record'])
  })
})

describe('the AI embeddings', () => {
  test('find the table and the id inside a source id, the agent name holding colons or not', () => {
    expect(groupsOf(sourceId, `table-agent:support:clients:${HEX}`)).toEqual([
      'table-agent:support:clients:',
      'clients',
      HEX,
      '',
    ])
    expect(groupsOf(sourceId, `table-agent:a:b:clients:${HEX}`)?.[1]).toBe('clients')
    expect(groupsOf(sourceId, 'table-agent:support:clients:42')).toBeUndefined()
  })

  test('find the table, the id and the chunk inside a source ref', () => {
    expect(groupsOf(sourceRef, `table:clients:${HEX}:3`)).toEqual([
      'table:clients:',
      'clients',
      HEX,
      ':3',
    ])
    expect(
      groupsOf(sourceRef, 'table:clients:a1b2c3d4-0000-4000-8000-000000000000:0')
    ).toBeUndefined()
  })

  test('rewrite only the id segment of a table source, for the tables named', () => {
    const statement = rewriteStatement(sourceRef, ['clients', 'Deals'])
    expect(statement.text).toContain('SET "source_ref" = s.g[1] || s.g[3]::uuid::text || s.g[4]')
    expect(statement.text).toContain('s.g[2] IN ($2, $3)')
    expect(statement.text).toContain('AND "source_type" = $4')
    expect(statement.params).toEqual([sourceRef.pattern, 'clients', 'Deals', 'table'])
  })
})

describe('an access list', () => {
  test('rewrites each 32-hex entry of the list and keeps its order', () => {
    const statement = rewriteStatement(find('system', 'user_access', 'record_ids'), ['clients'])
    expect(statement.text).toContain('WITH ORDINALITY')
    expect(statement.text).toContain('ORDER BY e.n')
    expect(statement.text).toContain('"table_slug" IN ($2)')
    expect(statement.params).toEqual([SQLITE_HEX_UUID, 'clients'])
  })
})

/** A transaction that answers the catalog and the name queries, and records the rest. */
const fakeTransaction = (answers: {
  readonly uuidTables: readonly string[]
  readonly present: (schema: string, table: string) => boolean
  readonly names: (text: string) => readonly string[]
  /** The config snapshot's tables, as `{ id, name }` rows. */
  readonly tableIds?: readonly { readonly id: string; readonly name: string }[]
}) => {
  const written: { text: string; params: readonly unknown[] }[] = []
  const tx = {
    unsafe: async (text: string, params: readonly unknown[] = []) => {
      if (text.includes("column_name = 'id' AND data_type = 'uuid'")) {
        return answers.uuidTables.map((name) => ({ name }))
      }
      if (text.includes('jsonb_array_elements')) return answers.tableIds ?? []
      if (text.includes('information_schema.tables')) {
        return answers.present(String(params[0]), String(params[1])) ? [{ '?column?': 1 }] : []
      }
      if (text.trimStart().startsWith('SELECT DISTINCT')) {
        return answers.names(text).map((name) => ({ name }))
      }
      written.push({ text, params })
      return []
    },
  }
  return { tx: tx as unknown as Sql, written }
}

describe('normaliseUuidReferences', () => {
  test('rewrites the audit log and the embeddings for a UUID-keyed table, not for another', async () => {
    const { tx, written } = fakeTransaction({
      uuidTables: ['clients_base'],
      present: () => true,
      names: (text) =>
        text.includes('audit_log') || text.includes('ai_embeddings') ? ['Clients', 'tasks'] : [],
    })
    await normaliseUuidReferences(tx, [auditLog, sourceId, sourceRef])
    expect(written.map((statement) => statement.text.split('\n')[0]?.trim())).toEqual([
      expect.stringContaining('UPDATE "system"."audit_log"'),
      expect.stringContaining('UPDATE "system"."ai_embeddings"'),
      expect.stringContaining('UPDATE "system"."ai_embeddings"'),
    ])
    // Only the UUID-keyed table's stored name is bound, never `tasks`.
    expect(written.flatMap((statement) => statement.params)).not.toContain('tasks')
    expect(written[0]?.params).toContain('Clients')
  })

  test('skips a relation the database does not hold, such as one created on first use', async () => {
    const { tx, written } = fakeTransaction({
      uuidTables: ['clients'],
      present: (_schema, table) => table !== 'comment_read_state',
      names: () => ['clients'],
    })
    await normaliseUuidReferences(tx, [find('system', 'comment_read_state', 'record_id')])
    expect(written.filter((statement) => statement.text.includes('comment_read_state'))).toEqual([])
  })

  test('does nothing when no table is keyed by uuid', async () => {
    const { tx, written } = fakeTransaction({
      uuidTables: [],
      present: () => true,
      names: () => ['clients'],
    })
    await normaliseUuidReferences(tx)
    expect(written).toEqual([])
  })

  test('rewrites a reference stored under the table id, as a post through /api/tables/<id> keeps it', async () => {
    const { tx, written } = fakeTransaction({
      uuidTables: ['clients'],
      present: () => true,
      names: (text) => (text.includes('comment_read_state') ? ['1', '2'] : []),
      tableIds: [
        { id: '1', name: 'Clients' },
        { id: '2', name: 'tasks' },
      ],
    })
    await normaliseUuidReferences(tx, [find('system', 'comment_read_state', 'record_id')])
    const rewrites = written.filter((statement) => statement.text.includes('comment_read_state'))
    expect(rewrites).toHaveLength(1)
    // The UUID-keyed table's id is bound as it is stored, never the other table's.
    expect(rewrites[0]?.params).toContain('1')
    expect(rewrites[0]?.params).not.toContain('2')
  })
})

describe('namesUuidTable', () => {
  const uuidTables = new Set(['clients'])
  const tableIds = new Map([
    ['1', 'clients'],
    ['2', 'tasks'],
  ])

  test('matches a stored table by its name, sanitized', () => {
    expect(namesUuidTable('Clients', uuidTables)).toBe(true)
    expect(namesUuidTable('tasks', uuidTables)).toBe(false)
  })

  test('matches a stored table by its id through the config map', () => {
    expect(namesUuidTable('1', uuidTables, tableIds)).toBe(true)
    expect(namesUuidTable('2', uuidTables, tableIds)).toBe(false)
  })

  test('an id the config does not name is read as a name, which no table has', () => {
    expect(namesUuidTable('9', uuidTables, tableIds)).toBe(false)
  })
})
