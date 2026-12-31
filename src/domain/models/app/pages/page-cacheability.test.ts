/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { classifyPageCacheability, classifyRenderablePath } from './page-cacheability'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

/** Build a minimal valid Page, overriding individual fields per test. */
const makePage = (overrides: Partial<Page>): Page =>
  ({ name: 'Test', path: '/', components: [], ...overrides }) as Page

/** Build a minimal App carrying the given pages. */
const makeAppWithPages = (pages: readonly Partial<Page>[]): App =>
  ({ name: 'Test', pages }) as unknown as App

/**
 * Build a minimal App whose single `/lp` page embeds a `formRef` form, with the
 * form carrying the given form-level `prefill` map.
 */
const makeAppWithFormPage = (
  prefill: Record<string, unknown> | undefined,
  componentType: 'form' | 'dialog' = 'form'
): App =>
  ({
    name: 'Test',
    pages: [
      {
        name: 'Landing',
        path: '/lp',
        components: [{ type: componentType, formRef: 'lead' }],
      },
    ],
    forms: [{ id: 1, name: 'lead', ...(prefill !== undefined ? { prefill } : {}) }],
  }) as unknown as App

/** A `/lp` page embedding the `lead` form, whose one field carries `defaultValue`. */
const makeAppWithFieldDefault = (defaultValue: string): App =>
  ({
    name: 'Test',
    pages: [{ name: 'Landing', path: '/lp', components: [{ type: 'form', formRef: 'lead' }] }],
    forms: [{ id: 1, name: 'lead', fields: [{ name: 'ref', defaultValue }] }],
  }) as unknown as App

describe('classifyPageCacheability — cacheable pages', () => {
  test('minimal public page with no dynamic signals', () => {
    expect(classifyPageCacheability(makePage({}))).toBe('static')
  })

  test('explicit public access ("all")', () => {
    expect(classifyPageCacheability(makePage({ access: 'all' }))).toBe('static')
  })

  test('page with $ref components and nested presentational children', () => {
    const page = makePage({
      components: [
        { $ref: 'hero', vars: { title: 'Welcome' } },
        {
          type: 'section',
          children: [{ type: 'container', children: [{ type: 'text', content: 'Hello' }] }],
        },
      ] as never,
    })
    expect(classifyPageCacheability(page)).toBe('static')
  })
})

describe('classifyPageCacheability — $app.origin in the head', () => {
  test('a canonical naming $app.origin is dynamic', () => {
    const page = makePage({ meta: { title: 'Home', canonical: '$app.origin/' } as never })
    expect(classifyPageCacheability(page)).toBe('dynamic')
  })

  test('a description naming $app.origin is dynamic', () => {
    const page = makePage({ meta: { title: 'Home', description: 'At $app.origin' } as never })
    expect(classifyPageCacheability(page)).toBe('dynamic')
  })

  test('a head naming only $app.name stays static', () => {
    const page = makePage({ meta: { title: '$app.name', canonical: '/home' } as never })
    expect(classifyPageCacheability(page)).toBe('static')
  })
})

describe('classifyPageCacheability — the `$children` slot', () => {
  test("a data-bound component a placement passes into a template's slot is dynamic", () => {
    const page = makePage({
      components: [
        {
          component: 'shell',
          children: [{ type: 'list', dataSource: { mode: 'list', table: 'tasks' } }],
        },
      ] as unknown as Page['components'],
    })
    const templates = [{ name: 'shell', type: 'flex', children: '$children' }]
    expect(classifyPageCacheability(page, templates)).toBe('dynamic')
  })

  test('a data-bound component a placement passes into a named slot is dynamic', () => {
    const page = makePage({
      components: [
        {
          component: 'shell',
          slots: { trail: [{ type: 'list', dataSource: { mode: 'list', table: 'tasks' } }] },
        },
      ] as unknown as Page['components'],
    })
    const templates = [
      {
        name: 'shell',
        type: 'flex',
        inputs: { trail: { kind: 'slot' } },
        children: '$slots.trail',
      },
    ]
    expect(classifyPageCacheability(page, templates)).toBe('dynamic')
  })
})

