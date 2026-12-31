/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { refuseTallySource, tallyTarget } from './tally'

describe('the Tally source', () => {
  test('reads a form id and refuses anything else', () => {
    expect(refuseTallySource('wMd2pX')).toBeUndefined()
    expect(refuseTallySource('wMd2pX/../x')).toContain('tally:<formId>')
  })

  test('pins the API version whose list shapes the fetcher reads', () => {
    expect(tallyTarget('tok').headers).toEqual({
      authorization: 'Bearer tok',
      'tally-version': '2025-02-01',
    })
  })
})
