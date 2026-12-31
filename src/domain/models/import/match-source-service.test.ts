/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isAttachmentField,
  isComputedSourceField,
  isLinkField,
  isUserField,
} from './match-source-service'

const field = (sourceType: string) => ({ sourceId: 'f', name: 'F', sourceType })

describe('what a source field holds', () => {
  test('is read from its type in the source', () => {
    expect(isLinkField('airtable', field('multipleRecordLinks'))).toBe(true)
    expect(isLinkField('airtable', field('singleLineText'))).toBe(false)
    expect(isAttachmentField('airtable', field('multipleAttachments'))).toBe(true)
    expect(isUserField('airtable', field('singleCollaborator'))).toBe(true)
  })

  test('is computed when the source writes it itself', () => {
    expect(isComputedSourceField('airtable', field('createdTime'))).toBe(true)
    expect(isComputedSourceField('airtable', field('autoNumber'))).toBe(true)
    expect(isComputedSourceField('airtable', field('email'))).toBe(false)
  })
})
