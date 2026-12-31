/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  articleDocument,
  declaredPageDocuments,
  documentsReadableBy,
  hasGatedPage,
  PAGE_SEARCH_TEXT_CAP,
  searchPageDocuments,
} from './page-search-corpus-service'
import type { Page } from './page'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const app = {
  name: 'intranet',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      name: 'about',
      path: '/about',
      meta: { title: 'About Northwind' },
      components: [
        { type: 'text', element: 'p', content: 'Prices in EUR.' },
        { type: 'text', content: 'Admins only', visibility: { roles: ['admin'] } },
        { type: 'table', dataSource: { table: 'people' }, content: 'Row value' },
        { type: 'section', children: [{ type: 'text', content: 'Nested words' }, 'loose'] },
      ],
    },
    { name: 'staff', path: '/staff', access: 'authenticated', components: [] },
    { name: 'board', path: '/board', access: ['admin'], components: [] },
    { name: 'record', path: '/people/:id', components: [] },
  ],
} as unknown as App

const member: SessionInfo = { userId: 'u1', role: 'member' }
const admin: SessionInfo = { userId: 'u2', role: 'admin' }

describe('declaredPageDocuments', () => {
  const documents = declaredPageDocuments(app)

  test('indexes navigable pages only — a `:param` template is not a destination', () => {
    expect(documents.map((document) => document.url)).toEqual(['/about', '/staff', '/board'])
  })

  test('reads the author text, nested children included', () => {
    const about = documents[0]!
    expect(about.title).toBe('About Northwind')
    expect(about.text).toContain('Prices in EUR.')
    expect(about.text).toContain('Nested words')
    expect(about.text).toContain('loose')
  })

  test('never reads a data-bound or visibility-gated subtree', () => {
    const about = documents[0]!
    expect(about.text).not.toContain('Row value')
    expect(about.text).not.toContain('Admins only')
  })

  test('falls back to the page name when no meta title is set', () => {
    expect(documents[1]!.title).toBe('staff')
  })

  test('leaves out a subtree hidden in the default language, and keeps one hidden elsewhere', () => {
    const [shop] = declaredPageDocuments({
      name: 'shop',
      languages: { default: 'en', supported: [{ code: 'en' }, { code: 'fr' }] },
      pages: [
        {
          name: 'shop',
          path: '/shop',
          components: [
            {
              type: 'container',
              i18n: { en: { hidden: true } },
              children: [{ type: 'text', content: 'Livraison offerte' }],
            },
            { type: 'text', content: 'Linen shirts', i18n: { fr: { hidden: true } } },
          ],
        },
      ],
    } as unknown as App)
    expect(shop!.text).toBe('Linen shirts')
  })
})

describe('articleDocument', () => {
  const page = { name: 'handbook', path: '/handbook/:slug', access: 'authenticated' } as Page

  test('inherits the owning page access and strips markdown', () => {
    const document = articleDocument(
      app,
      page,
      { path: '/handbook/travel', title: 'Travel', slug: 'travel' },
      '# Travel\n\n**Hotel** nights in EUR'
    )
    expect(document.access).toBe('authenticated')
    expect(document.text).toBe('Travel Hotel nights in EUR')
  })

  test('caps the text of a long article', () => {
    const document = articleDocument(
      app,
      page,
      { path: '/handbook/long', title: 'Long', slug: 'long' },
      'a'.repeat(PAGE_SEARCH_TEXT_CAP * 2)
    )
    expect(document.text.length).toBe(PAGE_SEARCH_TEXT_CAP)
  })
})

describe('documentsReadableBy', () => {
  const documents = declaredPageDocuments(app)
  const urls = (session: SessionInfo | undefined) =>
    documentsReadableBy(documents, app, session).map((document) => document.url)

  test('a visitor gets the public pages only', () => {
    expect(urls(undefined)).toEqual(['/about'])
  })

  test('a member gets the pages their role may open', () => {
    expect(urls(member)).toEqual(['/about', '/staff'])
  })

  test('an admin gets the admin pages too', () => {
    expect(urls(admin)).toEqual(['/about', '/staff', '/board'])
  })
})

describe('hasGatedPage', () => {
  test('is true when a page is closed to a visitor', () => {
    expect(hasGatedPage(app)).toBe(true)
  })

  test('is false when every page is public', () => {
    expect(
      hasGatedPage({ name: 'site', pages: [{ name: 'home', path: '/' }] } as unknown as App)
    ).toBe(false)
  })

  test('is true for a public page listing articles, which may gate themselves', () => {
    expect(
      hasGatedPage({
        name: 'handbook',
        pages: [{ name: 'kb', path: '/kb/:slug', contentDir: { directory: 'kb' } }],
      } as unknown as App)
    ).toBe(true)
  })
})

