/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createOpensToEveryone } from './visitor-create-grant-service'

describe('createOpensToEveryone', () => {
  test("is true only for a resolved 'all' create", () => {
    const open = { name: 'leads', permissions: { create: 'all' as const } }
    expect(createOpensToEveryone(open, [open])).toBe(true)
    for (const create of ['authenticated', ['member']] as const) {
      const closed = { name: 'leads', permissions: { create } }
      expect(createOpensToEveryone(closed as never, [closed as never])).toBe(false)
    }
    expect(createOpensToEveryone({ name: 'leads' }, [])).toBe(false)
    expect(createOpensToEveryone(undefined, [])).toBe(false)
  })

  test("follows inheritance to the parent's 'all'", () => {
    const parent = { name: 'leads', permissions: { create: 'all' as const } }
    const child = { name: 'callbacks', permissions: { inherit: 'leads' } }
    expect(createOpensToEveryone(child, [parent, child])).toBe(true)
  })

  test('an inheritance that does not resolve stays closed', () => {
    const orphan = { name: 'callbacks', permissions: { inherit: 'missing' } }
    expect(createOpensToEveryone(orphan, [orphan])).toBe(false)
  })
})