describe('classifyPageCacheability — not cacheable: access gating', () => {
  test('a page holding a two-step code form, at any depth, is dynamic', () => {
    const codeForm = { type: 'form', action: { type: 'auth', method: 'verifyTwoFactor' } }
    expect(classifyPageCacheability(makePage({ components: [codeForm] as never }))).toBe('dynamic')
    expect(
      classifyPageCacheability(
        makePage({ components: [{ type: 'container', children: [codeForm] }] as never })
      )
    ).toBe('dynamic')
    const signIn = { type: 'form', action: { type: 'auth', method: 'login' } }
    expect(classifyPageCacheability(makePage({ components: [signIn] as never }))).toBe('static')
  })

  test('access "authenticated"', () => {
    expect(classifyPageCacheability(makePage({ access: 'authenticated' as never }))).toBe('dynamic')
  })

  test('access role array', () => {
    expect(classifyPageCacheability(makePage({ access: ['admin'] as never }))).toBe('dynamic')
  })

  test('access object form with require', () => {
    expect(
      classifyPageCacheability(makePage({ access: { require: 'authenticated' } as never }))
    ).toBe('dynamic')
  })
})

describe('classifyPageCacheability — dynamic: database reads', () => {
  test('collection page', () => {
    const page = makePage({
      path: '/blog/:slug',
      collection: { table: 'posts', slugField: 'slug' } as never,
    })
    expect(classifyPageCacheability(page)).toBe('dynamic')
  })

  test('page-level dataSource', () => {
    const page = makePage({
      dataSource: { table: 'projects', mode: 'single', param: 'id' } as never,
    })
    expect(classifyPageCacheability(page)).toBe('dynamic')
  })

  test('structured data carrying an itemList reads rows per reader', () => {
    const itemList = {
      dataSource: { table: 'apps' },
      item: { name: '$record.name', url: '/apps/$record.slug' },
    }
    const page = makePage({ meta: { title: 'Apps', schema: { itemList } } as never })
    expect(classifyPageCacheability(page)).toBe('dynamic')
    const aliased = makePage({ meta: { title: 'Apps', structuredData: { itemList } } as never })
    expect(classifyPageCacheability(aliased)).toBe('dynamic')
  })

  test('a comment count or thread, either display, at any depth, reads record data', () => {
    for (const comments of [
      { type: 'comments', display: 'count', table: 'books', recordId: '1' },
      { type: 'comments', table: 'books', recordId: '1', hideWhenEmpty: true },
    ]) {
      const page = makePage({
        components: [{ type: 'section', children: [comments] }] as never,
      })
      expect(classifyPageCacheability(page)).toBe('dynamic')
      const app = makeAppWithPages([{ name: 'Book', path: '/book', components: page.components }])
      expect(classifyRenderablePath(app, '/book').readsRecordData).toBe(true)
    }
  })

  test('structured data without an itemList stays static', () => {
    const page = makePage({
      meta: { title: 'Home', schema: { organization: { name: 'Acme' } } } as never,
    })
    expect(classifyPageCacheability(page)).toBe('static')
  })

  test('file-sourced page (single-file `source` stays a documented follow-up)', () => {
    expect(
      classifyPageCacheability(makePage({ source: { file: './pages/home.html' } as never }))
    ).toBe('dynamic')
  })

  test('markdown page WITHOUT a contentDir has no corpus to measure', () => {
    expect(
      classifyPageCacheability(makePage({ markdown: { file: './content/about.md' } as never }))
    ).toBe('dynamic')
  })

  test('layout.sidebar is database-bound, so it is NOT a content signal', () => {
    // `SidebarItem.dataSource` is REQUIRED — a corpus checksum over the
    // contentDir cannot observe a row written to that table, so a contentDir
    // page carrying a sidebar must stay dynamic rather than become `content`.
    const sidebar = [
      {
        dataSource: { table: 'projects' },
        template: { label: '$record.name', href: '/p/$record.id' },
      },
    ]
    expect(classifyPageCacheability(makePage({ layout: { sidebar } as never }))).toBe('dynamic')
    expect(
      classifyPageCacheability(
        makePage({
          path: '/docs/:path*',
          contentDir: { directory: './content/docs' } as never,
          markdown: { layout: 'docs' } as never,
          layout: { sidebar } as never,
        })
      )
    ).toBe('dynamic')
  })
})

describe('classifyPageCacheability — dynamic: other signals', () => {
  test('presence-enabled page', () => {
    expect(classifyPageCacheability(makePage({ presence: true }))).toBe('dynamic')
  })

  test('a :param path with NO contentDir has no corpus to checksum', () => {
    expect(classifyPageCacheability(makePage({ path: '/users/:id' }))).toBe('dynamic')
  })

  test('a backlinks list, on the page or in a template it places, lists per reader', () => {
    const own = makePage({ components: [{ type: 'backlinks' }] as Page['components'] })
    expect(classifyPageCacheability(own)).toBe('dynamic')
    const placing = makePage({ components: [{ component: 'footer' }] as Page['components'] })
    const footer = { name: 'footer', type: 'container', children: [{ type: 'backlinks' }] }
    expect(classifyPageCacheability(placing, [footer])).toBe('dynamic')
  })

  test('a backlinks list stays per reader when it also carries a medium rule', () => {
    const printed = { type: 'backlinks', visibility: { media: 'print' } }
    const page = makePage({ components: [printed] as Page['components'] })
    expect(classifyPageCacheability(page)).toBe('dynamic')
  })
})

