/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { APPROVAL_LOCK_REFUSAL } from '@/domain/errors/approval-lock-error'
import { lockedLinkTablesOf, lockedTablesOf } from '../schema/approval-locks-step'
import { approvalLinkLockInstall } from './approval-link-lock-triggers'
import { approvalLockInstall } from './approval-lock-triggers'
import type { App } from '@/domain/models/app'

/** Whose records a freeze of a whole table holds, in an app serving organisations and in one that does not. */

const studio = (auth: object): App =>
  ({
    name: 'print-studio',
    auth,
    tables: [
      {
        name: 'jobs',
        fields: [
          { name: 'title', type: 'single-line-text' },
          {
            name: 'papers',
            type: 'relationship',
            relatedTable: 'papers',
            relationType: 'many-to-many',
          },
        ],
      },
      { name: 'papers', fields: [{ name: 'label', type: 'single-line-text' }] },
    ],
    automations: [
      {
        name: 'close-the-month',
        trigger: { type: 'manual' },
        actions: [
          {
            name: 'ask',
            type: 'approval',
            operator: 'request',
            props: { tables: { names: ['jobs', 'papers'], lock: true } },
          },
        ],
      },
    ],
  }) as unknown as App

const SERVING = studio({ organizations: { sharedTables: ['papers'] } })
const PLAIN = studio({})

const statementsOf = (app: App, dialect: 'sqlite' | 'postgres') => [
  ...lockedTablesOf(app).flatMap(
    ({ table, kinds }) => approvalLockInstall(table.name, table.name, dialect, kinds).statements
  ),
  ...lockedLinkTablesOf(app).flatMap(
    ({ relation, ends }) => approvalLinkLockInstall(relation, ends, dialect).statements
  ),
]

const linkLockNamesOf = (app: App, dialect: 'sqlite' | 'postgres') =>
  lockedLinkTablesOf(app).flatMap(
    ({ relation, ends }) => approvalLinkLockInstall(relation, ends, dialect).triggerNames
  )

describe('the freeze of a table', () => {
  test('reads no organisation in an app serving none, nor on a table they share', () => {
    for (const dialect of ['sqlite', 'postgres'] as const) {
      expect(statementsOf(PLAIN, dialect).join('\n')).not.toMatch(/freeze_scope|organization_id/)
      const shared = lockedTablesOf(SERVING).find(({ table }) => table.name === 'papers')
      const statements = approvalLockInstall('papers', 'papers', dialect, shared!.kinds).statements
      expect(statements).toEqual(
        approvalLockInstall('papers', 'papers', dialect, { record: false, table: true }).statements
      )
      expect(statementsOf(SERVING, dialect).join('\n')).toContain('freeze_scope')
    }
  })

  test('changes the name of the lock of the links with the app, and keeps it for a plain one', () => {
    for (const dialect of ['sqlite', 'postgres'] as const) {
      const [plain, serving] = [linkLockNamesOf(PLAIN, dialect), linkLockNamesOf(SERVING, dialect)]
      expect(serving).toHaveLength(plain.length)
      expect(serving.filter((name) => plain.includes(name))).toEqual([])
      expect(linkLockNamesOf(studio({}), dialect)).toEqual(plain)
    }
  })

  test('holds the links of the records of the organisation that asked, and no other', () => {
    const db = new Database(':memory:')
    db.run('CREATE TABLE jobs (id INTEGER PRIMARY KEY, title TEXT, organization_id TEXT)')
    db.run('CREATE TABLE jobs_papers (job_id INTEGER, paper_id INTEGER)')
    db.run('CREATE TABLE system_automation_runs (id TEXT, status TEXT)')
    db.run('CREATE TABLE system_automation_approval_requests (id TEXT, run_id TEXT, status TEXT)')
    db.run(
      'CREATE TABLE system_automation_approval_tables (request_id TEXT, table_name TEXT, lock INTEGER, freeze_scope TEXT)'
    )
    db.run("INSERT INTO jobs VALUES (1, 'Poster', 'quartzite'), (2, 'Leaflet', 'feldspar')")
    db.run("INSERT INTO system_automation_runs VALUES ('r1', 'waiting-approval')")
    db.run("INSERT INTO system_automation_approval_requests VALUES ('a1', 'r1', 'pending')")
    db.run("INSERT INTO system_automation_approval_tables VALUES ('a1', 'jobs', 1, 'quartzite')")
    const kinds = { record: false, table: true, owned: true } as const
    approvalLinkLockInstall(
      'jobs_papers',
      [{ tableName: 'jobs', column: 'job_id', kinds, owner: 'jobs' }],
      'sqlite'
    ).statements.forEach((statement) => db.run(statement))
    expect(() => db.run('INSERT INTO jobs_papers VALUES (1, 1)')).toThrow(APPROVAL_LOCK_REFUSAL)
    db.run('INSERT INTO jobs_papers VALUES (2, 1)')
    expect(db.query('SELECT job_id FROM jobs_papers').all()).toEqual([{ job_id: 2 }])
  })
})
