/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A run replaced a person on somebody else's record, that person's account was
 * erased, then the run failed: its undo gives the record everything back but her.
 *
 * This file only declares the cases. A test file per engine runs them, since the
 * modules under test pick their tables by dialect as they are imported.
 */

import { beforeEach, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { undoRunWrites } from '@/application/use-cases/automations/run/undo-run-writes'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { RunWriteJournalMethods } from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { App } from '@/domain/models/app'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** The modules under test, imported once the engine is known. */
const underTest = async () => ({
  ...(await import('./account-purge')),
  ...(await import('./account-purge-authorship')),
  ...(await import('./account-purge-objects')),
  ...(await import('./repositories/automations/automation-run-write-journal-repository-live')),
})

const APP = {
  name: 'desk',
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'assignee', type: 'user' },
        { id: 3, name: 'reviewer', type: 'user', required: true },
        { id: 4, name: 'watchers', type: 'user', allowMultiple: true },
        { id: 5, name: 'edited_by', type: 'updated-by' },
      ],
    },
  ],
} as unknown as App

/** A task's stored columns, the list as its people. */
type Task = Readonly<
  Record<'title' | 'assignee' | 'reviewer' | 'edited_by' | 'updated_at', string> & {
    watchers: readonly string[]
  }
>

const FIRST: Task = {
  title: 'Draft',
  assignee: 'zoe',
  reviewer: 'boss',
  watchers: ['zoe'],
  edited_by: 'boss',
  updated_at: 't0',
}
const SECOND: Task = {
  title: 'Review',
  assignee: 'mia',
  reviewer: 'mia',
  watchers: ['mia', 'zoe'],
  edited_by: 'mia',
  updated_at: 't1',
}
const THIRD: Task = {
  title: 'Sent',
  assignee: 'zoe',
  reviewer: 'zoe',
  watchers: ['boss'],
  edited_by: 'system',
  updated_at: 't2',
}

