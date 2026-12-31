/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { cutAtSections, sectionHtmlOf } from './page-parts'

const NONCE = 'a1b2c3'
const mark = (slot: number, nonce = NONCE): string =>
  `<div data-component-type="container" data-sovrium-section-mark="${nonce}-${String(slot)}"></div>`

const page = (content: string): string =>
  `<!DOCTYPE html><html><head></head><body><main id="main-content" tabindex="-1">${content}</main><footer>f</footer></body></html>`

describe('cutAtSections', () => {
  test('cuts the document at each mark and at the end of its main region, dropping the marks', () => {
    const cut = cutAtSections(page(`<h1>t</h1>${mark(2)}<ul></ul>${mark(4)}<p>end</p>`), NONCE)
    expect(cut?.slots).toEqual([2, 4])
    expect(cut?.segments).toEqual([
      '<!DOCTYPE html><html><head></head><body><main id="main-content" tabindex="-1"><h1>t</h1>',
      '<ul></ul>',
      '<p>end</p>',
    ])
    expect(cut?.closing).toBe('</main><footer>f</footer></body></html>')
  })

  test('reads no mark of another request, and none written as text', () => {
    const text = '&lt;div data-sovrium-section-mark=&quot;a1b2c3-1&quot;&gt;&lt;/div&gt;'
    expect(cutAtSections(page(`${mark(1, 'other')}<p>${text}</p>`), NONCE)).toBeUndefined()
  })

  test('answers nothing for a document with no main region', () => {
    expect(cutAtSections(`<html><body>${mark(0)}</body></html>`, NONCE)).toBeUndefined()
  })
})

describe('sectionHtmlOf', () => {
  test('is what stands between the marks of the section’s neighbours', () => {
    const document = page(`${mark(0)}${mark(1)}<section>late</section>${mark(3)}${mark(4)}`)
    expect(sectionHtmlOf(document, NONCE, 2)).toBe('<section>late</section>')
  })

  test('starts at the region for the first section and ends at it for the last', () => {
    expect(sectionHtmlOf(page(`<section>first</section>${mark(1)}`), NONCE, 0)).toBe(
      '<section>first</section>'
    )
    expect(sectionHtmlOf(page(`${mark(0)}<section>last</section>`), NONCE, 1)).toBe(
      '<section>last</section>'
    )
  })

  test('is empty for a section that drew nothing, and undefined without a main region', () => {
    expect(sectionHtmlOf(page(`${mark(0)}${mark(2)}`), NONCE, 1)).toBe('')
    expect(sectionHtmlOf('<html><body></body></html>', NONCE, 1)).toBeUndefined()
  })
})
