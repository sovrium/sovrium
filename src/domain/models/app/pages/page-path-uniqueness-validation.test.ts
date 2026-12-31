/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findDuplicatePagePath, normalizeRoutePath } from './page-path-uniqueness-validation'

describe('normalizeRoutePath', () => {
  test('drops a trailing slash and keeps the root', () => {
    expect(normalizeRoutePath('/menu/')).toBe('/menu')
    expect(normalizeRoutePath('/menu//')).toBe('/menu')
    expect(normalizeRoutePath('/menu')).toBe('/menu')
    expect(normalizeRoutePath('/')).toBe('/')
  })
})

describe('findDuplicatePagePath', () => {
  test('refuses two pages at one path, naming both and the path', () => {
    expect(
      findDuplicatePagePath([
        { name: 'home', path: '/' },
        { name: 'menu', path: '/menu' },
        { name: 'seasonal-menu', path: '/menu' },
      ])
    ).toEqual({ index: 2, message: 'Pages "menu" and "seasonal-menu" both claim /menu' })
  })

  test('compares paths with the trailing slash ignored', () => {
    expect(
      findDuplicatePagePath([
        { name: 'menu', path: '/menu' },
        { name: 'menu-new', path: '/menu/' },
      ])?.message
    ).toBe('Pages "menu" and "menu-new" both claim /menu')
  })

  test('passes a static path beside a dynamic one under it', () => {
    expect(
      findDuplicatePagePath([
        { name: 'menu', path: '/menu' },
        { name: 'bread', path: '/menu/:slug' },
        { name: 'contact', path: '/contact' },
      ])
    ).toBeUndefined()
  })
})
