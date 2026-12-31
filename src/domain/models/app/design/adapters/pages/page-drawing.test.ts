/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  pageExportStampSchema,
  pageNodeIdSchema,
} from '@/domain/models/api/admin/design-system/page-design-tree'
import { addedNodeIdOf, isAddedNodeId, PAGE_IMPORT_FORMATS } from './page-drawing'

describe('added node ids', () => {
  test('are valid path ids that no page node can carry', () => {
    const id = addedNodeIdOf('dashboard', 2)
    expect(id).toBe('dashboard:/added/2')
    expect(decodeSafe(pageNodeIdSchema)(id).success).toBe(true)
    expect(isAddedNodeId(id)).toBe(true)
    expect(isAddedNodeId('dashboard:/components/0')).toBe(false)
    expect(isAddedNodeId('dashboard:/components/0/children/added')).toBe(false)
  })
})

describe('the shared contract', () => {
  test('names the three page drawing formats', () => {
    expect(PAGE_IMPORT_FORMATS).toEqual(['claude-design', 'figma', 'penpot'])
  })

  test('decodes an export stamp and refuses a malformed hash', () => {
    const entry = { id: 'dashboard:/components/0', key: 'title', contentHash: 'a'.repeat(64) }
    expect(decodeSafe(pageExportStampSchema)([entry]).success).toBe(true)
    expect(decodeSafe(pageExportStampSchema)([{ ...entry, contentHash: 'nope' }]).success).toBe(
      false
    )
  })
})