export const undoAfterErasureCases = (databaseOf: () => DatabaseService) => {
  const run = (query: ReturnType<typeof sql>) =>
    executeRawOn(databaseOf().dialect.kind, databaseOf().client, query)
  const table = (name: string) => databaseOf().dialect.sql.systemTableRef(name)
  const accounts = () => databaseOf().dialect.sql.authTableRef('user')
  const isSqlite = () => databaseOf().dialect.kind === 'sqlite'
  const instant = (ms: number) => (isSqlite() ? ms : new Date(ms).toISOString())

  /** A task's values as the journal keeps them: a list is its stored text on SQLite. */
  const journalled = (task: Task) =>
    isSqlite() ? { ...task, watchers: JSON.stringify(task.watchers) } : task

  /** The run wrote `after` over `before` on task 1. */
  const wrote = (seq: number, before: Task, after: Task) => {
    const previous = JSON.stringify({ before: journalled(before), after: journalled(after) })
    return run(
      sql`INSERT INTO ${table('automation_run_writes')} (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
          VALUES (${`e${String(seq)}`}, 'run-1', ${seq}, 'tasks', '1', 'update', ${previous}, ${previous.length}, ${instant(0)})`
    )
  }
  const task = async (): Promise<Readonly<Record<string, unknown>>> => {
    const [row] = await run(
      sql`SELECT title, assignee, reviewer, watchers, edited_by, updated_at FROM tasks`
    )
    const watchers = row?.['watchers']
    return { ...row, watchers: typeof watchers === 'string' ? JSON.parse(watchers) : watchers }
  }

  /** Erase `userId`, answering the files whose bytes the erasure removes by key. */
  const erase = async (userId: string) => {
    let removed: readonly string[] = []
    const { purgeAccount, resolvePurgeTableAuthorship, liveErasureSeams } = await underTest()
    const outcome = await purgeAccount(
      userId,
      [resolvePurgeTableAuthorship(APP.tables, 'tasks')],
      {
        name: 'desk',
        auth: { strategies: [] },
        runs: { ...APP, automations: [] },
        runsIndexed: true,
      } as unknown as Parameters<typeof purgeAccount>[2],
      {
        ...liveErasureSeams(databaseOf()),
        removeObjects: (_userId, keys) => {
          removed = keys
          return Promise.resolve()
        },
      }
    )
    expect(outcome._tag).toBe('Erased')
    return removed
  }

  const undo = async () => {
    const { runWriteJournalMembers: members } = await underTest()
    const { client, dialect } = databaseOf()
    const store = {
      listRunWrites: members.listRunWrites(client, dialect),
      clearRunWrites: members.clearRunWrites(client, dialect),
      undoRecordWrite: members.undoRecordWrite(client, dialect),
    } as unknown as RunWriteJournalMethods
    return Effect.runPromise(
      undoRunWrites({ store, runId: 'run-1', app: APP }).pipe(
        Effect.provideService(TableRepository, {} as unknown as TableRepository['Service']),
        withinReach(NEUTRAL_REACH)
      )
    )
  }

  beforeEach(async () => {
    for (const name of ['automation_run_writes', 'automation_runs', 'audit_log'])
      await run(sql`DELETE FROM ${table(name)}`)
    await run(sql`DELETE FROM tasks`)
    await run(sql`DELETE FROM ${accounts()}`)
    for (const [id, role] of [
      ['boss', 'admin'],
      ['mia', 'member'],
      ['zoe', 'member'],
    ])
      await run(
        sql`INSERT INTO ${accounts()} (id, name, email, role, created_at, updated_at)
            VALUES (${id}, ${id}, ${`${id}@desk.example`}, ${role}, ${instant(0)}, ${instant(0)})`
      )
    await run(
      sql`INSERT INTO ${table('automation_runs')} (id, automation_id, status, created_at)
          VALUES ('run-1', 'a1', 'running', ${instant(0)})`
    )
    const watchers = isSqlite() ? sql`'["boss"]'` : sql`ARRAY['boss']`
    await run(
      sql`INSERT INTO tasks (title, assignee, reviewer, watchers, edited_by, updated_at)
          VALUES (${THIRD.title}, ${THIRD.assignee}, ${THIRD.reviewer}, ${watchers}, ${THIRD.edited_by}, ${THIRD.updated_at})`
    )
  })

  test('an account still there is given back, as every value the run replaced', async () => {
    await wrote(1, SECOND, THIRD)

    expect(await undo()).toEqual({ undone: 1, left: [] })
    expect(await task()).toEqual(SECOND)
  })

  test('an erased one is not, and the rest of the write is undone', async () => {
    await wrote(1, SECOND, THIRD)
    await erase('mia')

    expect(await undo()).toEqual({ undone: 1, left: [] })
    // A field that cannot be empty keeps who it holds.
    expect(await task()).toEqual({
      ...SECOND,
      assignee: null,
      reviewer: 'zoe',
      watchers: ['zoe'],
      edited_by: null,
    })
  })

  test('nor is she in the columns no key guards', async () => {
    const listed: Task = { ...THIRD, title: 'Review', watchers: ['mia', 'zoe'], edited_by: 'mia' }
    await wrote(1, listed, THIRD)
    await erase('mia')

    expect(await undo()).toEqual({ undone: 1, left: [] })
    expect(await task()).toEqual({ ...listed, watchers: ['zoe'], edited_by: null })
  })

  test('the older writes of the record are undone too', async () => {
    await wrote(1, FIRST, SECOND)
    await wrote(2, SECOND, THIRD)
    await erase('mia')

    expect(await undo()).toEqual({ undone: 2, left: [] })
    expect(await task()).toEqual(FIRST)
  })

  test('a file she sent, replaced by a run that is over, goes with her account', async () => {
    const files = table('file_storage_metadata')
    const bytes = table('file_storage_bytea')
    await run(sql`DELETE FROM ${files}`)
    for (const [id, sender] of [
      ['hers', 'mia'],
      ['theirs', 'zoe'],
    ]) {
      await run(
        sql`INSERT INTO ${files} (id, key, filename, mime_type, size, storage_provider, uploaded_by_id, created_at)
            VALUES (${id}, ${`${id}-scan.pdf`}, 'scan.pdf', 'application/pdf', 1, 'bytea', ${sender}, ${instant(0)})`
      )
      await run(
        sql`INSERT INTO ${bytes} (id, metadata_id, content) VALUES (${`${id}-bytes`}, ${id}, ${new Uint8Array([1])})`
      )
    }
    // The run put another file where hers was, and ended; its journal still names hers.
    const previous = JSON.stringify({
      before: { scan: 'hers-scan.pdf' },
      after: { scan: 'theirs-scan.pdf' },
    })
    await run(
      sql`INSERT INTO ${table('automation_run_writes')} (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
          VALUES ('e1', 'run-1', 1, 'tasks', '1', 'update', ${previous}, ${previous.length}, ${instant(0)})`
    )
    await run(sql`UPDATE ${table('automation_runs')} SET status = 'failed'`)

    expect(await erase('mia')).toEqual(['hers-scan.pdf'])
    expect(await run(sql`SELECT id FROM ${files}`)).toEqual([{ id: 'theirs' }])
    expect(await run(sql`SELECT metadata_id FROM ${bytes}`)).toEqual([{ metadata_id: 'theirs' }])
  })
}
