/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CANVAS_TOKENS_FILE,
  canvasColoursOf,
  canvasTokenChanges,
  designColourKeyOf,
  paintTokensOf,
} from './claude-design-canvas-tokens'

const DOCUMENT = {
  color: {
    tokens: [
      { name: 'primary', value: { light: '#3b5bdb', dark: '#1c3faa' } },
      { name: 'muted', value: '#f1f3f5' },
      { value: { light: '#000' } },
    ],
  },
  type: { groups: [{ styles: [{ name: 'lead', fontSize: '1.25rem' }, { name: 'bare' }] }] },
}

describe('paintTokensOf', () => {
  test('reads each colour in the light theme and each type step, and nothing else', () => {
    expect(paintTokensOf(DOCUMENT)).toEqual({
      colors: { primary: '#3b5bdb', muted: '#f1f3f5' },
      typeSizes: { lead: '1.25rem' },
    })
    expect(canvasColoursOf(DOCUMENT)['primary']).toEqual({ light: '#3b5bdb', dark: '#1c3faa' })
  })

  test('reads a document that is none as no token at all', () => {
    expect(paintTokensOf(undefined)).toEqual({ colors: {}, typeSizes: {} })
    expect(paintTokensOf({ color: 'red' })).toEqual({ colors: {}, typeSizes: {} })
  })

  test('knows the token file of an installed design system', () => {
    expect(CANVAS_TOKENS_FILE.test('ds/harbour-desk/tokens.json')).toBe(true)
    expect(CANVAS_TOKENS_FILE.test('adapters/claude-design/canvas/ds/a/tokens.json')).toBe(true)
    expect(CANVAS_TOKENS_FILE.test('tokens.json')).toBe(false)
  })
})

describe('canvasTokenChanges', () => {
  test('names each colour changed in each theme, and nothing added or kept', () => {
    const drawn = {
      color: {
        tokens: [
          { name: 'primary', value: { light: '#1c3faa', dark: '#1c3faa' } },
          { name: 'muted', value: '#f1f3f5' },
          { name: 'brand-new', value: '#000000' },
        ],
      },
    }
    expect(canvasTokenChanges(drawn, DOCUMENT)).toEqual([
      { token: 'primary', theme: 'light', before: '#3b5bdb', after: '#1c3faa' },
    ])
    expect(designColourKeyOf('light')).toBe('colors')
    expect(designColourKeyOf('dark')).toBe('darkColors')
    expect(designColourKeyOf('sepia')).toBeUndefined()
  })
})
