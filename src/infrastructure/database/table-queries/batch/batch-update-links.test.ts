/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { Effect } from 'effect'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { junctionKeyColumns } from '@/infrastructure/database/sql/sql-junction-tables'
import {
  beyondOrganizations,
  type TenantTransactionOn,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { NO_BATCH, announcedOf, withBatchLinks, type BatchRecordLinks } from './batch-update-links'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

/** Three articles, the first filed under label 1. */
const desk = () => {
  const sqlite = new Database(':memory:')
  const [article, label] = junctionKeyColumns('articles', 'labels')
  sqlite.run('CREATE TABLE articles (id INTEGER PRIMARY KEY, title TEXT)')
  sqlite.run(
    `CREATE TABLE articles_labels (${article} INTEGER, ${label} INTEGER, PRIMARY KEY (${article}, ${label}))`
  )
  sqlite.run("INSERT INTO articles (id, title) VALUES (1, 'Incident review'), (2, 'Release notes')")
  sqlite.run(`INSERT INTO articles_labels (${article}, ${label}) VALUES (1, 1)`)
  const on: TenantTransactionOn = {
    tx: drizzle({ client: sqlite }) as unknown as Readonly<PortableTx>,
    dialect: beyondOrganizations(dialectOf('sqlite')),
  }
  const labelsOf = (id: number) =>
    (
      sqlite
        .query(`SELECT ${label} AS l FROM articles_labels WHERE ${article} = ? ORDER BY 1`)
        .all(id) as { l: number }[]
    ).map((row) => row.l)
  return { on, labelsOf }
}

const adding = (...ids: readonly number[]): BatchRecordLinks => ({
  links: [{ relatedTable: 'labels', relatedIds: ids, linkTable: 'articles_labels' }],
  unlinks: [],
})

const removing = (...ids: readonly number[]): BatchRecordLinks => ({
  links: [],
  unlinks: [{ relatedTable: 'labels', relatedIds: ids, linkTable: 'articles_labels' }],
})

/** The row a batch wrote for `id`, as its UPDATE answered it. */
const wrote = (id: string, title: string): CommittedRowChange => ({
  tableName: 'articles',
  event: 'update',
  recordId: id,
  row: { id: Number(id), title },
  previous: { id: Number(id), title: 'before' },
})

const link = (
  on: TenantTransactionOn,
  ids: readonly string[],
  links: Readonly<Record<string, BatchRecordLinks>> | undefined,
  rows: readonly CommittedRowChange[] = []
) =>
  Effect.runPromise(
    withBatchLinks(on, 'articles', { updates: ids.map((id) => ({ id })), links }, rows)
  )

describe('withBatchLinks', () => {
  test('a batch naming no list is answered as its rows were written', async () => {
    const { on } = desk()
    const rows = [wrote('1', 'Incident review 2')]
    const linked = await link(on, ['1'], undefined, rows)
    expect(linked.written).toBe(rows)
    expect(announcedOf(linked)).toBe(rows)
    expect(linked.answered).toEqual([{ id: 1, title: 'Incident review 2' }])
  })

  test('a record naming only a list keeps its row, gains its links and is announced', async () => {
    const { on, labelsOf } = desk()
    const linked = await link(on, ['2'], { '2': adding(2, 3) })
    expect(labelsOf(2)).toEqual([2, 3])
    expect(linked.written).toEqual([])
    expect(linked.announced).toEqual([
      {
        tableName: 'articles',
        event: 'update',
        recordId: '2',
        row: { id: 2, title: 'Release notes' },
        previous: { id: 2, title: 'Release notes' },
      },
    ])
    expect(linked.answered).toEqual([{ id: 2, title: 'Release notes' }])
  })

  test('a list naming only links the record has changes nothing and announces nothing', async () => {
    const { on, labelsOf } = desk()
    const linked = await link(on, ['1'], { '1': adding(1) })
    expect(labelsOf(1)).toEqual([1])
    expect(linked.announced).toEqual([])
    // It is answered all the same: the record exists and was named.
    expect(linked.answered).toEqual([{ id: 1, title: 'Incident review' }])
  })

  test('a written row whose links changed is announced as read after, and logged as written', async () => {
    const { on, labelsOf } = desk()
    const rows = [wrote('1', 'as the update answered it')]
    const linked = await link(on, ['1'], { '1': removing(1) }, rows)
    expect(labelsOf(1)).toEqual([])
    expect(linked.written).toBe(rows)
    expect(linked.announced.map((change) => change.row)).toEqual([
      { id: 1, title: 'Incident review' },
    ])
    expect(linked.announced[0]?.previous).toEqual({ id: 1, title: 'before' })
  })

  test('an id that matches no row is skipped, and the order asked is kept', async () => {
    const { on, labelsOf } = desk()
    const linked = await link(
      on,
      ['9', '2', '1', '2'],
      { '9': adding(1), '2': adding(2), '1': adding(3) },
      []
    )
    expect(labelsOf(9)).toEqual([])
    expect(linked.announced.map((change) => change.recordId)).toEqual(['2', '1'])
    expect(linked.answered.map((row) => row['id'])).toEqual([2, 1])
  })

  test('a batch that names nothing writes nothing', () => {
    expect(NO_BATCH).toEqual({ written: [], announced: [], answered: [] })
  })
})
