/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { renderSpinnerMark } from './spinner-mark'
import { SPINNER_MARK_CLASS, spinnerMarkMarkup } from './spinner-mark-markup'

describe('the house spinner mark', () => {
  test('React and the markup string draw the same bytes', () => {
    expect(renderToStaticMarkup(renderSpinnerMark())).toBe(spinnerMarkMarkup())
  })

  test('stops turning under prefers-reduced-motion', () => {
    expect(SPINNER_MARK_CLASS.split(' ')).toEqual(['animate-spin', 'motion-reduce:animate-none'])
  })

  test('is a marked, hidden 16px floor', () => {
    const markup = spinnerMarkMarkup()
    expect(markup).toContain('data-loading="true"')
    expect(markup).toContain('aria-hidden="true"')
    expect(markup).toContain('width="16" height="16"')
  })

  test('a caller class joins the mark rather than replacing it', () => {
    const markup = renderToStaticMarkup(renderSpinnerMark('size-full'))
    expect(markup).toContain('class="animate-spin motion-reduce:animate-none size-full"')
  })
})