/** A page drawing one text node under `visibility`. */
const pageWith = (visibility: Record<string, unknown>) =>
  makePage({ components: [{ type: 'text', content: 'x', visibility }] as Page['components'] })

describe('classifyPageCacheability — a visibility rule on the medium', () => {
  test('a node whose only rule is the medium leaves the page cacheable', () => {
    expect(classifyPageCacheability(pageWith({ media: 'print' }))).toBe('static')
    expect(classifyPageCacheability(pageWith({ media: 'screen' }))).toBe('static')
  })

  test('the medium beside a role, a session or a condition stays uncacheable for that rule', () => {
    expect(classifyPageCacheability(pageWith({ media: 'print', roles: ['admin'] }))).toBe('dynamic')
    expect(classifyPageCacheability(pageWith({ media: 'screen', when: 'authenticated' }))).toBe(
      'dynamic'
    )
    const condition = { field: '$user.role', operator: 'equals', value: 'admin' }
    expect(classifyPageCacheability(pageWith({ media: 'print', condition }))).toBe('dynamic')
  })
})

describe('classifyPageCacheability — content: filesystem-backed collections', () => {
  test('a bare contentDir page is content, not dynamic', () => {
    expect(
      classifyPageCacheability(makePage({ contentDir: { directory: './content/blog' } as never }))
    ).toBe('content')
  })

  test('the full docs shape — contentDir + markdown + :param — is content', () => {
    const page = makePage({
      path: '/handbook/:path*',
      contentDir: { directory: './content/handbook', slugFrom: 'filepath' } as never,
      markdown: { layout: 'docs' } as never,
    })
    expect(classifyPageCacheability(page)).toBe('content')
  })

  test('a contentDir page that ALSO trips a non-filesystem signal falls back to dynamic', () => {
    const base = {
      path: '/handbook/:path*',
      contentDir: { directory: './content/handbook' } as never,
      markdown: { layout: 'docs' } as never,
    }
    expect(classifyPageCacheability(makePage({ ...base, presence: true }))).toBe('dynamic')
    expect(classifyPageCacheability(makePage({ ...base, access: ['admin'] as never }))).toBe(
      'dynamic'
    )
    expect(
      classifyPageCacheability(
        makePage({ ...base, collection: { table: 'posts', slugField: 'slug' } as never })
      )
    ).toBe('dynamic')
    expect(
      classifyPageCacheability(
        makePage({ ...base, dataSource: { table: 'projects', mode: 'list' } as never })
      )
    ).toBe('dynamic')
    expect(
      classifyPageCacheability(makePage({ ...base, source: { file: './x.md' } as never }))
    ).toBe('dynamic')
  })

  test('a contentDir page with a component-level dataSource is dynamic', () => {
    const page = makePage({
      path: '/handbook/:path*',
      contentDir: { directory: './content/handbook' } as never,
      components: [{ type: 'table', dataSource: { table: 'users' } }] as never,
    })
    expect(classifyPageCacheability(page)).toBe('dynamic')
  })
})

describe('classifyPageCacheability — dynamic: component-level dataSource', () => {
  test('top-level component with a dataSource', () => {
    const page = makePage({
      components: [{ type: 'table', dataSource: { table: 'users' } }] as never,
    })
    expect(classifyPageCacheability(page)).toBe('dynamic')
  })

  test('deeply nested child component with a dataSource (recursion)', () => {
    const page = makePage({
      components: [
        {
          type: 'section',
          children: [
            {
              type: 'container',
              children: [{ type: 'search-list', dataSource: { table: 'articles' } }],
            },
          ],
        },
      ] as never,
    })
    expect(classifyPageCacheability(page)).toBe('dynamic')
  })

  test('purely presentational deeply nested tree stays static', () => {
    const page = makePage({
      components: [
        {
          type: 'section',
          children: [{ type: 'container', children: [{ type: 'text', children: ['Just text'] }] }],
        },
      ] as never,
    })
    expect(classifyPageCacheability(page)).toBe('static')
  })
})

