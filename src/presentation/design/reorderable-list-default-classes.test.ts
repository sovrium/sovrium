/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeReorderableHandleClasses,
  computeReorderableListClasses,
  computeReorderableRowClasses,
} from './reorderable-list-default-classes'

describe('reorderable-list recipe', () => {
  test('stacks the rows apart, without list bullets', () => {
    const list = computeReorderableListClasses()
    expect(list).toContain('flex-col gap-2')
    expect(list).toContain('list-none')
  })

  test('paints a carried row on the muted surface', () => {
    expect(computeReorderableRowClasses()).toContain('data-[reorder-active=true]:bg-muted')
  })

  test('draws the handle as a ghost icon button that grabs', () => {
    const handle = computeReorderableHandleClasses()
    expect(handle).toContain('size-6')
    expect(handle).toContain('cursor-grab')
    expect(handle).not.toContain('--sv-')
  })
})
