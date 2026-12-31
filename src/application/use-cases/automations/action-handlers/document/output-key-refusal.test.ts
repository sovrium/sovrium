/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { authoredKeyRefusal } from './output-key-refusal'

describe('authoredKeyRefusal', () => {
  test('accepts a plain relative key', () => {
    expect(authoredKeyRefusal('contracts/offer.pdf')).toBeUndefined()
  })

  test('refuses a key with a dot segment or a leading slash', () => {
    expect(authoredKeyRefusal('../offer.pdf')).toContain('relative key')
    expect(authoredKeyRefusal('/offer.pdf')).toContain('relative key')
  })

  test('refuses a key under a signing request evidence, signed document and proof alike', () => {
    for (const name of ['signed.pdf', 'proof.pdf', 'document.pdf']) {
      expect(authoredKeyRefusal(`signature-evidence/requests/r-1/${name}`)).toContain(
        'signing evidence'
      )
    }
  })
})
