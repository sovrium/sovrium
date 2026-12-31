/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { emailTextFromHtml } from './email-text'

describe('emailTextFromHtml', () => {
  test('writes a link as its label and its address, once when they are equal', () => {
    const text = emailTextFromHtml(
      '<p><a href="https://pay.example/inv-42">Pay now</a></p><p><a href="https://example.org">https://example.org</a></p>'
    )
    expect(text).toContain('Pay now (https://pay.example/inv-42)')
    expect(text).not.toContain('https://example.org (https://example.org)')
  })

  test('writes a table as one line per row, its cells joined by a bar', () => {
    const text = emailTextFromHtml(
      '<table><tr><th>Item</th><th>Qty</th></tr><tr><td>Hosting</td><td>12</td></tr></table>'
    )
    expect(text.split('\n')).toEqual(['Item | Qty', 'Hosting | 12'])
  })

  test('separates paragraphs by a blank line and drops style content', () => {
    expect(emailTextFromHtml('<style>p { color: red; }</style><p>One.</p><p>Two.</p>')).toBe(
      'One.\n\nTwo.'
    )
  })
})
