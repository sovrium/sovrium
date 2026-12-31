/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EXPORT_NODE_ID_KEY } from '@/domain/models/app/pages/node-identity'
import { nodeMarkupAttributes } from './node-markup-attributes'

describe('nodeMarkupAttributes', () => {
  test('a node with no medium and no export id carries no mark', () => {
    expect(nodeMarkupAttributes({ type: 'text', content: 'Hello' })).toEqual({})
    expect(nodeMarkupAttributes({ type: 'text', visibility: { roles: ['manager'] } })).toEqual({})
  })

  test('media: print marks the node as on paper only', () => {
    expect(nodeMarkupAttributes({ type: 'text', visibility: { media: 'print' } })).toEqual({
      'data-print-only': '',
    })
  })

  test('media: screen marks the node as on screen only', () => {
    expect(
      nodeMarkupAttributes({ type: 'text', visibility: { media: 'screen', when: 'authenticated' } })
    ).toEqual({ 'data-screen-only': '' })
  })

  test('the id a page export wrote on the node rides beside its medium', () => {
    expect(
      nodeMarkupAttributes({
        type: 'text',
        [EXPORT_NODE_ID_KEY]: 'n-1',
        visibility: { media: 'print' },
      })
    ).toEqual({ 'data-sovrium-id': 'n-1', 'data-print-only': '' })
  })

  test('a medium outside the list marks nothing', () => {
    expect(nodeMarkupAttributes({ type: 'text', visibility: { media: 'tv' } })).toEqual({})
  })

  test('anything that is not a node marks nothing', () => {
    expect(nodeMarkupAttributes(undefined)).toEqual({})
    expect(nodeMarkupAttributes('text')).toEqual({})
  })
})
