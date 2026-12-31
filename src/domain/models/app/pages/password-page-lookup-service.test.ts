/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { hasSharedPassword, passwordPageAt } from './password-page-lookup-service'
import type { App } from '@/domain/models/app'

const pressKit = {
  name: 'press-kit',
  path: '/press-kit',
  access: { require: 'all', password: '$env.PRESS_KIT_PASSWORD' },
  components: [],
}
const about = { name: 'about', path: '/about', components: [] }
const app = {
  name: 'board',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  pages: [pressKit, about],
} as unknown as App

describe('passwordPageAt', () => {
  test('finds the page behind a password at its address, its markdown twin and a language prefix', () => {
    expect(passwordPageAt(app, '/press-kit')?.name).toBe('press-kit')
    expect(passwordPageAt(app, '/press-kit.md')?.name).toBe('press-kit')
    expect(passwordPageAt(app, '/fr/press-kit')?.name).toBe('press-kit')
  })

  test('answers nothing for a page without a password, or no page', () => {
    expect(passwordPageAt(app, '/about')).toBeUndefined()
    expect(passwordPageAt(app, '/fr/about')).toBeUndefined()
    expect(passwordPageAt(app, '/nowhere')).toBeUndefined()
  })
})

describe('hasSharedPassword', () => {
  test('only an extended access naming a password', () => {
    expect(hasSharedPassword(pressKit as never)).toBe(true)
    expect(hasSharedPassword(about as never)).toBe(false)
    expect(hasSharedPassword({ ...about, access: ['admin'] } as never)).toBe(false)
  })
})
