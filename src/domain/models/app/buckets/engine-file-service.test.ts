/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { engineOwnerOf } from './engine-file-service'

describe('engineOwnerOf', () => {
  test('a chat, comment or signing file follows its feature in every bucket', () => {
    for (const bucket of ['system', 'contracts']) {
      expect(engineOwnerOf(bucket, 'ai-chat/0f5c')).toBe('chat')
      expect(engineOwnerOf(bucket, 'record-comments/0f5c/quote.pdf')).toBe('comment')
      expect(engineOwnerOf(bucket, 'Signature-Evidence/requests/r-1/signed.pdf')).toBe('signature')
    }
  })

  test('a screenshot follows its run in the system bucket alone', () => {
    expect(engineOwnerOf('system', 'browser-runs/r-1/01-home.png')).toBe('run-screenshot')
    expect(engineOwnerOf('captures', 'browser-runs/r-1/01-home.png')).toBeUndefined()
  })

  test("any other file is the bucket's", () => {
    expect(engineOwnerOf('system', '8f1e-signature-evidence.pdf')).toBeUndefined()
    expect(engineOwnerOf('contracts', 'public/logo.png')).toBeUndefined()
  })
})
