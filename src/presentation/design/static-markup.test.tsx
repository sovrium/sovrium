/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { InlineScript } from './inline-script'
import { StaticMarkup } from './static-markup'

describe('StaticMarkup', () => {
  test('renders engine-rendered markup verbatim inside its host', () => {
    const html = renderToStaticMarkup(createElement('b', { title: '"<x>' }, 'a & b'))
    const placed = renderToStaticMarkup(
      createElement(StaticMarkup, { html, as: 'span', className: 'c', id: 'k' })
    )
    expect(placed).toBe(`<span class="c" id="k">${html}</span>`)
  })

  test('defaults to a div and passes data attributes through', () => {
    const placed = renderToStaticMarkup(
      createElement(StaticMarkup, { html: '<i>x</i>', 'data-part': 'p' } as never)
    )
    expect(placed).toBe('<div data-part="p"><i>x</i></div>')
  })
})

describe('InlineScript', () => {
  test('renders a script constant verbatim', () => {
    const source = 'if (a < b && c) { d("</x>") }'
    expect(renderToStaticMarkup(createElement(InlineScript, { source }))).toBe(
      `<script>${source}</script>`
    )
  })

  test('renders a stylesheet constant as a style element', () => {
    expect(
      renderToStaticMarkup(createElement(InlineScript, { source: 'a>b{c:d}', as: 'style' }))
    ).toBe('<style>a>b{c:d}</style>')
  })
})