describe('searchPageDocuments', () => {
  const documents = declaredPageDocuments(app)

  test('a text match carries an excerpt with the matched span', () => {
    const [hit] = searchPageDocuments(documents, 'eur', { matchText: () => true })
    expect(hit?.url).toBe('/about')
    expect(hit?.excerpt).toContain('EUR')
    expect(hit?.matchRange).toBeDefined()
  })

  test('a title match carries no excerpt', () => {
    const [hit] = searchPageDocuments(documents, 'northwind', { matchText: () => true })
    expect(hit?.excerpt).toBeUndefined()
  })

  test('text matching can be switched off per kind', () => {
    expect(searchPageDocuments(documents, 'eur', { matchText: () => false })).toEqual([])
  })

  test('caps the result count', () => {
    expect(searchPageDocuments(documents, 'a', { matchText: () => true, limit: 1 })).toHaveLength(1)
  })

  test('titleFirst ranks a title match before a body mention, whatever the order', () => {
    const page = { name: 'kb', path: '/kb/:slug', access: 'authenticated' } as Page
    const articles = [
      articleDocument(
        app,
        page,
        { path: '/kb/week', title: 'Your first week', slug: 'week' },
        'An expense on day one'
      ),
      articleDocument(
        app,
        page,
        { path: '/kb/policy', title: 'Expense policy', slug: 'policy' },
        'What we pay for'
      ),
    ]
    const titles = (titleFirst: boolean) =>
      searchPageDocuments(articles, 'expense', { matchText: () => true, titleFirst }).map(
        (hit) => hit.title
      )
    expect(titles(false)).toEqual(['Your first week', 'Expense policy'])
    expect(titles(true)).toEqual(['Expense policy', 'Your first week'])
  })
})

describe('an article gated by its front matter (DEC-205)', () => {
  test('is readable only by the roles it names, after its page access', () => {
    const gatedApp = {
      ...app,
      auth: { strategies: [{ type: 'emailAndPassword' }] },
    } as unknown as App
    const page = { name: 'kb', path: '/kb/:slug', access: 'authenticated' } as Page
    const article = articleDocument(
      gatedApp,
      page,
      { path: '/kb/budget', title: 'Hiring budget', slug: 'budget', access: ['admin'] },
      'Two roles this quarter'
    )
    expect(documentsReadableBy([article], gatedApp, member)).toEqual([])
    expect(documentsReadableBy([article], gatedApp, admin)).toHaveLength(1)
  })
})

describe('second resolution paths', () => {
  const gated = {
    name: 'intranet',
    auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'finance' }] },
    forms: [
      { name: 'payroll', access: { require: ['admin'] } },
      { name: 'feedback', access: { require: 'authenticated' } },
    ],
    components: [
      { name: 'banner', type: 'text', content: 'Template words' },
      { name: 'payroll-card', type: 'form', formRef: 'payroll' },
    ],
    pages: [
      {
        name: 'expenses',
        path: '/expenses',
        components: [{ type: 'section', children: [{ type: 'form', formRef: 'payroll' }] }],
      },
      {
        name: 'suggest',
        path: '/suggest',
        components: [{ type: 'form', formRef: 'feedback' }],
      },
      {
        name: 'dialog-gated',
        path: '/dialog-gated',
        components: [
          {
            type: 'container',
            children: [{ type: 'dialog', props: { id: 'pay' }, formRef: 'payroll' }],
          },
        ],
      },
      {
        name: 'via-template',
        path: '/via-template',
        components: [{ component: 'payroll-card' }, { $ref: 'banner' }],
      },
      {
        name: 'props-gated',
        path: '/props-gated',
        components: [
          { type: 'text', content: 'Open words' },
          { type: 'text', content: 'Hidden words', props: { visibility: { roles: ['admin'] } } },
        ],
      },
      { name: 'ledger', path: '/ledger', access: ['group:finance'], components: [] },
      { name: 'handbook', path: '/handbook/:slug', access: ['admin'], contentDir: {} },
    ],
  } as unknown as App

  const documents = declaredPageDocuments(gated)
  const urls = (session: SessionInfo | undefined) =>
    documentsReadableBy(documents, gated, session).map((document) => document.url)

  test('a page embedding a form the reader may not use is absent, as the router 404s it', () => {
    expect(urls(member)).not.toContain('/expenses')
    expect(urls(admin)).toContain('/expenses')
  })

  test('a nested dialog embedding a form the reader may not use hides the page too', () => {
    expect(urls(member)).not.toContain('/dialog-gated')
    expect(urls(admin)).toContain('/dialog-gated')
  })

  test('an authenticated-only embedded form hides the page from a visitor only', () => {
    expect(urls(undefined)).not.toContain('/suggest')
    expect(urls(member)).toContain('/suggest')
  })

  test('a form reached through a template reference gates the page too', () => {
    expect(urls(member)).not.toContain('/via-template')
    expect(urls(admin)).toContain('/via-template')
  })

  test('a referenced template contributes no text', () => {
    const viaTemplate = documents.find((document) => document.url === '/via-template')
    expect(viaTemplate?.text).not.toContain('Template words')
  })

  test('a subtree gated under `props.visibility` is not indexed', () => {
    const page = documents.find((document) => document.url === '/props-gated')
    expect(page?.text).toContain('Open words')
    expect(page?.text).not.toContain('Hidden words')
  })

  test('a `group:` page is readable by its members only', () => {
    expect(urls({ ...member, groups: ['finance'] })).toContain('/ledger')
    expect(urls(member)).not.toContain('/ledger')
  })

  test('an article of an admin-only contentDir page is absent for a member', () => {
    const handbook = gated.pages!.find((candidate) => candidate.name === 'handbook')!
    const article = articleDocument(
      gated,
      handbook,
      { path: '/handbook/salaries', title: 'Salaries', slug: 'salaries' },
      'Salary bands'
    )
    expect(documentsReadableBy([article], gated, member)).toEqual([])
    expect(documentsReadableBy([article], gated, admin)).toHaveLength(1)
  })

  test('hasGatedPage counts a page closed only by its embedded form', () => {
    const formOnly = {
      name: 'site',
      auth: gated.auth,
      forms: gated.forms,
      pages: [
        { name: 'suggest', path: '/suggest', components: [{ type: 'form', formRef: 'feedback' }] },
      ],
    } as unknown as App
    expect(hasGatedPage(formOnly)).toBe(true)
  })
})
