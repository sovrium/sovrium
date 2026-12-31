/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { inlineEmailCss } from './email-css-inliner-live'

describe('inlineEmailCss', () => {
  test('copies a rule onto the element it matches and drops the block', async () => {
    const html = await inlineEmailCss(
      '<style>.total { color: #0f172a; font-weight: bold; }</style><p class="total">Due</p>'
    )
    expect(html).toMatch(/<p class="total" style="color: #0f172a; font-weight: bold;?">Due<\/p>/)
    expect(html).not.toContain('<style')
  })

  test('copies a rule onto the elements a parent, position or sibling selector matches', async () => {
    const html = await inlineEmailCss(
      '<style>.lines td { color: #0f172a; } li:first-child { color: #64748b; } h1 + p { color: #b91c1c; }</style>' +
        '<h1>Invoice</h1><p>Due</p><table class="lines"><tr><td>Oak</td></tr></table><ul><li>1</li><li>2</li></ul>'
    )
    expect(html).toMatch(/<td style="color: #0f172a;?">Oak<\/td>/)
    expect(html).toMatch(/<li style="color: #64748b;?">1<\/li><li>2<\/li>/)
    expect(html).toMatch(/<p style="color: #b91c1c;?">Due<\/p>/)
  })

  test('leaves a message without a style block as it was', async () => {
    expect(await inlineEmailCss('<p>Thank you.</p>')).toContain('<p>Thank you.</p>')
  })
})