describe('classifyRenderablePath', () => {
  test('the default homepage ("/" with no authored pages) is static', () => {
    expect(classifyRenderablePath(makeAppWithPages([]), '/')).toEqual({
      verdict: 'static',
      page: undefined,
      readsRecordData: false,
    })
    expect(classifyRenderablePath({ name: 'Test' } as unknown as App, '/').verdict).toBe('static')
  })

  test('an unmatched non-root path is dynamic (it 404s)', () => {
    expect(classifyRenderablePath(makeAppWithPages([]), '/missing').verdict).toBe('dynamic')
    expect(
      classifyRenderablePath(
        makeAppWithPages([{ name: 'About', path: '/about', components: [] }]),
        '/nope'
      ).verdict
    ).toBe('dynamic')
  })

  test('a matched static page is static', () => {
    const app = makeAppWithPages([{ name: 'About', path: '/about', components: [] }])
    expect(classifyRenderablePath(app, '/about').verdict).toBe('static')
  })

  test('a matched database-backed collection page is dynamic', () => {
    const app = makeAppWithPages([
      {
        name: 'Blog',
        path: '/blog/:slug',
        collection: { table: 'posts', slugField: 'slug' },
      } as never,
    ])
    expect(classifyRenderablePath(app, '/blog/hello').verdict).toBe('dynamic')
  })

  // A dynamic page's response headers depend on WHY it is dynamic: one whose
  // bytes change when a record is written must be revalidated on every visit,
  // one that varies only with its URL may still be shared briefly.
  describe('readsRecordData', () => {
    test('a page naming the reader is dynamic and revalidated on every visit', () => {
      const app = makeAppWithPages([
        {
          name: 'Home',
          path: '/',
          components: [
            {
              type: 'sidebar',
              groups: [
                {
                  label: 'My apps',
                  source: {
                    endpoint: '/api/tables/apps/records',
                    labelKey: 'name',
                    hrefTemplate: '/apps/{name}',
                    query: { filter: 'owner:$currentUser.id' },
                  },
                },
              ],
            },
          ],
        } as never,
      ])
      expect(classifyRenderablePath(app, '/')).toMatchObject({
        verdict: 'dynamic',
        readsRecordData: true,
      })
    })

    test('a record gate written as a typed reader reference is dynamic too', () => {
      const app = makeAppWithPages([
        {
          name: 'Home',
          path: '/',
          components: [
            {
              type: 'button',
              visibility: {
                record: {
                  field: 'owner',
                  eq: { kind: 'currentUser', path: { kind: 'scalar', name: 'id' } },
                },
              },
            },
          ],
        } as never,
      ])
      expect(classifyRenderablePath(app, '/')).toMatchObject({
        verdict: 'dynamic',
        readsRecordData: true,
      })
    })

    test('a page listing records through a component dataSource reads record data', () => {
      const app = makeAppWithPages([
        {
          name: 'Home',
          path: '/',
          components: [{ type: 'list', dataSource: { table: 'attendees' }, children: [] }],
        } as never,
      ])
      expect(classifyRenderablePath(app, '/')).toMatchObject({
        verdict: 'dynamic',
        readsRecordData: true,
      })
    })

    test('a record list reached through a template reads record data', () => {
      const app = {
        name: 'Test',
        components: [{ name: 'feed', type: 'list', dataSource: { table: 'news' }, children: [] }],
        pages: [{ name: 'News', path: '/news', components: [{ component: 'feed' }] }],
      } as unknown as App
      expect(classifyRenderablePath(app, '/news').readsRecordData).toBe(true)
    })

    test('a collection page and a sidebar page read record data', () => {
      const app = makeAppWithPages([
        {
          name: 'Blog',
          path: '/blog/:slug',
          collection: { table: 'posts', slugField: 'slug' },
        } as never,
        {
          name: 'Shell',
          path: '/shell',
          components: [],
          layout: { sidebar: { dataSource: { table: 'menu' } } },
        } as never,
      ])
      expect(classifyRenderablePath(app, '/blog/hello').readsRecordData).toBe(true)
      expect(classifyRenderablePath(app, '/shell').readsRecordData).toBe(true)
    })

    test('an invitation page is dynamic and revalidated, since answering it changes it', () => {
      const app = makeAppWithPages([
        { name: 'Invite', path: '/invite', components: [], invitation: {} } as never,
      ])
      expect(classifyRenderablePath(app, '/invite')).toMatchObject({
        verdict: 'dynamic',
        readsRecordData: true,
      })
    })

    test('a :param or presence page that reads no table does not read record data', () => {
      const app = makeAppWithPages([
        { name: 'Doc', path: '/docs/:slug', components: [] },
        { name: 'Live', path: '/live', components: [], presence: true } as never,
      ])
      expect(classifyRenderablePath(app, '/docs/intro')).toMatchObject({
        verdict: 'dynamic',
        readsRecordData: false,
      })
      expect(classifyRenderablePath(app, '/live').readsRecordData).toBe(false)
    })

    test('a two-step code page is marked per-visit; a page without a code form is not', () => {
      const app = makeAppWithPages([
        {
          name: 'Code',
          path: '/two-step',
          components: [
            { type: 'form', action: { type: 'auth', method: 'verifyTwoFactor' } },
          ] as never,
        },
        { name: 'About', path: '/about', components: [] },
      ])
      expect(classifyRenderablePath(app, '/two-step')).toMatchObject({
        verdict: 'dynamic',
        perVisit: true,
      })
      expect(classifyRenderablePath(app, '/about').perVisit).toBeUndefined()
    })

    test('a page whose sidebar folds remembers the fold, so it is dynamic and per-visit; one that does not fold is not', () => {
      const app = makeAppWithPages([
        {
          name: 'Inbox',
          path: '/inbox',
          components: [{ type: 'sidebar', collapsible: 'icon' }] as never,
        },
        {
          name: 'Fixed',
          path: '/fixed',
          components: [{ type: 'sidebar', collapsible: 'none' }] as never,
        },
      ])
      expect(classifyRenderablePath(app, '/inbox')).toMatchObject({
        verdict: 'dynamic',
        perVisit: true,
      })
      expect(classifyRenderablePath(app, '/fixed').perVisit).toBeUndefined()
    })

    test('a spreadsheet page is dynamic, reads record data and is drawn per reader', () => {
      const app = makeAppWithPages([
        {
          name: 'Budget',
          path: '/budget',
          components: [
            { type: 'spreadsheet', table: 'budgets', record: '1', field: 'workbook' },
          ] as never,
        },
        { name: 'About', path: '/about', components: [] },
      ])
      expect(classifyRenderablePath(app, '/budget')).toMatchObject({
        verdict: 'dynamic',
        readsRecordData: true,
        perReader: true,
      })
      expect(classifyRenderablePath(app, '/about').perReader).toBeUndefined()
    })

    test('a static page and an unmatched path do not read record data', () => {
      const app = makeAppWithPages([{ name: 'About', path: '/about', components: [] }])
      expect(classifyRenderablePath(app, '/about').readsRecordData).toBe(false)
      expect(classifyRenderablePath(app, '/nope').readsRecordData).toBe(false)
    })
  })

  // The relaxation applies to the contentDir
  // collection and must NOT leak to a corpus-less `:param` page beside it.
  test('a contentDir article is content and carries its page (for the corpus scan)', () => {
    const app = makeAppWithPages([
      {
        name: 'Handbook',
        path: '/handbook/:path*',
        components: [],
        contentDir: { directory: 'content/handbook', slugFrom: 'filepath' },
        markdown: { layout: 'docs' },
      } as never,
      { name: 'Report', path: '/reports/:reportId', components: [] },
    ])
    const content = classifyRenderablePath(app, '/handbook/overview')
    expect(content.verdict).toBe('content')
    expect(content.page?.contentDir?.directory).toBe('content/handbook')

    expect(classifyRenderablePath(app, '/reports/q3-2026').verdict).toBe('dynamic')
  })

  // A page embedding a formRef form whose form-level `prefill` reads `$query.*`
  // renders query-dependent output. The page cache is keyed by path only, so
  // such a page must be excluded from the cache.
  test('a page embedding a formRef form with a $query prefill is NOT cacheable', () => {
    const app = makeAppWithFormPage({ campaign: '$query.campaign' })
    expect(classifyRenderablePath(app, '/lp').verdict).toBe('dynamic')
  })

  test('a dialog formRef form with a $query prefill is also NOT cacheable', () => {
    const app = makeAppWithFormPage({ campaign: '$query.campaign' }, 'dialog')
    expect(classifyRenderablePath(app, '/lp').verdict).toBe('dynamic')
  })

  test('a page embedding a formRef form with no $query prefill stays static', () => {
    expect(classifyRenderablePath(makeAppWithFormPage(undefined), '/lp').verdict).toBe('static')
    expect(classifyRenderablePath(makeAppWithFormPage({ campaign: 'Static' }), '/lp').verdict).toBe(
      'static'
    )
    expect(
      classifyRenderablePath(makeAppWithFormPage({ email: '$user.email' }), '/lp').verdict
    ).toBe('static')
  })

  test('a formRef form with a $now prefill is NOT cacheable (the instant would freeze)', () => {
    expect(classifyRenderablePath(makeAppWithFormPage({ at: '$now' }), '/lp').verdict).toBe(
      'dynamic'
    )
  })

  test('a formRef form whose FIELD default reads $query or $now is NOT cacheable', () => {
    expect(classifyRenderablePath(makeAppWithFieldDefault('$query.ref'), '/lp').verdict).toBe(
      'dynamic'
    )
    expect(classifyRenderablePath(makeAppWithFieldDefault('$now'), '/lp').verdict).toBe('dynamic')
    expect(classifyRenderablePath(makeAppWithFieldDefault('Plain'), '/lp').verdict).toBe('static')
  })

  test('a page form whose own inlinePrefill reads $now is NOT cacheable', () => {
    const app = {
      name: 'Test',
      pages: [
        {
          name: 'Landing',
          path: '/lp',
          components: [
            { type: 'form', formRef: 'lead', inlinePrefill: { prefill: { at: '$now' } } },
          ],
        },
      ],
      forms: [{ id: 1, name: 'lead' }],
    } as unknown as App
    expect(classifyRenderablePath(app, '/lp').verdict).toBe('dynamic')
  })
})

