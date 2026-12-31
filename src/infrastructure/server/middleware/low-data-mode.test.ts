/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { dropEarlyHints } from './low-data-mode'

describe('dropEarlyHints', () => {
  test('drops font preloads and keeps every other preload', () => {
    const html =
      '<link rel="preload" href="/assets/fonts/geist-1a.woff2" as="font" type="font/woff2" crossorigin="anonymous"/>' +
      '<link rel="modulepreload" href="/assets/islands/a.js"/>' +
      '<link rel="preload" href="/hero.webp" as="image"/>'
    expect(dropEarlyHints(html)).toBe(
      '<link rel="modulepreload" href="/assets/islands/a.js"/>' +
        '<link rel="preload" href="/hero.webp" as="image"/>'
    )
  })

  test('drops every early connection, crossorigin or not', () => {
    const html =
      '<link rel="preconnect" href="https://fonts.googleapis.com"/>' +
      '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous"/>' +
      '<link rel="stylesheet" href="/assets/output.css"/>'
    expect(dropEarlyHints(html)).toBe('<link rel="stylesheet" href="/assets/output.css"/>')
  })

  test('drops the fetch priority of an image and keeps the image', () => {
    expect(
      dropEarlyHints('<img src="/a.jpg" fetchpriority="high" alt="A" data-slot="image"/>')
    ).toBe('<img src="/a.jpg" alt="A" data-slot="image"/>')
    expect(dropEarlyHints('<img loading="eager" fetchpriority="high" src="/b.jpg"/>')).toBe(
      '<img loading="eager" src="/b.jpg"/>'
    )
  })

  test('leaves text that merely names a hint untouched', () => {
    const html = '<p>Use rel="preconnect" sparingly.</p>'
    expect(dropEarlyHints(html)).toBe(html)
  })
})
