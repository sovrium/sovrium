/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stampRequestId } from './render-error-pages'

describe('stampRequestId', () => {
  test('names the request id in the head of the document', () => {
    expect(stampRequestId('<html><head><title>x</title></head><body></body></html>', 'a1-b2')).toBe(
      '<html><head><title>x</title><meta name="sovrium-request-id" content="a1-b2"></head><body></body></html>'
    )
  })

  test('escapes the id, so it can never close the attribute', () => {
    expect(stampRequestId('<head></head>', '"><script>$&</script>')).toBe(
      '<head><meta name="sovrium-request-id" content="&quot;&gt;&lt;script&gt;$&amp;&lt;/script&gt;"></head>'
    )
  })

  test('leaves a document without an id, or without a head, as it is', () => {
    expect(stampRequestId('<head></head>', undefined)).toBe('<head></head>')
    expect(stampRequestId('<p>bare</p>', 'a1')).toBe('<p>bare</p>')
  })
})