// ── Templates and breakpoint children ──────────────────────────────────────
//
// The verdict must read the page AS RENDERED: a `$ref` / `component` reference
// is expanded from `app.components`, and `responsive.<bp>.children` is drawn
// beside `children`. Each signal is checked through both reference spellings.

/** A form-prefill-free app placing `placed` on `/lp`, with the given templates. */
const makeAppPlacing = (
  placed: unknown,
  templates: readonly unknown[],
  forms: readonly unknown[] = []
): App =>
  ({
    name: 'Test',
    pages: [{ name: 'Landing', path: '/lp', components: [placed] }],
    components: templates,
    forms,
  }) as unknown as App

const REFERENCE_SPELLINGS = [
  ['$ref', (name: string) => ({ $ref: name, vars: { heading: 'Hello' } })],
  ['component', (name: string) => ({ component: name })],
] as const

const leadForm = (extra: Record<string, unknown>) => ({ id: 1, name: 'lead', ...extra })

describe('classifyRenderablePath — signals reached through a template', () => {
  REFERENCE_SPELLINGS.forEach(([spelling, place]) => {
    test(`${spelling}: a template with a dataSource is dynamic`, () => {
      const app = makeAppPlacing(place('feed'), [
        { name: 'feed', type: 'list', dataSource: { table: 'announcements' } },
      ])
      expect(classifyRenderablePath(app, '/lp').verdict).toBe('dynamic')
    })

    test(`${spelling}: a template embedding a form prefilled from $query is dynamic`, () => {
      const app = makeAppPlacing(
        place('signup'),
        [{ name: 'signup', type: 'container', children: [{ type: 'form', formRef: 'lead' }] }],
        [leadForm({ prefill: { campaign: '$query.campaign' } })]
      )
      expect(classifyRenderablePath(app, '/lp').verdict).toBe('dynamic')
    })

    test(`${spelling}: a template embedding a form whose field defaults to $now is dynamic`, () => {
      const app = makeAppPlacing(
        place('signup'),
        [{ name: 'signup', type: 'form', formRef: 'lead' }],
        [leadForm({ fields: [{ name: 'at', defaultValue: '$now' }] })]
      )
      expect(classifyRenderablePath(app, '/lp').verdict).toBe('dynamic')
    })

    test(`${spelling}: a template form whose own inlinePrefill reads $query is dynamic`, () => {
      const app = makeAppPlacing(
        place('signup'),
        [
          {
            name: 'signup',
            type: 'form',
            formRef: 'lead',
            inlinePrefill: { prefill: { ref: '$query.ref' } },
          },
        ],
        [leadForm({})]
      )
      expect(classifyRenderablePath(app, '/lp').verdict).toBe('dynamic')
    })

    test(`${spelling}: a template printing $app.origin is dynamic`, () => {
      const app = makeAppPlacing(place('share'), [
        { name: 'share', type: 'text', content: 'Share: $app.origin/lp' },
      ])
      expect(classifyRenderablePath(app, '/lp').verdict).toBe('dynamic')
    })

    test(`${spelling}: a signal two templates deep is detected`, () => {
      const app = makeAppPlacing(place('outer'), [
        { name: 'outer', type: 'section', children: [{ component: 'inner' }] },
        { name: 'inner', type: 'list', dataSource: { table: 'announcements' } },
      ])
      expect(classifyRenderablePath(app, '/lp').verdict).toBe('dynamic')
    })

    test(`${spelling}: a template reading only its vars stays static`, () => {
      const app = makeAppPlacing(place('hero'), [
        { name: 'hero', type: 'container', children: [{ type: 'text', content: '$heading' }] },
      ])
      expect(classifyRenderablePath(app, '/lp').verdict).toBe('static')
    })
  })

  test('a template placing itself terminates with a verdict', () => {
    const app = makeAppPlacing({ component: 'loop' }, [
      { name: 'loop', type: 'section', children: [{ component: 'loop' }] },
    ])
    expect(classifyRenderablePath(app, '/lp').verdict).toBe('static')
  })

  test('an A → B → A cycle terminates, and still sees a signal on the way', () => {
    const templates = [
      { name: 'a', type: 'section', children: [{ $ref: 'b' }] },
      { name: 'b', type: 'section', children: [{ $ref: 'a' }] },
    ]
    expect(classifyRenderablePath(makeAppPlacing({ $ref: 'a' }, templates), '/lp').verdict).toBe(
      'static'
    )
    const withFeed = [
      templates[0],
      { name: 'b', type: 'section', children: [{ $ref: 'a' }, { type: 'list', dataSource: {} }] },
    ]
    expect(classifyRenderablePath(makeAppPlacing({ $ref: 'a' }, withFeed), '/lp').verdict).toBe(
      'dynamic'
    )
  })

  test('a reference to an undeclared template stays static', () => {
    expect(classifyRenderablePath(makeAppPlacing({ $ref: 'missing' }, []), '/lp').verdict).toBe(
      'static'
    )
  })
})

