/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { resolveRagAcceleration } from './rag-acceleration'

describe('resolveRagAcceleration', () => {
  it('defaults both toggles OFF when env is empty (frugal-by-default)', () => {
    expect(resolveRagAcceleration({})).toEqual({ sqliteVec: false, fts5Hybrid: false })
  })

  it('enables sqliteVec on RAG_SQLITE_VEC=on', () => {
    const config = resolveRagAcceleration({ RAG_SQLITE_VEC: 'on' })
    expect(config.sqliteVec).toBe(true)
    expect(config.fts5Hybrid).toBe(false)
  })

  it('enables fts5Hybrid on RAG_SQLITE_FTS5=on', () => {
    const config = resolveRagAcceleration({ RAG_SQLITE_VEC: 'on', RAG_SQLITE_FTS5: 'on' })
    expect(config).toEqual({ sqliteVec: true, fts5Hybrid: true })
  })

  it('accepts the case-insensitive truthy aliases on / true / 1', () => {
    for (const raw of ['on', 'ON', 'On', 'true', 'TRUE', '1']) {
      expect(resolveRagAcceleration({ RAG_SQLITE_VEC: raw }).sqliteVec).toBe(true)
    }
  })

  it('treats off / unrecognised / whitespace as OFF (frugal default)', () => {
    for (const raw of ['off', 'OFF', 'false', '0', 'yes', 'enabled', '', '   ']) {
      expect(resolveRagAcceleration({ RAG_SQLITE_VEC: raw }).sqliteVec).toBe(false)
    }
  })

  it('trims surrounding whitespace before matching', () => {
    expect(resolveRagAcceleration({ RAG_SQLITE_VEC: '  on  ' }).sqliteVec).toBe(true)
  })

  it('resolves each toggle independently', () => {
    expect(resolveRagAcceleration({ RAG_SQLITE_FTS5: 'on' })).toEqual({
      sqliteVec: false,
      fts5Hybrid: true,
    })
  })
})
