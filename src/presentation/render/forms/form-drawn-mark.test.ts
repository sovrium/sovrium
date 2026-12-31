/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withDrawnMark } from './form-drawn-mark'

const FORM = '<form method="POST" action="/api/forms/join/submissions" data-form-name="join">'
const INPUT = '<input type="hidden" name="_drawn_for" value="session.place"/>'

describe('withDrawnMark', () => {
  test('names the mark of the page inside every form the app draws', () => {
    const html = `<main data-form-name="join">${FORM}</form>${FORM}</form></main>`
    expect(withDrawnMark(html, 'session.place')).toBe(
      `<main data-form-name="join">${FORM}${INPUT}</form>${FORM}${INPUT}</form></main>`
    )
  })

  test('leaves a page without such a form, or without a mark, as it was drawn', () => {
    const other = '<form method="post"><button>Send</button></form>'
    expect(withDrawnMark(other, 'session.place')).toBe(other)
    expect(withDrawnMark(`${FORM}</form>`, undefined)).toBe(`${FORM}</form>`)
  })
})
