/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { goingBack, takesSomebodysWork } from './assist-history-created'
import { digestOfText } from './config-history-made'

describe('goingBack', () => {
  const point = {
    files: { 'app.yaml': 'r', 'config/a.yaml': 'a' },
    made: { 'config/a.yaml': '1' },
  }

  test('takes away what requests created since, and nothing the point held', () => {
    expect(goingBack(point, { 'config/a.yaml': '1', 'config/b.yaml': '2' })).toEqual({
      ...point,
      removed: ['config/b.yaml'],
    })
  })

  test('leaves a file no request is known to have created', () => {
    expect(goingBack(point, {}).removed).toEqual([])
  })
})

describe('takesSomebodysWork', () => {
  const made = { 'config/b.yaml': digestOfText('name: b') }

  test('is so for a file changed since a request wrote it', () => {
    expect(takesSomebodysWork(['config/b.yaml'], { 'config/b.yaml': 'name: hers' }, made)).toBe(
      true
    )
  })

  test('is not for one as the request left it, nor for one already gone', () => {
    expect(takesSomebodysWork(['config/b.yaml'], { 'config/b.yaml': 'name: b' }, made)).toBe(false)
    expect(takesSomebodysWork(['config/b.yaml'], {}, made)).toBe(false)
  })
})
