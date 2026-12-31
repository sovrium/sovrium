/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectEngineNameRefusals, engineNameRefusals } from './engine-relation-name-validation'

const plain = (name: string) => ({ name, fields: [] })
const manyToMany = (relatedTable: string) => ({
  name: 'links',
  type: 'relationship',
  relationType: 'many-to-many',
  relatedTable,
})

describe('engineNameRefusals', () => {
  test('refuses a table under an engine index name, naming it and asking for another name', () => {
    expect(engineNameRefusals([plain('leads'), plain('account_userid_idx')])).toEqual([
      'Table "account_userid_idx" is stored as "account_userid_idx", a name reserved for the engine on SQLite. Rename the table.',
    ])
  })

  test('folds the name first, and counts the sqlite_ prefix', () => {
    expect(engineNameRefusals([plain('Account UserId Idx')])).toHaveLength(1)
    expect(engineNameRefusals([plain('sqlite_stat9')])).toHaveLength(1)
  })

  test('covers a link table and a stored view', () => {
    const refusals = engineNameRefusals([
      { name: 'sqlite', fields: [manyToMany('stat9')] },
      plain('stat9'),
      { name: 'leads', views: [{ id: 'session_userid_idx' }] },
    ])
    expect(refusals).toEqual([
      'The many-to-many link "sqlite"."links" → "stat9" stores its links in "sqlite_stat9", a name reserved for the engine on SQLite. Rename one of the tables.',
      'The view "session_userid_idx" of the table "leads" is stored as "session_userid_idx", a name reserved for the engine on SQLite. Rename the view.',
    ])
  })

  test('says where the engine holds a name held only once the app declares a webhook', () => {
    expect(engineNameRefusals([plain('idx_webhook_deliveries_webhook_name')])).toEqual([
      'Table "idx_webhook_deliveries_webhook_name" is stored as "idx_webhook_deliveries_webhook_name", a name reserved for the engine once the app declares a webhook. Rename the table.',
    ])
  })

  test('names no release', () => {
    for (const refusal of engineNameRefusals([plain('account_userid_idx'), plain('sqlite_x')])) {
      expect(refusal).not.toMatch(/refused from|deprecated|\d+\.\d+\.\d+/)
    }
  })

  test('says nothing about a name the engine does not keep in the app namespace', () => {
    expect(
      engineNameRefusals([plain('audit_log'), plain('audit_log_pkey'), plain('leads')])
    ).toEqual([])
  })
})

describe('collectEngineNameRefusals', () => {
  test('reads the config as written', () => {
    expect(
      collectEngineNameRefusals({
        tables: [{ id: 1, name: 'sqlite_stat9', fields: [{ id: 1, name: 'note' }] }],
      })
    ).toEqual([
      'Table "sqlite_stat9" is stored as "sqlite_stat9", a name reserved for the engine on SQLite. Rename the table.',
    ])
  })

  test('ignores whatever is not a config it can read', () => {
    expect(collectEngineNameRefusals(undefined)).toEqual([])
    expect(collectEngineNameRefusals({ tables: 'nope' })).toEqual([])
    expect(collectEngineNameRefusals({ tables: [{ id: 1 }, 'x'] })).toEqual([])
  })
})
