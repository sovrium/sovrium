/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { routingAppFor } from './page-language-request'
import type { App } from '@/domain/models/app'

const app = {
  name: 'atelier-lumen',
  pages: [
    {
      name: 'about',
      path: { en: '/about', fr: '/a-propos', de: '/ueber-draftslug' },
      languages: ['en', 'fr'],
    },
  ],
} as unknown as App

const addressesOf = (routing: App) => routing.pages?.[0]?.path

afterEach(() => {
  delete process.env['PAGES_PREVIEW_DRAFT_LANGUAGES']
})

describe('routingAppFor', () => {
  test('outside a preview, a draft address is matched by no route', () => {
    expect(addressesOf(routingAppFor({ app }))).toEqual({ en: '/about', fr: '/a-propos' })
  })

  test('a preview instance keeps every address', () => {
    expect(routingAppFor({ app, draftLanguagesServed: true })).toBe(app)
  })

  test('reads the value the server started with, never the environment again', () => {
    process.env['PAGES_PREVIEW_DRAFT_LANGUAGES'] = 'true'
    expect(addressesOf(routingAppFor({ app, draftLanguagesServed: false }))).toEqual({
      en: '/about',
      fr: '/a-propos',
    })
  })
})
