/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeAppRenderChecksum } from './app-render-checksum'
import type { App } from '@/domain/models/app'

/** Build a minimal App-shaped object for checksum tests. */
const makeApp = (overrides: Partial<App>): App =>
  ({ name: 'Test App', ...overrides }) as unknown as App

describe('computeAppRenderChecksum', () => {
  test('returns a 64-character lowercase SHA-256 hex string', () => {
    const checksum = computeAppRenderChecksum(makeApp({}))
    expect(checksum).toMatch(/^[0-9a-f]{64}$/)
  })

  test('is deterministic for identical content', () => {
    const a = makeApp({ pages: [{ name: 'Home', path: '/', components: [] }] as never })
    const b = makeApp({ pages: [{ name: 'Home', path: '/', components: [] }] as never })
    expect(computeAppRenderChecksum(a)).toBe(computeAppRenderChecksum(b))
  })

  test('is independent of object-key insertion order', () => {
    const a = makeApp({
      design: { colors: { primary: '#fff' }, typeScale: { families: { sans: 'Inter' } } } as never,
    })
    const b = makeApp({
      design: { typeScale: { families: { sans: 'Inter' } }, colors: { primary: '#fff' } } as never,
    })
    expect(computeAppRenderChecksum(a)).toBe(computeAppRenderChecksum(b))
  })

  test('changes when page content changes', () => {
    const before = makeApp({ pages: [{ name: 'Home', path: '/', components: [] }] as never })
    const after = makeApp({
      pages: [{ name: 'Home', path: '/', components: [{ type: 'text' }] }] as never,
    })
    expect(computeAppRenderChecksum(before)).not.toBe(computeAppRenderChecksum(after))
  })

  test('changes when theme changes', () => {
    const before = makeApp({ design: { colors: { primary: '#000' } } as never })
    const after = makeApp({ design: { colors: { primary: '#fff' } } as never })
    expect(computeAppRenderChecksum(before)).not.toBe(computeAppRenderChecksum(after))
  })

  test('changes when a form changes', () => {
    const before = makeApp({ forms: [{ name: 'contact', fields: [{ label: 'Name' }] }] as never })
    const after = makeApp({
      forms: [{ name: 'contact', fields: [{ label: 'Full name' }] }] as never,
    })
    expect(computeAppRenderChecksum(before)).not.toBe(computeAppRenderChecksum(after))
  })

  test('does NOT change for table-only edits (tables are not render-affecting)', () => {
    const shared = { pages: [{ name: 'Home', path: '/', components: [] }] as never }
    const before = makeApp({ ...shared, tables: [{ name: 'users' }] as never })
    const after = makeApp({ ...shared, tables: [{ name: 'users' }, { name: 'posts' }] as never })
    expect(computeAppRenderChecksum(before)).toBe(computeAppRenderChecksum(after))
  })

  test('returns the identical string for repeated calls on the same reference (memoized)', () => {
    const app = makeApp({ pages: [{ name: 'Home', path: '/', components: [] }] as never })
    const first = computeAppRenderChecksum(app)
    expect(computeAppRenderChecksum(app)).toBe(first)
    expect(computeAppRenderChecksum(app)).toBe(first)
  })

  test('memoization is per reference, not per content: two equal apps each compute correctly', () => {
    const a = makeApp({ design: { colors: { primary: '#123456' } } as never })
    const b = makeApp({ design: { colors: { primary: '#123456' } } as never })
    // Warm a's memo entry first, then confirm b (a distinct reference) still
    // hashes to the same value rather than colliding with or missing a's entry.
    const warmed = computeAppRenderChecksum(a)
    expect(computeAppRenderChecksum(b)).toBe(warmed)
  })
})
