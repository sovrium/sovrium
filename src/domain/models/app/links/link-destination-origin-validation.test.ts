/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectLinkDestinationOriginRefusals } from './link-destination-origin-validation'

const messages = (links: readonly unknown[]): readonly string[] =>
  collectLinkDestinationOriginRefusals({ links })

describe('collectLinkDestinationOriginRefusals', () => {
  test('refuses a path a browser sends elsewhere, naming the link, the value and https://', () => {
    const [message, ...rest] = messages([{ slug: 'a', to: '/\\evil.example/pricing' }])
    expect(rest).toEqual([])
    expect(message).toContain("Link 'a'")
    expect(message).toContain('evil.example')
    expect(message).toContain('https://')
    expect(message).not.toMatch(/refused|release/)
  })

  test('reads every destination of a link: to, each target and the expired destination', () => {
    expect(
      messages([
        {
          slug: 'b',
          targets: [{ to: '/\\one.example/#plans' }, { to: '/pricing' }],
          lifecycle: { expiredTo: '/\\two.example' },
        },
      ])
    ).toHaveLength(2)
  })

  test('says nothing about a tab, which the destination pattern already refuses', () => {
    expect(messages([{ slug: 'c', to: '/\t/evil.example' }])).toEqual([])
  })

  test('says nothing about a local path, a fragment, or an explicit hand-off', () => {
    expect(
      messages([
        { slug: 'd', to: '/pricing#plans' },
        { slug: 'e', to: '/#//evil.example' },
        { slug: 'f', to: 'https://evil.example/pricing' },
      ])
    ).toEqual([])
    expect(collectLinkDestinationOriginRefusals({ links: 'none' })).toEqual([])
  })
})
