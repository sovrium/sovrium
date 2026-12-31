/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { claudeDesignIndexSchema } from './adapter-claude-design-index'

/** The index the 0.2.47 artifact type documents for a system kept in files. */
const CONTRACT_SAMPLE = {
  v: 3,
  layout: 'files',
  createdOnFiles: { v: 1, at: '2026-09-14T18:20:00Z' },
  title: 'Acme',
  namespace: 'Acme',
  libraries: [
    { name: 'react', version: '18' },
    { name: 'react-dom', version: '18' },
  ],
  sections: {},
  groups: ['Logos', 'Icons'],
  assetGroups: { Logos: { name: 'Logos', tile: 'l', order: [], files: {} } },
  blobs: {},
  docs: { readme: 'project/README.md', sections: [] },
}

describe('claudeDesignIndexSchema', () => {
  test('decodes the contract sample', () => {
    expect(decodeSafe(claudeDesignIndexSchema)(CONTRACT_SAMPLE).success).toBe(true)
  })

  test('decodes an index with no library, no asset group and a last change', () => {
    const index = {
      ...CONTRACT_SAMPLE,
      libraries: [],
      groups: [],
      assetGroups: {},
      lastChange: { by: 'Claude', at: '2026-10-18T09:00:00Z', via: 'Claude Code' },
    }
    expect(decodeSafe(claudeDesignIndexSchema)(index).success).toBe(true)
  })

  test('keeps a key the page adds', () => {
    const decoded = decodeSafe(claudeDesignIndexSchema)({ ...CONTRACT_SAMPLE, editing: 'off' })
    expect(decoded.success).toBe(true)
  })

  test('refuses a file without the marker', () => {
    const { createdOnFiles: _marker, ...unmarked } = CONTRACT_SAMPLE
    expect(decodeSafe(claudeDesignIndexSchema)(unmarked).success).toBe(false)
    expect(decodeSafe(claudeDesignIndexSchema)({ ...CONTRACT_SAMPLE, v: 2 }).success).toBe(false)
    expect(
      decodeSafe(claudeDesignIndexSchema)({ ...CONTRACT_SAMPLE, layout: 'page' }).success
    ).toBe(false)
  })

  test('refuses a namespace that is not an identifier and a date that is not UTC', () => {
    expect(
      decodeSafe(claudeDesignIndexSchema)({ ...CONTRACT_SAMPLE, namespace: 'harbour-ops' }).success
    ).toBe(false)
    expect(
      decodeSafe(claudeDesignIndexSchema)({
        ...CONTRACT_SAMPLE,
        createdOnFiles: { v: 1, at: '14/09/2026' },
      }).success
    ).toBe(false)
  })

  test('refuses an uploaded asset without its blob id', () => {
    const index = {
      ...CONTRACT_SAMPLE,
      assetGroups: {
        Logos: {
          name: 'Logos',
          order: ['mark.svg'],
          files: { 'mark.svg': { name: 'mark.svg', size: 812, type: 'image/svg+xml' } },
        },
      },
    }
    expect(decodeSafe(claudeDesignIndexSchema)(index).success).toBe(false)
  })
})
