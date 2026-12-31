/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readSvgDrawing } from './svg-drawing-profile'

const SVG_ROOT = { tag: 'svg', attributes: { viewBox: '0 0 1 1' } }

// The profile's lists are exercised through `sanitizeSvgDrawing`, in `html-sanitization.test.ts`.
describe('readSvgDrawing', () => {
  test('splits one root into its attributes and its inside', () => {
    expect(readSvgDrawing('<svg viewBox="0 0 1 1"><path d="M1"></path></svg>', SVG_ROOT)).toEqual({
      attributes: { viewBox: '0 0 1 1' },
      markup: '<path d="M1"></path>',
    })
  })

  test.each([
    ['no root seen', '<svg></svg>', undefined],
    ['another root', '<svg></svg>', { tag: 'html', attributes: {} }],
    ['nothing written', '', SVG_ROOT],
    ['text before the root', 'words<svg></svg>', SVG_ROOT],
    ['two roots', '<svg></svg><svg></svg>', SVG_ROOT],
    ['an unclosed root', '<svg><svg></svg>', SVG_ROOT],
    ['a removed node left behind', '<svg><sovrium-removed-node></svg>', SVG_ROOT],
  ])('%s is no drawing', (_label, html, root) => {
    expect(readSvgDrawing(html, root)).toBeUndefined()
  })
})
