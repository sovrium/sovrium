/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fileNamingColumnsOf } from './file-naming-columns-service'

describe('fileNamingColumnsOf', () => {
  test('names the attachment fields and the rich texts, and no other', () => {
    expect(
      fileNamingColumnsOf([
        { name: 'title', type: 'single-line-text' },
        { name: 'document', type: 'single-attachment' },
        { name: 'terms', type: 'rich-text' },
        { name: 'extras', type: 'multiple-attachments' },
        { name: 'signed', type: 'signature' },
      ])
    ).toEqual({ attachments: ['document', 'extras'], texts: ['terms'] })
  })

  test('names none for a table with no field', () => {
    expect(fileNamingColumnsOf(undefined)).toEqual({ attachments: [], texts: [] })
  })
})
