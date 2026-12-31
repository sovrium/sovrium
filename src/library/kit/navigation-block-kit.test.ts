/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buttonLink, iconButtonLink } from './navigation-block-kit'
import type { BlockNode } from './block-kit'

/** The class list a node carries, split into tokens. */
const tokensOf = (node: BlockNode): readonly string[] => {
  const props = (node as { readonly props?: { readonly className?: unknown } }).props
  return typeof props?.className === 'string' ? props.className.split(/\s+/) : []
}

/** A token whose variant part (before its last `:`) holds a bracket: an arbitrary variant. */
const isArbitraryVariant = (token: string): boolean => {
  const colon = token.lastIndexOf(':')
  return colon > 0 && token.slice(0, colon).includes('[')
}

describe('buttonLink', () => {
  test('a text link drawn as a button carries no arbitrary variant', () => {
    expect(tokensOf(buttonLink('New', '/new')).filter(isArbitraryVariant)).toEqual([])
    expect(
      tokensOf(buttonLink('New', '/new', { variant: 'outline', size: 'lg' })).filter(
        isArbitraryVariant
      )
    ).toEqual([])
  })

  test('a link holding a glyph keeps the rules that size it', () => {
    expect(tokensOf(iconButtonLink('search', 'Search', '/search'))).toContain('[&_svg]:shrink-0')
  })
})

describe('block/app-navbar-command', () => {
  test('installs no arbitrary variant', async () => {
    const { entry } = await import('@/library/block/app-navbar-command')
    const built = JSON.stringify(entry.build({ name: 'top-bar', params: {} }))
    const tokens = built.split(/[\s"'`]+/)
    expect(tokens.filter(isArbitraryVariant)).toEqual([])
  })
})
