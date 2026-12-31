/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { designSystemDocumentSchema, SOVRIUM_EXTENSION_KEY } from './design-system'

describe('designSystemDocumentSchema', () => {
  /** The smallest document the generator may legally emit. */
  const minimalDocument = {
    $description: 'Design system for test-app',
    color: {
      signature: {
        $type: 'color' as const,
        $value: { colorSpace: 'srgb', components: [0.42, 0.498, 0.369], hex: '#6b7f5e' },
      },
    },
    spacing: {
      section: { $type: 'dimension' as const, $value: { value: 4, unit: 'rem' as const } },
    },
    radius: {},
    breakpoint: {},
    font: { body: { $type: 'fontFamily' as const, $value: 'Inter' } },
    typography: {},
    duration: {},
    $extensions: { [SOVRIUM_EXTENSION_KEY]: { principles: ['Restraint over ornament'] } },
  }

  test('accepts a complete document', () => {
    expect(decodeSafe(designSystemDocumentSchema)(minimalDocument).success).toBe(true)
  })

  test('uses the reverse-domain extension key DTCG recommends', () => {
    expect(SOVRIUM_EXTENSION_KEY).toBe('com.sovrium.design-system')
  })

  test('rejects a document carrying an undeclared top-level group', () => {
    // Notably `shadow`: v1 emits no shadow group, because a raw CSS
    // `box-shadow` string cannot be faithfully decomposed into DTCG's required
    // `{color, offsetX, offsetY, blur, spread}`. Raw shadows ride in
    // `$extensions.unmappable` instead.
    expect(
      decodeSafe(designSystemDocumentSchema)({ ...minimalDocument, shadow: { md: '0 4px 6px' } })
        .success
    ).toBe(false)
  })

  test('rejects a document that tries to carry env values or table data', () => {
    // The confidentiality bound, enforced by the contract rather than only by
    // the generator's good behaviour.
    expect(
      decodeSafe(designSystemDocumentSchema)({
        ...minimalDocument,
        env: { STRIPE_KEY: 'sk_live_x' },
      }).success
    ).toBe(false)
    expect(
      decodeSafe(designSystemDocumentSchema)({ ...minimalDocument, records: [{ id: 1 }] }).success
    ).toBe(false)
  })

  test('accepts a code group of colour aliases, one per coloured role', () => {
    const withCode = {
      ...minimalDocument,
      code: {
        keyword: { $type: 'color' as const, $value: '{color.clay}' },
        comment: { $type: 'color' as const, $value: '{color.lichen}' },
      },
    }
    expect(decodeSafe(designSystemDocumentSchema)(withCode).success).toBe(true)
  })

  test('rejects a code group naming a role the design cannot colour', () => {
    expect(
      decodeSafe(designSystemDocumentSchema)({
        ...minimalDocument,
        code: { operator: { $type: 'color', $value: '{color.clay}' } },
      }).success
    ).toBe(false)
  })

  test('requires the Sovrium extension namespace to be present', () => {
    const { $extensions: _dropped, ...withoutExtensions } = minimalDocument
    expect(decodeSafe(designSystemDocumentSchema)(withoutExtensions).success).toBe(false)
  })
})
