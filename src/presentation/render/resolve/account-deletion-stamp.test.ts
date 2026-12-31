/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ACCOUNT_DELETION_HOLD_ATTR } from '@/presentation/design/account-deletion-words'
import { peoplePageOf, stampAccountDeletion } from './account-deletion-stamp'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

const block = { type: 'section', children: [{ type: 'organization-people' }] }
const page = (path: unknown, access?: unknown, components: readonly unknown[] = [block]) => ({
  name: 'page',
  path,
  access,
  components,
})
const button = (url: string) => ({
  type: 'button',
  props: { label: 'Go' },
  action: { type: 'fetch', url, method: 'POST' },
})
const appWith = (rest: object): App =>
  ({ name: 'planner', auth: { organizations: {} }, ...rest }) as unknown as App

describe('peoplePageOf', () => {
  test('prefers the page only members may open, and skips a page of one record', () => {
    const members = { require: 'organization:member' }
    const pages = [page('/teams/:id', members), page('/desk'), page('/people', members)]
    expect(peoplePageOf(appWith({ pages }))).toBe('/people')
    expect(peoplePageOf(appWith({ pages: pages.slice(0, 2) }))).toBe('/desk')
  })

  test('finds the block in a template, and answers nothing when no page places it', () => {
    const components = [{ name: 'team', ...block }]
    const placed = page('/team', undefined, [{ component: 'team' }])
    expect(peoplePageOf(appWith({ pages: [placed], components }))).toBe('/team')
    expect(peoplePageOf(appWith({ pages: [page('/', undefined, [])] }))).toBeUndefined()
  })

  test('names the address the page has in the language being read', () => {
    const languages = { default: 'en', supported: [{ code: 'en' }, { code: 'fr' }] }
    const plain = appWith({ pages: [page('/people')], languages })
    expect(peoplePageOf(plain, 'fr')).toBe('/fr/people')
    const own = appWith({ pages: [page({ en: '/people', fr: '/personnes' })], languages })
    expect(peoplePageOf(own, 'fr')).toBe('/fr/personnes')
  })
})

describe('stampAccountDeletion', () => {
  const placed = [
    { type: 'section', children: [button('/api/account/delete'), button('/api/other')] },
    button('/api/auth/delete-user'),
  ] as unknown as Page['components']
  const read = { lang: 'en', urlLanguage: undefined }

  test('gives its words and its page to each of the two doors, and to no other button', () => {
    const app = appWith({ pages: [page('/people')] })
    const [section, second] = stampAccountDeletion(placed, { app, ...read }) as unknown as [
      { readonly children: readonly { readonly props: Record<string, string> }[] },
      { readonly props: Record<string, string> },
    ]
    const held = JSON.parse(section.children[0]?.props[ACCOUNT_DELETION_HOLD_ATTR] ?? '{}')
    expect(held).toMatchObject({ title: 'Your account cannot be deleted yet', page: '/people' })
    expect(section.children[1]?.props).toEqual({ label: 'Go' })
    expect(second.props['label']).toBe('Go')
    expect(second.props[ACCOUNT_DELETION_HOLD_ATTR]).toBeString()
  })

  test('returns the same tree without organisations, or without such a button', () => {
    const plain = appWith({ auth: {}, pages: [page('/people')] })
    expect(stampAccountDeletion(placed, { app: plain, ...read })).toBe(placed)
    const other = [button('/api/other')] as unknown as Page['components']
    expect(stampAccountDeletion(other, { app: appWith({}), ...read })).toBe(other)
  })
})
