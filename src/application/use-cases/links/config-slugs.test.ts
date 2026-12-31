/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  configSlugs,
  declaredLink,
  ensureSlugMintable,
  ensureSlugNotConfigDeclared,
} from './config-slugs'
import type { App } from '@/domain/models/app'

const appWith = (slugs: readonly string[]): App =>
  ({
    name: 'test-app',
    links: slugs.map((slug) => ({ slug, to: `https://example.com/${slug}` })),
  }) as unknown as App

/** The refusal code, or `undefined` when the guard let the slug through. */
const refusalOf = (program: Effect.Effect<void, { readonly code: string }>): string | undefined => {
  const result = Effect.runSync(Effect.result(program))
  return result._tag === 'Failure' ? result.failure.code : undefined
}

describe('configSlugs', () => {
  test('is empty for an app declaring no links', () => {
    expect(configSlugs({ name: 'test-app' } as unknown as App).size).toBe(0)
  })

  test('collects every declared slug', () => {
    expect([...configSlugs(appWith(['deck', 'promo']))].sort()).toEqual(['deck', 'promo'])
  })
})

describe('declaredLink', () => {
  test('finds the config entry claiming a slug', () => {
    expect(declaredLink(appWith(['deck']), 'deck')?.slug).toBe('deck')
  })

  test('is undefined for a slug the file does not claim', () => {
    expect(declaredLink(appWith(['deck']), 'promo')).toBeUndefined()
  })
})

describe('ensureSlugNotConfigDeclared', () => {
  test('refuses a slug the file declares', () => {
    expect(refusalOf(ensureSlugNotConfigDeclared(appWith(['deck']), 'deck'))).toBe(
      'LINK_IS_CONFIG_DECLARED'
    )
  })

  test('allows a slug the file does not declare', () => {
    expect(refusalOf(ensureSlugNotConfigDeclared(appWith(['deck']), 'promo'))).toBeUndefined()
  })

  test('does not reject a reserved slug — an existing row may sit on one', () => {
    expect(refusalOf(ensureSlugNotConfigDeclared(appWith([]), 'overview'))).toBeUndefined()
  })
})

describe('ensureSlugMintable', () => {
  test('refuses a reserved slug', () => {
    expect(refusalOf(ensureSlugMintable(appWith([]), 'overview'))).toBe('LINK_RESERVED_SLUG')
  })

  test('refuses a config-declared slug', () => {
    expect(refusalOf(ensureSlugMintable(appWith(['deck']), 'deck'))).toBe('LINK_IS_CONFIG_DECLARED')
  })

  test('reports the reservation, not the declaration, when a slug is both', () => {
    // Order is load-bearing: "edit the file" would be advice that does not help,
    // because the slug could never be served from the console either way.
    expect(refusalOf(ensureSlugMintable(appWith(['overview']), 'overview'))).toBe(
      'LINK_RESERVED_SLUG'
    )
  })

  test('allows a free slug', () => {
    expect(refusalOf(ensureSlugMintable(appWith(['deck']), 'promo'))).toBeUndefined()
  })
})