/** A container whose `child` exists only in the desktop layout. */
const atDesktop = (child: unknown) => ({
  type: 'container',
  children: [{ type: 'text', content: 'Latest' }],
  responsive: { md: { children: [child] } },
})

describe('classifyRenderablePath — signals only in a breakpoint', () => {
  test('a record list only in responsive.md.children is dynamic', () => {
    const app = makeAppPlacing(atDesktop({ type: 'list', dataSource: { table: 'news' } }), [])
    expect(classifyRenderablePath(app, '/lp').verdict).toBe('dynamic')
  })

  test('a query-prefilled form only in responsive.md.children is dynamic', () => {
    const app = makeAppPlacing(
      atDesktop({ type: 'form', formRef: 'lead' }),
      [],
      [leadForm({ prefill: { campaign: '$query.campaign' } })]
    )
    expect(classifyRenderablePath(app, '/lp').verdict).toBe('dynamic')
  })

  test('a template placed only in responsive.md.children is followed', () => {
    const app = makeAppPlacing(atDesktop({ component: 'share' }), [
      { name: 'share', type: 'text', content: '$app.origin' },
    ])
    expect(classifyRenderablePath(app, '/lp').verdict).toBe('dynamic')
  })

  test('presentational breakpoint children stay static', () => {
    const app = makeAppPlacing(atDesktop({ type: 'text', content: 'Wide layout' }), [])
    expect(classifyRenderablePath(app, '/lp').verdict).toBe('static')
  })
})

