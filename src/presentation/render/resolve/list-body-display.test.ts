/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { cleanRichTextCell } from '@/domain/models/app/tables/record-transformer-service'
import {
  LIST_BODY_BOUND,
  cutBodyText,
  drawnRichTextBody,
  drawnTextBody,
  listBodyHtml,
  listBodyText,
} from './list-body-display'

const long = (unit: string): string => unit.repeat(Math.ceil((LIST_BODY_BOUND + 1) / unit.length))

describe('drawnRichTextBody', () => {
  test('draws each heading two levels lower, h6 at most, keeping the rest', () => {
    expect(
      drawnRichTextBody('<h1>A</h1><p>x &amp; y</p><h2>B</h2><h4>C</h4><h5>D</h5><h6>E</h6>')
    ).toEqual({
      value: '<h3>A</h3><p>x &amp; y</p><h4>B</h4><h6>C</h6><h6>D</h6><h6>E</h6>',
      cut: false,
    })
  })

  test('keeps a body under the bound whole', () => {
    const body = '<p><strong>Decisions</strong></p><ul><li>Ship</li></ul>'
    expect(drawnRichTextBody(body)).toEqual({ value: body, cut: false })
  })

  test('draws a body past the bound as its text, cut before a tag can be', () => {
    const drawn = drawnRichTextBody(
      `<p>${long('Day one covers the <b>roadmap</b> and 3 < 5. ')}</p>`
    )
    expect(drawn.cut).toBe(true)
    expect(drawn.value).not.toContain('<b>')
    expect(drawn.value).toContain('3 &lt; 5')
    expect(drawn.value.endsWith('…')).toBe(true)
  })
})

describe('drawnTextBody', () => {
  test('cuts a text past the bound and keeps one under it', () => {
    expect(drawnTextBody('Nadia: 9:30')).toEqual({ value: 'Nadia: 9:30', cut: false })
    const drawn = drawnTextBody(long('word '))
    expect(drawn.cut).toBe(true)
    expect(drawn.value.length).toBeLessThanOrEqual(1000)
  })
})

describe('cutBodyText', () => {
  test('cuts at the last space before the thousandth character, then an ellipsis', () => {
    const cut = cutBodyText('abcd '.repeat(400))
    expect(cut.endsWith('abcd…')).toBe(true)
    expect(cut.length).toBeLessThanOrEqual(1000)
  })
})

describe('listBodyHtml', () => {
  test('wraps a rich-text body in its element, cleaned by the record profile, images loaded lazily', () => {
    const html = listBodyHtml(
      '<h1 class="x">Plan</h1><p><a href="https://a.example" target="_top">a</a><img src="https://cdn.example/a.png"></p>',
      true
    )
    expect(html).toStartWith('<div data-slot="item-body" data-list-body="">')
    expect(html).toContain(
      '<h3>Plan</h3><p><a href="https://a.example" rel="noopener noreferrer nofollow">a</a><img loading="lazy" src="https://cdn.example/a.png"></p></div>'
    )
    expect(html).not.toContain('data-list-body-truncated')
  })

  test('marks a body past the bound cut and draws it as its text', () => {
    const html = listBodyHtml(`<p>${long('Day one <b>roadmap</b>. ')}</p>`, true) ?? ''
    expect(html).toContain('data-list-body-truncated="true"')
    expect(html).not.toContain('<b>')
    expect(html).toContain('…</div>')
  })

  test('escapes a text body, its line breaks kept as written', () => {
    const html = listBodyHtml('Nadia: <b>9:30</b>\nLeo: agreed', false) ?? ''
    expect(html).toContain('Nadia: &lt;b&gt;9:30&lt;/b&gt;\nLeo: agreed</div>')
  })

  test('draws nothing for an empty or missing value', () => {
    expect(listBodyHtml('  ', true)).toBeUndefined()
    expect(listBodyHtml(undefined, false)).toBeUndefined()
    expect(listBodyHtml(listBodyText({}, 'notes'), false)).toBeUndefined()
  })

  test("a text body prints the field's value as a $record token does", () => {
    expect(listBodyText({ notes: 'Kept' }, 'notes')).toBe('Kept')
    expect(listBodyText({ count: 3 }, 'count')).toBe('3')
  })
})

describe('listBodyHtml: cleaning once and bounding the work', () => {
  const fixtures = [
    '<h1>Plan</h1><p><a href="https://a.example" target="_top">a</a><img src="https://cdn.example/a.png"></p>',
    '<p><strong>Decisions</strong></p><ul><li>Ship</li></ul>',
    `<p>${long('Day one covers the <b>roadmap</b> and 3 < 5. ')}</p>`,
  ]

  test('a value the records API served cleaned is prepared as the same body as a raw one', () => {
    for (const raw of fixtures) {
      const served = String(cleanRichTextCell(raw))
      expect(listBodyHtml(served, true, { cleaned: true })).toBe(listBodyHtml(raw, true))
    }
  })

  test('a 1 MB value is cut from its first window, without reading the rest', () => {
    const huge = `<p>${'Day one covers the roadmap. '.repeat(40_000)}</p>`
    expect(huge.length).toBeGreaterThan(1_000_000)
    const html = listBodyHtml(huge, true) ?? ''
    expect(html).toContain('data-list-body-truncated="true"')
    expect(html).toContain('Day one covers the roadmap.')
    expect(html.length).toBeLessThan(1200)
    // A comment opened at the start and closed only past the first window: a
    // reading of the whole value would close it and draw the words after it,
    // so a body without them was cut from the first window alone.
    const commented = `<!--${'Day one covers the roadmap. '.repeat(40_000)}-->After`
    const cut = listBodyHtml(commented, true) ?? ''
    expect(cut).toContain('data-list-body-truncated="true"')
    expect(cut).not.toContain('After')
  })
})
