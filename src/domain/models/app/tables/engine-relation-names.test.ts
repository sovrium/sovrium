/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  ON_DEMAND_ENGINE_RELATION_NAMES,
  POSTGRES_HELD_ENGINE_RELATION_NAMES,
  REFUSED_ENGINE_RELATION_NAMES,
  WARNED_ENGINE_RELATION_NAMES,
  engineHoldingOf,
  isWarnedEngineRelationName,
  refusedEngineRelationOf,
} from './engine-relation-names'

// Whether the lists EQUAL the engine's schema is the census's question
// (`engine-relation-names-census.test.ts`, in infrastructure); these pin the
// shape every name must have to be compared with a stored table name at all.
const everyName = [...REFUSED_ENGINE_RELATION_NAMES.keys(), ...WARNED_ENGINE_RELATION_NAMES]

describe('the names the engine keeps its own data under', () => {
  test('every name is one a table could be stored under: lowercase, sanitizer-stable', () => {
    for (const name of everyName) expect(sanitizeTableName(name)).toBe(name)
  })

  test('no name repeats the auth_ and system_ prefixes, refused by their own rule', () => {
    expect(everyName.filter((name) => /^(auth|system)_/.test(name))).toEqual([])
  })

  test('the refused and warned lists do not overlap', () => {
    expect(
      [...WARNED_ENGINE_RELATION_NAMES].filter((name) => REFUSED_ENGINE_RELATION_NAMES.has(name))
    ).toEqual([])
  })

  test('the PostgreSQL-held and on-demand names are warned ones', () => {
    for (const name of [...POSTGRES_HELD_ENGINE_RELATION_NAMES, ...ON_DEMAND_ENGINE_RELATION_NAMES])
      expect(WARNED_ENGINE_RELATION_NAMES.has(name)).toBe(true)
  })

  test('no name is refused: the audit log and its indexes are the author’s names', () => {
    expect(REFUSED_ENGINE_RELATION_NAMES.size).toBe(0)
    expect(refusedEngineRelationOf('audit_log')).toBeUndefined()
    expect(refusedEngineRelationOf('AUDIT_LOG_ACTION_IDX')).toBeUndefined()
    expect(refusedEngineRelationOf('audit_log_pkey')).toBeUndefined()
  })

  test('an engine index name or the sqlite_ prefix is warned, letter case ignored', () => {
    expect(isWarnedEngineRelationName('account_userId_idx')).toBe(true)
    expect(isWarnedEngineRelationName('sqlite_stat9')).toBe(true)
    expect(isWarnedEngineRelationName('audit_log_pkey')).toBe(false)
    expect(isWarnedEngineRelationName('idx_webhook_deliveries_created_at')).toBe(true)
    expect(isWarnedEngineRelationName('audit_log')).toBe(false)
    expect(isWarnedEngineRelationName('accounts')).toBe(false)
  })

  test('says where the engine holds a warned name', () => {
    expect(POSTGRES_HELD_ENGINE_RELATION_NAMES.size).toBe(0)
    expect(engineHoldingOf('account_userid_idx')).toBe('sqlite')
    expect(engineHoldingOf('SQLITE_STAT9')).toBe('sqlite')
    expect(engineHoldingOf('audit_log_pkey')).toBeUndefined()
    expect(engineHoldingOf('idx_webhook_deliveries_webhook_name')).toBe('on-demand')
    expect(engineHoldingOf('audit_log')).toBeUndefined()
  })
})
