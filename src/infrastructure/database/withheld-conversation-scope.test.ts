/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { aiConversations } from '@/infrastructure/database/drizzle/schema-sqlite/ai'
import { agentsThatReadFilesFor, shownConversations } from './withheld-conversation-scope'
import type { PortableDb } from '@/infrastructure/database'

/** A store of four talks: no agent, a file agent, one that read a file before, one that quotes a call. */
const store = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  client.run('PRAGMA foreign_keys = OFF')
  const read = JSON.stringify([{ id: 'c1', name: 'computer.read', outcome: 'ok' }])
  const typed = JSON.stringify([
    { name: 'ask_user', elicitation: { message: '"name":"computer.read"', state: 'cancelled' } },
  ])
  for (const [id, agent, calls] of [
    ['lunch', null, null],
    ['contract', 'contract-filer', null],
    ['before', 'archivist', read],
    ['typed', 'front-desk', typed],
  ] as const) {
    client.run(
      `INSERT INTO system_ai_conversations (id, user_id, agent_name, created_at, updated_at)
       VALUES (?, 'user-adele', ?, 0, 0)`,
      [id, agent]
    )
    client.run(
      `INSERT INTO system_ai_messages (id, conversation_id, role, content, tool_calls, created_at)
       VALUES (?, ?, 'assistant', 'x', ?, 0)`,
      [`m-${id}`, id, calls]
    )
  }
  return orm
}

/** The talks shown when `withheld` is withheld. */
const talks = () => {
  const orm = store()
  return (withheld: Parameters<typeof shownConversations>[1]) =>
    orm
      .select({ id: aiConversations.id })
      .from(aiConversations)
      .where(shownConversations(orm as unknown as PortableDb, withheld))
      .all()
      .map(({ id }) => id)
      .toSorted()
}

describe('shownConversations', () => {
  test('leaves out the talks of a file agent, and any where a file tool ran', () => {
    expect(talks()({ agents: ['contract-filer'] })).toEqual(['lunch', 'typed'])
  })

  test('judges by the calls alone once no agent holds a file tool', () => {
    expect(talks()({ agents: [] })).toEqual(['contract', 'lunch', 'typed'])
  })

  test('shows every talk when nothing is withheld', () => {
    expect(talks()(undefined)).toHaveLength(4)
  })
})

describe('agentsThatReadFilesFor', () => {
  test('names the agents a file tool ran with in her own talks, and no other', async () => {
    const db = store() as unknown as PortableDb
    expect(await agentsThatReadFilesFor(db, 'user-adele')).toEqual(['archivist'])
    expect(await agentsThatReadFilesFor(db, 'user-bruno')).toEqual([])
  })
})
