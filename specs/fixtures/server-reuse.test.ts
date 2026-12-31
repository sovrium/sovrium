/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { assertReuseCompatible, reuseRefusal, serverReuseKey } from './server-reuse'

const SCHEMA = { name: 'app', tables: [{ id: 1, name: 'tasks', fields: [] }] }

describe('serverReuseKey', () => {
  test('is independent of key order, at every depth', () => {
    const a = serverReuseKey({
      schema: { name: 'app', tables: [] },
      options: { env: { A: '1', B: '2' }, useAi: false },
      runtime: 'bun run src/cli/index.ts',
    })
    const b = serverReuseKey({
      schema: { tables: [], name: 'app' },
      options: { useAi: false, env: { B: '2', A: '1' } },
      runtime: 'bun run src/cli/index.ts',
    })
    expect(a).toBe(b)
  })

  test('ignores reuseIfSame itself and undefined members', () => {
    const base = serverReuseKey({ schema: SCHEMA, options: {}, runtime: 'inprocess' })
    expect(
      serverReuseKey({
        schema: SCHEMA,
        options: { reuseIfSame: true, env: undefined },
        runtime: 'inprocess',
      })
    ).toBe(base)
    expect(serverReuseKey({ schema: SCHEMA, options: undefined, runtime: 'inprocess' })).toBe(base)
  })

  test('changes with the schema, any option, or the runtime', () => {
    const base = serverReuseKey({ schema: SCHEMA, options: {}, runtime: 'inprocess' })
    expect(
      serverReuseKey({ schema: { ...SCHEMA, name: 'b' }, options: {}, runtime: 'inprocess' })
    ).not.toBe(base)
    expect(
      serverReuseKey({ schema: SCHEMA, options: { env: { X: '1' } }, runtime: 'inprocess' })
    ).not.toBe(base)
    expect(serverReuseKey({ schema: SCHEMA, options: {}, runtime: '/repo/sovrium' })).not.toBe(base)
    // Array order is meaningful (tables, fields, strategies): never sorted.
    expect(
      serverReuseKey({ schema: { list: [1, 2] }, options: {}, runtime: 'inprocess' })
    ).not.toBe(serverReuseKey({ schema: { list: [2, 1] }, options: {}, runtime: 'inprocess' }))
  })
})

describe('reuseRefusal', () => {
  const key = serverReuseKey({ schema: SCHEMA, options: {}, runtime: 'inprocess' })

  test('reuses only a live server booted with the same key', () => {
    expect(reuseRefusal({ key, invalidated: false }, key)).toBeUndefined()
  })

  test('boots when nothing runs yet, the server was invalidated, or the key differs', () => {
    expect(reuseRefusal(undefined, key)).toContain('no server')
    expect(reuseRefusal({ key, invalidated: true }, key)).toContain('exited or was stopped')
    expect(reuseRefusal({ key: 'other', invalidated: false }, key)).toContain('differ')
  })
})

describe('assertReuseCompatible', () => {
  test('refuses the options that exist to force a real boot', () => {
    expect(() => assertReuseCompatible({ freshDatabase: true })).toThrow(/freshDatabase/)
    expect(() => assertReuseCompatible({ stopPreviousFirst: true })).toThrow(/stopPreviousFirst/)
    expect(() => assertReuseCompatible({})).not.toThrow()
    expect(() => assertReuseCompatible(undefined)).not.toThrow()
  })
})
