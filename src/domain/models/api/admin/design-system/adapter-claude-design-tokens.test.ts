/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  claudeDesignColorValueSchema,
  claudeDesignTokensSchema,
} from './adapter-claude-design-tokens'

/** The contract's own sample, as the 0.2.47 artifact type documents it. */
const CONTRACT_SAMPLE = {
  name: 'Acme',
  version: 1,
  color: {
    themes: [
      { id: 'light', name: 'Light' },
      { id: 'dark', name: 'Dark' },
    ],
    tokens: [
      {
        name: 'surface-100',
        value: { light: '#fbf7f1', dark: '#1d1a17' },
        usage: 'Page background.',
      },
      { name: 'ink', value: { light: '#2b2118', dark: '#f3ece3' }, usage: 'Text on surface-100.' },
    ],
  },
  type: {
    fonts: [{ family: 'Acme Sans', file: 'fonts/AcmeSans-Regular.woff2', weight: '400' }],
    families: { sans: '"Acme Sans", system-ui, sans-serif' },
    groups: [
      {
        name: 'Text',
        family: 'sans',
        styles: [{ name: 'body', fontSize: '15px', lineHeight: '22px', fontWeight: 400 }],
      },
    ],
  },
  spacing: { tokens: [{ name: 'space-4', value: '16px', usage: 'Card padding.' }] },
  radius: { tokens: [{ name: 'radius-md', value: '8px', usage: 'Buttons, cards.' }] },
}

describe('claudeDesignTokensSchema', () => {
  test('decodes the contract sample', () => {
    expect(decodeSafe(claudeDesignTokensSchema)(CONTRACT_SAMPLE).success).toBe(true)
  })

  test('accepts a further family and a third theme with an alias value', () => {
    // A real export carries families the contract does not type (`size`) and
    // more themes than light and dark; an importer must read both.
    const withExtras = {
      ...CONTRACT_SAMPLE,
      color: {
        themes: [...CONTRACT_SAMPLE.color.themes, { id: 'high-contrast', name: 'High contrast' }],
        tokens: [
          {
            name: 'line',
            value: { light: '#e3e5e9', dark: '#2c3037', 'high-contrast': '{border}' },
          },
        ],
      },
      size: { tokens: [{ name: 'control', value: '40px' }] },
    }
    expect(decodeSafe(claudeDesignTokensSchema)(withExtras).success).toBe(true)
  })

  test('refuses a name-to-value map in place of the token list', () => {
    // The DTCG shape: valid JSON, but the artifact page shows the family empty.
    const asMap = {
      ...CONTRACT_SAMPLE,
      color: { themes: CONTRACT_SAMPLE.color.themes, primary: { $value: '#1d4ed8' } },
    }
    expect(decodeSafe(claudeDesignTokensSchema)(asMap).success).toBe(false)
  })
})

describe('claudeDesignColorValueSchema', () => {
  test.each([
    '#1d4ed8',
    '#fff',
    '#1d4ed880',
    'oklch(0.62 0.19 259)',
    'rgb(29 78 216)',
    '{primary}',
  ])('accepts %s', (value) => {
    expect(decodeSafe(claudeDesignColorValueSchema)(value).success).toBe(true)
  })

  test.each([
    'var(--primary)',
    'color-mix(in oklch, #fff 50%, #000)',
    'rgb(var(--r) 0 0)',
    'url(#gradient)',
    'rebeccapurple',
  ])('refuses %s, which the artifact drops', (value) => {
    expect(decodeSafe(claudeDesignColorValueSchema)(value).success).toBe(false)
  })
})
