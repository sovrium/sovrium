/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { canAgentReadKnowledgeTable, filterAgentKnowledgeTables } from './rag-knowledge-access'

describe('canAgentReadKnowledgeTable', () => {
  test('admins can read any table (admin override)', () => {
    expect(canAgentReadKnowledgeTable('admin', undefined)).toBe(true)
    expect(canAgentReadKnowledgeTable('admin', ['member'])).toBe(true)
    expect(canAgentReadKnowledgeTable('admin', 'all')).toBe(true)
  })

  test("'all' and 'authenticated' grant access to any agent role", () => {
    expect(canAgentReadKnowledgeTable('viewer', 'all')).toBe(true)
    expect(canAgentReadKnowledgeTable('viewer', 'authenticated')).toBe(true)
    expect(canAgentReadKnowledgeTable('member', 'all')).toBe(true)
  })

  test('explicit role list requires the agent role to be present', () => {
    expect(canAgentReadKnowledgeTable('member', ['member', 'editor'])).toBe(true)
    expect(canAgentReadKnowledgeTable('viewer', ['member', 'editor'])).toBe(false)
    expect(canAgentReadKnowledgeTable('editor', ['editor'])).toBe(true)
  })

  test('absent read permission allows member but denies viewer', () => {
    expect(canAgentReadKnowledgeTable('member', undefined)).toBe(true)
    expect(canAgentReadKnowledgeTable('viewer', undefined)).toBe(false)
  })
})

describe('filterAgentKnowledgeTables', () => {
  const tables = [
    { name: 'public_docs', permissions: { read: 'all' } },
    { name: 'team_notes', permissions: { read: ['member'] } },
    { name: 'admin_logs', permissions: { read: ['admin'] } },
  ] as const

  test('returns the agent unchanged when it has no knowledge tables', () => {
    const noKnowledge = { role: 'member' }
    expect(filterAgentKnowledgeTables(noKnowledge, tables)).toBe(noKnowledge)

    const emptyTables = { role: 'member', knowledge: { tables: [] } }
    expect(filterAgentKnowledgeTables(emptyTables, tables)).toBe(emptyTables)
  })

  test('drops tables the agent role cannot read, keeping the rest', () => {
    const agent = {
      role: 'member',
      knowledge: {
        tables: [
          { table: 'public_docs', fields: ['body'] },
          { table: 'team_notes', fields: ['body'] },
          { table: 'admin_logs', fields: ['body'] },
        ],
      },
    }

    const result = filterAgentKnowledgeTables(agent, tables)

    expect(result.knowledge.tables.map((t) => t.table)).toEqual(['public_docs', 'team_notes'])
  })

  test('keeps tables not declared in the schema (RBAC only, not existence)', () => {
    const agent = {
      role: 'viewer',
      knowledge: { tables: [{ table: 'unknown_table', fields: ['body'] }] },
    }

    const result = filterAgentKnowledgeTables(agent, tables)

    expect(result.knowledge.tables.map((t) => t.table)).toEqual(['unknown_table'])
  })

  test("defaults to 'member' role when the agent role is absent", () => {
    const agent = {
      knowledge: {
        tables: [
          { table: 'team_notes', fields: ['body'] },
          { table: 'admin_logs', fields: ['body'] },
        ],
      },
    }

    const result = filterAgentKnowledgeTables(agent, tables)

    // member can read team_notes but not admin_logs
    expect(result.knowledge.tables.map((t) => t.table)).toEqual(['team_notes'])
  })

  test('admins keep every declared table', () => {
    const agent = {
      role: 'admin',
      knowledge: {
        tables: [
          { table: 'team_notes', fields: ['body'] },
          { table: 'admin_logs', fields: ['body'] },
        ],
      },
    }

    const result = filterAgentKnowledgeTables(agent, tables)

    expect(result.knowledge.tables).toHaveLength(2)
  })

  test('preserves filter metadata on retained table entries', () => {
    const agent = {
      role: 'member',
      knowledge: {
        tables: [{ table: 'team_notes', fields: ['body'], filter: { status: 'published' } }],
      },
    }

    const result = filterAgentKnowledgeTables(agent, tables)

    expect(result.knowledge.tables[0]?.filter).toEqual({ status: 'published' })
  })
})

describe('canAgentReadKnowledgeTable — the app top role is admin-equivalent', () => {
  const app = { auth: { roles: [{ name: 'engineer', level: 80 }] } }

  test('an agent on the top role reads a table whose grant does not name it', () => {
    expect(canAgentReadKnowledgeTable('engineer', ['member'], app)).toBe(true)
  })

  test('without the app, the same role is judged on the grant alone', () => {
    expect(canAgentReadKnowledgeTable('engineer', ['member'])).toBe(false)
  })
})
