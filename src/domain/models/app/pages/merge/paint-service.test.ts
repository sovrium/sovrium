/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { paintFindings, tokenOfPaint } from './paint-service'

const TOKENS = {
  colors: { primary: '#3b5bdb', muted: '#f1f3f5', foreground: 'oklch(0.145 0 0)' },
  typeSizes: { lead: '1.25rem', small: '0.875rem' },
}

describe('tokenOfPaint', () => {
  test('names a token by its variable, by its value, or else the nearest', () => {
    expect(tokenOfPaint('colors', 'var(--primary)', TOKENS.colors)).toEqual({ exact: 'primary' })
    expect(tokenOfPaint('colors', 'var(--color-muted)', TOKENS.colors)).toEqual({
      exact: 'muted',
    })
    expect(tokenOfPaint('colors', '#F1F3F5', TOKENS.colors)).toEqual({ exact: 'muted' })
    expect(tokenOfPaint('colors', '#123456', TOKENS.colors).nearest).toBeDefined()
    expect(tokenOfPaint('typeSizes', '20px', TOKENS.typeSizes)).toEqual({ exact: 'lead' })
    expect(tokenOfPaint('typeSizes', '1rem', TOKENS.typeSizes)).toEqual({ nearest: 'small' })
    expect(tokenOfPaint('colors', 'not a colour', TOKENS.colors)).toEqual({})
  })
})

describe('paintFindings', () => {
  test('reports a paint an unedited export does not draw, with the nearest token', () => {
    const found = paintFindings(
      {
        node: 'p:/components/0',
        config: {},
        drawn: { color: { value: '#6737b7', wrapped: true } },
        baseline: undefined,
      },
      TOKENS
    )
    expect(found.offScale).toEqual([
      {
        node: 'p:/components/0',
        property: 'style.color',
        value: '#6737b7',
        nearestToken: expect.stringMatching(/^color\./),
      },
    ])
  })

  test('sets aside a paint the unedited export draws too', () => {
    const paint = { background: { value: '#f1f3f5' } }
    const found = paintFindings(
      { node: 'p:/components/0', config: {}, drawn: paint, baseline: paint },
      TOKENS
    )
    expect([found.changes, found.offScale]).toEqual([[], []])
  })

  test("writes a token's value or variable as its class, replacing the family's class it held", () => {
    const config = { type: 'text', props: { className: 'p-4 text-muted' } }
    const found = paintFindings(
      {
        node: 'p:/components/0',
        config,
        drawn: { color: { value: 'var(--primary)' }, fontSize: { value: '1.25rem' } },
        baseline: undefined,
      },
      TOKENS
    )
    expect(found.changes).toEqual([
      {
        node: 'p:/components/0',
        property: 'style.color',
        before: 'text-muted',
        after: 'text-primary',
      },
      { node: 'p:/components/0', property: 'style.typography', after: 'text-lead' },
    ])
    expect(found.apply(config)).toEqual({
      type: 'text',
      props: { className: 'p-4 text-primary text-lead' },
    })
  })
})
