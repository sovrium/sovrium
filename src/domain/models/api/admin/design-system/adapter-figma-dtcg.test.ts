/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { figmaDtcgDocumentSchema } from './adapter-figma-dtcg'

const decode = decodeSafe(figmaDtcgDocumentSchema)

/** Figma own import example, with its components rounded. */
const FIGMA_IMPORT_EXAMPLE = {
  red: {
    $type: 'color',
    $value: {
      colorSpace: 'srgb',
      components: [0.889, 0.158, 0.158],
      alpha: 1,
      hex: '#E32828',
    },
  },
  danger: { $type: 'color', $value: '{red}' },
  'border-radius-default': { $type: 'number', $value: 5 },
  'button-text': { $type: 'string', $value: 'Click here' },
  visibility: { $type: 'number', $value: 0, $extensions: { 'com.figma.type': 'boolean' } },
  'padding-default': { $type: 'dimension', $value: { value: 16, unit: 'px' } },
  'heading-font': { $type: 'fontFamily', $value: 'Inter' },
  'transition-duration': { $type: 'duration', $value: { value: 0.3, unit: 's' } },
}

describe('figmaDtcgDocumentSchema', () => {
  test("decodes Figma's own import example", () => {
    expect(decode(FIGMA_IMPORT_EXAMPLE).success).toBe(true)
  })

  test('decodes a nested native export carrying Figma extensions', () => {
    const exported = {
      green: {
        '500': {
          '100A': {
            $type: 'color',
            $value: {
              colorSpace: 'srgb',
              components: [0.133, 0.525, 0.396],
              alpha: 1,
              hex: '#228665',
            },
            $extensions: { 'com.figma.variableId': 'VariableID:5809:5642' },
          },
        },
      },
    }
    expect(decode(exported).success).toBe(true)
  })

  test('refuses a rem dimension, which Figma does not import', () => {
    expect(
      decode({ radius: { md: { $type: 'dimension', $value: { value: 0.625, unit: 'rem' } } } })
        .success
    ).toBe(false)
  })

  test('refuses a duration in milliseconds', () => {
    expect(
      decode({ duration: { fast: { $type: 'duration', $value: { value: 150, unit: 'ms' } } } })
        .success
    ).toBe(false)
  })

  test('refuses a font family given as a fallback list', () => {
    expect(
      decode({ font: { sans: { $type: 'fontFamily', $value: ['Geist', 'system-ui'] } } }).success
    ).toBe(false)
  })
})
