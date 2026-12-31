/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applyDisplayNameGuard } from './display-name-guard'

/** The guard reads only `ctx.path` and `ctx.body`; a structural stand-in suffices. */
const run = (path: string, body: unknown): unknown => {
  applyDisplayNameGuard({ path, body } as unknown as Parameters<typeof applyDisplayNameGuard>[0])
  return body
}

const hostile = '<img src=x onerror=alert(1)>Ada <b>Lovelace</b>'

describe('applyDisplayNameGuard', () => {
  test.each([['/sign-up/email'], ['/update-user']])('%s strips tags from body.name', (path) => {
    expect(run(path, { name: hostile })).toEqual({ name: 'Ada Lovelace' })
  })

  test('/admin/create-user strips body.name and body.data.name', () => {
    expect(run('/admin/create-user', { name: hostile, data: { name: hostile } })).toEqual({
      name: 'Ada Lovelace',
      data: { name: 'Ada Lovelace' },
    })
  })

  test('/admin/update-user strips body.data.name', () => {
    expect(run('/admin/update-user', { userId: 'u1', data: { name: hostile } })).toEqual({
      userId: 'u1',
      data: { name: 'Ada Lovelace' },
    })
  })

  test('entities are decoded: the stored name is plain text, escaped at each sink', () => {
    expect(run('/update-user', { name: 'Tom &amp; Jerry' })).toEqual({ name: 'Tom & Jerry' })
  })

  test('other paths, an absent name and a non-string name pass through untouched', () => {
    expect(run('/sign-in/email', { name: hostile })).toEqual({ name: hostile })
    expect(run('/update-user', { image: null })).toEqual({ image: null })
    expect(run('/admin/update-user', { data: 'nope' })).toEqual({ data: 'nope' })
    expect(run('/update-user', { name: 42 })).toEqual({ name: 42 })
    expect(run('/update-user', undefined)).toBeUndefined()
  })
})
