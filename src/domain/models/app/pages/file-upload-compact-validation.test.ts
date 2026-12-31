/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

const pageWith = (upload: Readonly<Record<string, unknown>>) => ({
  name: 'contracts',
  path: '/contracts',
  components: [{ type: 'container', children: [{ type: 'file-upload', ...upload }] }],
})

describe('collectPageBindingViolations — compact file upload', () => {
  test('refuses compact together with dropZone, naming both keys', () => {
    const [violation, ...rest] = collectPageBindingViolations(
      pageWith({ compact: true, dropZone: true })
    )
    expect(rest).toEqual([])
    expect(violation).toContain('compact: true and dropZone: true')
  })

  test('accepts compact alone, a drop zone alone, and neither', () => {
    for (const upload of [
      { compact: true },
      { dropZone: true },
      { compact: false, dropZone: true },
      {},
    ]) {
      expect(collectPageBindingViolations(pageWith(upload))).toEqual([])
    }
  })
})
