/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fromCss, isTokenStylesheet } from './css-import-service'
import type { AdapterResult } from './canonical-tokens-service'

const CSS = `:root {
  --primary: #0f766e;
  --radius: 0.625rem;
}
.dark { --primary: #5eead4; }
@theme inline {
  --color-primary: var(--primary);
  --color-ring: var(--missing);
  --breakpoint-tablet: 48rem;
  --font-display: "Fraunces", Georgia, serif;
  --shadow-card: 0 1px 2px black;
}
`

const read = (): AdapterResult =>
  fromCss({ entry: 'brand.css', files: [{ path: 'brand.css', text: CSS }] })

const tokensOf = (result: AdapterResult, mode: 'light' | 'dark' = 'light') =>
  result.ok
    ? new Map((result.value[mode] ?? []).map((token) => [token.path.join('.'), token]))
    : new Map()

describe('fromCss', () => {
  test(':root is light, .dark is dark', () => {
    expect(isTokenStylesheet(CSS)).toBe(true)
    expect(tokensOf(read()).get('color.primary')?.value).toBe('#0f766e')
    expect(tokensOf(read(), 'dark').get('color.primary')?.value).toBe('#5eead4')
  })

  test('the theme block maps by namespace', () => {
    expect(tokensOf(read()).get('breakpoint.tablet')?.value).toBe('48rem')
    expect(tokensOf(read()).get('font.display')?.value).toEqual(['Fraunces', 'Georgia', 'serif'])
  })

  test('a var() to nothing is an alias that does not resolve, and an unknown namespace is reported', () => {
    const left = read().ok
      ? (read() as { value: { unmapped: readonly { token: string; kind: string }[] } }).value
          .unmapped
      : []
    expect(left).toContainEqual(expect.objectContaining({ token: '--color-ring', kind: 'alias' }))
    expect(left).toContainEqual(expect.objectContaining({ token: '--shadow-card', kind: 'group' }))
  })

  test('refuses a stylesheet with no token block', () => {
    expect(
      fromCss({ entry: 'a.css', files: [{ path: 'a.css', text: 'body { color: red }' }] }).ok
    ).toBe(false)
  })
})