describe('classifyPageCacheability — templates argument', () => {
  test('reads a placed template when given app.components', () => {
    const page = makePage({ components: [{ component: 'feed' }] as never })
    const templates = [{ name: 'feed', type: 'list', dataSource: { table: 'x' } }]
    expect(classifyPageCacheability(page, templates)).toBe('dynamic')
    expect(classifyPageCacheability(page)).toBe('static')
  })
})

/** Whether the page at `/p` is revalidated on every visit. */
const revalidated = (page: Partial<Page>, auth?: Readonly<Record<string, unknown>>) => {
  const app = {
    name: 'Test',
    pages: [{ name: 'P', path: '/p', ...page }],
    auth,
  } as unknown as App
  const verdict = classifyRenderablePath(app, '/p')
  return verdict.verdict === 'dynamic' && verdict.readsRecordData
}

describe('classifyRenderablePath — output that differs by session', () => {
  test('a component shown only when signed in or signed out is revalidated', () => {
    expect(
      revalidated({
        components: [{ type: 'text', content: 'Hi', visibility: { when: 'authenticated' } }],
      } as never)
    ).toBe(true)
  })

  test('a role gate, a $user condition and a capability are revalidated', () => {
    for (const visibility of [
      { roles: ['admin'] },
      { condition: { field: '$user.emailVerified', operator: 'eq', value: true } },
      { capability: 'manageUsers' },
    ]) {
      expect(revalidated({ components: [{ type: 'text', visibility }] } as never)).toBe(true)
    }
  })

  test('a gated item inside a command is found', () => {
    const command = {
      type: 'command',
      groups: [{ items: [{ label: 'Mine', visibility: { when: 'authenticated' } }] }],
    }
    expect(revalidated({ components: [command] } as never)).toBe(true)
  })

  test('a gate inside a placed template is found', () => {
    const app = {
      name: 'Test',
      pages: [{ name: 'P', path: '/p', components: [{ component: 'cta' }] }],
      components: [{ name: 'cta', type: 'text', visibility: { when: 'unauthenticated' } }],
    } as unknown as App
    expect(classifyRenderablePath(app, '/p').verdict).toBe('dynamic')
  })

  test('a gate key not known to be session-free counts', () => {
    expect(
      revalidated({ components: [{ type: 'text', visibility: { future: true } }] } as never)
    ).toBe(true)
  })

  test('a gate on what the page declares or the server runs stays static', () => {
    const page = { components: [{ type: 'text', visibility: { runtime: 'storage' } }] }
    const app = { name: 'Test', pages: [{ name: 'P', path: '/p', ...page }] } as unknown as App
    expect(classifyRenderablePath(app, '/p').verdict).toBe('static')
  })

  test('a gate on the address query or a repeat element stays static', () => {
    for (const visibility of [
      { query: { tab: ['open'] } },
      { item: { field: 'status', eq: 'failed' } },
    ]) {
      const page = { components: [{ type: 'text', visibility }] }
      const app = { name: 'Test', pages: [{ name: 'P', path: '/p', ...page }] } as unknown as App
      expect(classifyRenderablePath(app, '/p').verdict).toBe('static')
    }
  })

  test('the verdict is computed once per app and page', () => {
    const app = {
      name: 'Test',
      pages: [{ name: 'P', path: '/p', components: [] }],
    } as unknown as App
    expect(classifyRenderablePath(app, '/p')).toBe(classifyRenderablePath(app, '/p'))
  })

  test('the auth.landingPath page is revalidated', () => {
    expect(revalidated({ components: [] }, { landingPath: '/p' })).toBe(true)
    expect(revalidated({ components: [] }, { landingPath: '/elsewhere' })).toBe(false)
  })
})

