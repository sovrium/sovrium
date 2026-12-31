/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { frontmatterAccess, isArticleReadable, isPublicArticle } from './content-dir-access'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const app = {
  name: 'handbook',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as unknown as App

const member: SessionInfo = { userId: 'u-1', role: 'member' }
const admin: SessionInfo = { userId: 'u-2', role: 'admin' }

describe('frontmatterAccess', () => {
  test('reads a role list, a keyword, or nothing', () => {
    expect(frontmatterAccess({ access: '[admin, manager]' })).toEqual(['admin', 'manager'])
    expect(frontmatterAccess({ access: 'authenticated' })).toBe('authenticated')
    expect(frontmatterAccess({ access: 'admin' })).toEqual(['admin'])
    expect(frontmatterAccess({ title: 'Expense policy' })).toBeUndefined()
  })

  test('fails closed on a present key it cannot read', () => {
    // `[]`, an empty value, and a YAML block list (which the flat front-matter
    // reader hands over as an empty value) all gate the article.
    expect(frontmatterAccess({ access: '[]' })).toEqual([])
    expect(frontmatterAccess({ access: '' })).toEqual([])
    expect(isPublicArticle(frontmatterAccess({ access: '' }))).toBe(false)
    expect(isArticleReadable(undefined, frontmatterAccess({ access: '' }), app, member)).toBe(false)
    expect(
      isArticleReadable(undefined, frontmatterAccess({ access: '' }), app, {
        ...admin,
        isUnrestricted: true,
      })
    ).toBe(true)
  })

  test('refuses a role the app does not know, even to an admin', () => {
    expect(isArticleReadable(undefined, frontmatterAccess({ access: 'mangers' }), app, admin)).toBe(
      false
    )
  })
})

describe('isArticleReadable', () => {
  test('applies the article access after the page access', () => {
    expect(isArticleReadable('authenticated', ['admin'], app, member)).toBe(false)
    expect(isArticleReadable('authenticated', ['admin'], app, admin)).toBe(true)
    expect(isArticleReadable('authenticated', undefined, app, member)).toBe(true)
    expect(isArticleReadable('authenticated', undefined, app, undefined)).toBe(false)
  })
})

describe('isPublicArticle', () => {
  test('only an article declaring no access, or all, is public', () => {
    expect(isPublicArticle(undefined)).toBe(true)
    expect(isPublicArticle('all')).toBe(true)
    expect(isPublicArticle(['admin'])).toBe(false)
  })
})
