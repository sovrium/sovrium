/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  tokensStudioMetadataSchema,
  tokensStudioSingleFileSchema,
  tokensStudioThemesSchema,
  tokensStudioTokenSetSchema,
} from './adapter-tokens-studio'

describe('tokensStudioTokenSetSchema', () => {
  test('decodes a legacy set with an alias inside an expression', () => {
    const set = {
      theme: {
        background: { value: '{colors.gray.100}', description: 'Alias value', type: 'color' },
        backgroundSubtle: { value: 'rgba({colors.gray.100}, 0.5)', type: 'color' },
        size: { default: { value: '{sizing.large}', type: 'sizing' } },
      },
    }
    expect(decodeSafe(tokensStudioTokenSetSchema)(set).success).toBe(true)
  })

  test('decodes a DTCG-form set and a composite shadow value', () => {
    const set = {
      radius: { md: { $value: '10', $type: 'borderRadius' } },
      shadows: {
        single: {
          $value: [{ color: '{colors.gray.900}', type: 'dropShadow', x: '0', y: '4' }],
          $type: 'boxShadow',
        },
      },
    }
    expect(decodeSafe(tokensStudioTokenSetSchema)(set).success).toBe(true)
  })

  test('refuses a leaf that is neither a token nor a group', () => {
    expect(decodeSafe(tokensStudioTokenSetSchema)({ radius: { md: '10' } }).success).toBe(false)
  })
})

describe('tokensStudioThemesSchema', () => {
  test('decodes two themes sharing one id, as upstream samples do', () => {
    const themes = [
      {
        id: '8f240f308c8cc4acb7106c1073dc37a682997059',
        name: 'themes-folder-light',
        selectedTokenSets: { 'base/options': 'source', 'themes/light': 'enabled' },
      },
      {
        id: '8f240f308c8cc4acb7106c1073dc37a682997059',
        name: 'themes-folder-dark',
        selectedTokenSets: { 'base/options': 'source', 'themes/dark': 'enabled' },
      },
    ]
    expect(decodeSafe(tokensStudioThemesSchema)(themes).success).toBe(true)
  })

  test('refuses a set status outside enabled, source and disabled', () => {
    const themes = [{ id: 'x', name: 'Light', selectedTokenSets: { global: 'on' } }]
    expect(decodeSafe(tokensStudioThemesSchema)(themes).success).toBe(false)
  })
})

describe('tokensStudioSingleFileSchema', () => {
  test('decodes the reserved entries beside the sets', () => {
    const file = {
      global: { radius: { md: { $value: '10', $type: 'borderRadius' } } },
      light: { background: { $value: '#ffffff', $type: 'color' } },
      $themes: [
        {
          id: 'sovrium-light',
          name: 'Light',
          group: 'Mode',
          selectedTokenSets: { global: 'enabled', light: 'enabled' },
        },
      ],
      $metadata: { tokenSetOrder: ['global', 'light'] },
    }
    expect(decodeSafe(tokensStudioSingleFileSchema)(file).success).toBe(true)
  })

  test('refuses a file with no $metadata', () => {
    expect(decodeSafe(tokensStudioSingleFileSchema)({ $themes: [] }).success).toBe(false)
  })

  test('the metadata order is a list of set names', () => {
    expect(decodeSafe(tokensStudioMetadataSchema)({ tokenSetOrder: 'global' }).success).toBe(false)
  })
})