describe('classifyRenderablePath — one answer per respondent', () => {
  test('a page embedding a form that takes one answer per browser is never stored', () => {
    const app = {
      name: 'Test',
      pages: [{ name: 'Visit', path: '/visit', components: [{ type: 'form', formRef: 'day' }] }],
      forms: [{ id: 1, name: 'day', availability: { oneResponsePer: 'browser' } }],
    } as unknown as App
    expect(classifyRenderablePath(app, '/visit')).toMatchObject({
      verdict: 'dynamic',
      perVisit: true,
    })
  })

  test('the same page embedding an unlimited form keeps its verdict', () => {
    const app = makeAppWithFormPage(undefined)
    expect(classifyRenderablePath(app, '/lp').perVisit).toBeUndefined()
  })
})

describe('classifyPageCacheability — rows read outside a dataSource', () => {
  test('a page holding only a code block folding an endpoint is not static', () => {
    const page = makePage({
      components: [
        {
          type: 'code',
          contentFrom: { endpoint: '/api/tables/items/records', template: '{name}' },
        },
      ] as never,
    })
    expect(classifyPageCacheability(page)).toBe('dynamic')
  })

  test('a fold placed inside a container is not static either', () => {
    const page = makePage({
      components: [
        { type: 'section', children: [{ type: 'code', contentFrom: { endpoint: '/api/x' } }] },
      ] as never,
    })
    expect(classifyPageCacheability(page)).toBe('dynamic')
  })

  test('a fold page is revalidated on every visit, as a page reading records', () => {
    const app = makeAppWithPages([
      {
        name: 'Fold',
        path: '/fold',
        components: [{ type: 'code', contentFrom: { endpoint: '/api/x' } }] as never,
      },
    ])
    expect(classifyRenderablePath(app, '/fold').readsRecordData).toBe(true)
  })

  test('an inline form field drawing its choices from a source is not static', () => {
    const page = makePage({
      components: [
        {
          type: 'form',
          fields: [
            {
              name: 'role',
              type: 'single-select',
              optionsSource: { system: { endpoint: '/api/x' } },
            },
          ],
        },
      ] as never,
    })
    expect(classifyPageCacheability(page)).toBe('dynamic')
  })

  test('a code block with literal content stays static', () => {
    const page = makePage({ components: [{ type: 'code', content: 'echo hi' }] as never })
    expect(classifyPageCacheability(page)).toBe('static')
  })

  test("bound data in a card's footer, an item's media or a gallery card is dynamic", () => {
    const bound = { type: 'text', dataSource: { table: 'orders', mode: 'single', param: 'id' } }
    for (const host of [
      { type: 'card', footer: [{ type: 'container', children: [bound] }] },
      { type: 'item', media: bound },
      { type: 'carousel', galleryCard: { children: [bound] } },
    ]) {
      expect(classifyPageCacheability(makePage({ components: [host] as never }))).toBe('dynamic')
    }
    const plain = { type: 'card', footer: [{ type: 'text', content: 'Open daily' }] }
    expect(classifyPageCacheability(makePage({ components: [plain] as never }))).toBe('static')
  })
})
