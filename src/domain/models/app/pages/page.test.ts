/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable @typescript-eslint/ban-ts-comment -- the next line takes this test file out of the type check */
// @ts-nocheck
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PageSchema, PagesSchema } from './page'

describe('PageSchema', () => {
  test('should accept page with required properties only', () => {
    // GIVEN: Minimal page with name, path, meta, components
    const page = {
      name: 'home',
      path: '/',
      meta: {
        lang: 'en-US',
        title: 'Home Page',
        description: 'Welcome to our homepage',
      },
      components: [],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Minimal page should be accepted
    expect(result.name).toBe('home')
    expect(result.path).toBe('/')
    expect(result.meta.title).toBe('Home Page')
    expect(result.components).toEqual([])
  })

  test('should accept page with all optional properties', () => {
    // GIVEN: Complete page with id and scripts
    const page = {
      id: 'home-page',
      name: 'home',
      path: '/',
      meta: {
        lang: 'en-US',
        title: 'Welcome',
        description: 'Welcome to our platform',
      },
      components: [],
      scripts: {
        features: {
          analytics: true,
        },
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Complete page should be accepted
    expect(result.id).toBe('home-page')
    expect(result.scripts.features.analytics).toBe(true)
  })

  test('should accept home path', () => {
    // GIVEN: Page with root path
    const page = {
      name: 'home',
      path: '/',
      meta: {
        lang: 'en-US',
        title: 'Home',
        description: 'Homepage',
      },
      components: [],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Root path should be accepted
    expect(result.path).toBe('/')
  })

  test('should accept nested path', () => {
    // GIVEN: Page with nested URL path
    const page = {
      name: 'pricing',
      path: '/products/pricing',
      meta: {
        lang: 'en-US',
        title: 'Pricing',
        description: 'Product pricing',
      },
      components: [],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Nested path should be accepted
    expect(result.path).toBe('/products/pricing')
  })

  test('should accept page with components containing direct components', () => {
    // GIVEN: Page with direct component definitions
    const page = {
      name: 'simple',
      path: '/simple',
      meta: {
        lang: 'en-US',
        title: 'Simple Page',
        description: 'Simple page',
      },
      components: [
        {
          type: 'container',
          element: 'section',
          props: {
            id: 'hero',
          },
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Direct components should be accepted
    expect(result.components).toHaveLength(1)
    expect(result.components[0].type).toBe('container')
  })

  test('should accept page with scripts configuration', () => {
    // GIVEN: Page with scripts and features
    const page = {
      name: 'interactive',
      path: '/interactive',
      meta: {
        lang: 'en-US',
        title: 'Interactive',
        description: 'Interactive page',
      },
      components: [],
      scripts: {
        features: {
          analytics: true,
          chatWidget: true,
        },
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Scripts configuration should be accepted
    expect(result.scripts.features.analytics).toBe(true)
    expect(result.scripts.features.chatWidget).toBe(true)
  })

  test('should accept page with access: all', () => {
    // GIVEN: Page with explicit public access
    const page = {
      name: 'public',
      path: '/public',
      meta: { lang: 'en-US', title: 'Public', description: 'Public page' },
      components: [],
      access: 'all',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Access should be accepted
    expect(result.access).toBe('all')
  })

  test('should accept page with access: authenticated', () => {
    // GIVEN: Page requiring authentication
    const page = {
      name: 'dashboard',
      path: '/dashboard',
      meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
      components: [],
      access: 'authenticated',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Access should be accepted
    expect(result.access).toBe('authenticated')
  })

  test('should accept page with role-based access', () => {
    // GIVEN: Page restricted to admin role
    const page = {
      name: 'admin',
      path: '/admin',
      meta: { lang: 'en-US', title: 'Admin', description: 'Admin panel' },
      components: [],
      access: ['admin'],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Access should be accepted
    expect(result.access).toEqual(['admin'])
  })

  test('should accept page with extended access and redirect', () => {
    // GIVEN: Page with extended access config
    const page = {
      name: 'profile',
      path: '/profile',
      meta: { lang: 'en-US', title: 'Profile', description: 'User profile' },
      components: [],
      access: {
        require: 'authenticated',
        redirectTo: '/login',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Extended access should be accepted
    expect(result.access).toEqual({ require: 'authenticated', redirectTo: '/login' })
  })

  test('should accept page without access (defaults to public)', () => {
    // GIVEN: Page without access field
    const page = {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', description: 'Homepage' },
      components: [],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Access should be undefined (treated as public)
    expect(result.access).toBeUndefined()
  })

  test('should accept page with comprehensive metadata', () => {
    // GIVEN: Page with SEO, social, structured data, and analytics
    const page = {
      name: 'product_page',
      path: '/product',
      meta: {
        lang: 'en-US',
        title: 'Amazing Product',
        description: 'The best product ever',
        keywords: 'product, amazing, best',
        author: 'Company',
        canonical: 'https://example.com/product',
        openGraph: {
          title: 'Amazing Product',
          description: 'The best product',
          type: 'website',
          url: 'https://example.com/product',
          image: 'https://example.com/og-image.jpg',
        },
        twitter: {
          card: 'summary_large_image',
          title: 'Amazing Product',
          description: 'The best product',
          image: 'https://example.com/twitter-image.jpg',
          site: '@company',
        },
        analytics: {
          providers: [
            {
              name: 'google',
              enabled: true,
              config: {
                trackingId: 'G-XXXXXXXXXX',
              },
            },
          ],
        },
      },
      components: [],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Comprehensive metadata should be accepted
    expect(result.meta.title).toBe('Amazing Product')
    expect(result.meta.openGraph.type).toBe('website')
    expect(result.meta.twitter.card).toBe('summary_large_image')
    expect(result.meta.analytics.providers[0].name).toBe('google')
  })

  test('should accept page with collection configuration', () => {
    // GIVEN: Collection page that generates routes from table records
    const page = {
      name: 'blog-post',
      path: '/blog/:slug',
      meta: {
        lang: 'en-US',
        title: 'Blog Post',
        description: 'A blog post',
      },
      components: [],
      collection: {
        table: 'posts',
        slugField: 'slug',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Collection config should be accepted
    expect(result.collection?.table).toBe('posts')
    expect(result.collection?.slugField).toBe('slug')
    expect(result.collection?.filter).toBeUndefined()
  })

  test('should accept a collection scoped to a parent field that resumes on the reader first unfinished record', () => {
    // GIVEN: A lesson page whose neighbours stay in the course and which resumes
    const page = {
      name: 'lesson',
      path: '/lessons/:slug',
      meta: { lang: 'en-US', title: 'Lesson', description: 'A lesson' },
      components: [],
      collection: {
        table: 'lessons',
        slugField: 'slug',
        scope: 'course',
        resume: { table: 'completions', link: 'lesson', user: 'member' },
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: The scope and the resume lookup are kept
    expect(result.collection?.scope).toBe('course')
    expect(result.collection?.resume).toEqual({
      table: 'completions',
      link: 'lesson',
      user: 'member',
    })
  })

  test('should refuse a resume lookup that does not name the person field', () => {
    const page = {
      name: 'lesson',
      path: '/lessons/:slug',
      meta: { lang: 'en-US', title: 'Lesson', description: 'A lesson' },
      components: [],
      collection: {
        table: 'lessons',
        slugField: 'slug',
        resume: { table: 'completions', link: 'lesson' },
      },
    }
    expect(() => Schema.decodeUnknownSync(PageSchema)(page)).toThrow()
  })

  test('should accept collection page with filter', () => {
    // GIVEN: Collection page with published-only filter
    const page = {
      name: 'blog-post',
      path: '/blog/:slug',
      meta: { lang: 'en-US', title: 'Post', description: 'Post' },
      components: [],
      collection: {
        table: 'posts',
        slugField: 'slug',
        filter: [{ field: 'status', operator: 'eq', value: 'published' }],
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Collection filter should be accepted
    expect(result.collection?.filter).toHaveLength(1)
    expect(result.collection?.filter?.[0].field).toBe('status')
    expect(result.collection?.filter?.[0].operator).toBe('eq')
    expect(result.collection?.filter?.[0].value).toBe('published')
  })

  test('should accept page with rss: true', () => {
    // GIVEN: Collection page with simple RSS enabled
    const page = {
      name: 'blog-post',
      path: '/blog/:slug',
      meta: { lang: 'en-US', title: 'Post', description: 'Post' },
      components: [],
      collection: {
        table: 'posts',
        slugField: 'slug',
      },
      rss: true,
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: RSS boolean should be accepted
    expect(result.rss).toBe(true)
  })

  test('should accept page with rss object configuration', () => {
    // GIVEN: Collection page with RSS limit
    const page = {
      name: 'blog-post',
      path: '/blog/:slug',
      meta: { lang: 'en-US', title: 'Post', description: 'Post' },
      components: [],
      collection: {
        table: 'posts',
        slugField: 'slug',
      },
      rss: { limit: 25 },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: RSS config with limit should be accepted
    expect(result.rss).toEqual({ limit: 25 })
  })

  test('should accept an rss feed named apart from a per-record page title', () => {
    // GIVEN: a collection page whose title names one record, and a feed named on its own
    const page = {
      name: 'essay',
      path: '/blog/:slug',
      meta: { lang: 'en-US', title: '$record.title · Field Notes', description: 'One essay' },
      components: [],
      collection: { table: 'posts', slugField: 'slug' },
      rss: {
        limit: 20,
        title: 'Field Notes',
        description: 'Essays on building and running software a small team owns.',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: the feed keeps its own name and description
    expect(result.rss).toEqual({
      limit: 20,
      title: 'Field Notes',
      description: 'Essays on building and running software a small team owns.',
    })
  })

  test('should reject rss with invalid limit', () => {
    // GIVEN: RSS with zero limit
    const page = {
      name: 'blog-post',
      path: '/blog/:slug',
      meta: { lang: 'en-US', title: 'Post', description: 'Post' },
      components: [],
      rss: { limit: 0 },
    }

    // WHEN/THEN: Validation should reject zero limit
    expect(() => Schema.decodeUnknownSync(PageSchema)(page)).toThrow()
  })

  test('should accept page without collection (non-collection page)', () => {
    // GIVEN: Regular page without collection
    const page = {
      name: 'about',
      path: '/about',
      meta: { lang: 'en-US', title: 'About', description: 'About us' },
      components: [],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: Collection should be undefined
    expect(result.collection).toBeUndefined()
    expect(result.rss).toBeUndefined()
  })

  test('should accept a page-level DB-table single-record dataSource (unchanged binding)', () => {
    // GIVEN: a detail page bound to a single DB record via { table, mode, param }
    const page = {
      name: 'project-detail',
      path: '/projects/:id',
      meta: { lang: 'en-US', title: 'Project', description: 'Project detail' },
      components: [],
      dataSource: { table: 'projects', mode: 'single', param: 'id' },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: the DB-table single binding still decodes intact
    expect(result.dataSource).toMatchObject({ table: 'projects', mode: 'single', param: 'id' })
  })

  test('should accept a page-level { system } detail-endpoint dataSource (list → detail drill-down)', () => {
    // GIVEN: a detail page bound to a single record from a system detail endpoint
    const page = {
      name: 'run-detail',
      path: '/_admin/data/automations/runs/:id',
      meta: { lang: 'en-US', title: 'Run', description: 'Automation run detail' },
      components: [],
      dataSource: {
        system: { endpoint: '/api/admin/automations/runs/:id', param: 'id' },
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PageSchema)(page)

    // THEN: the system detail binding decodes to the { system } variant
    expect(result.dataSource).toEqual({
      system: { endpoint: '/api/admin/automations/runs/:id', param: 'id' },
    })
  })

  test('should reject a page-level dataSource that is neither a table nor a system binding', () => {
    // GIVEN: a dataSource that carries an endpoint at the top level (no table, no system)
    const page = {
      name: 'bad-detail',
      path: '/bad/:id',
      meta: { lang: 'en-US', title: 'Bad', description: 'Bad detail' },
      components: [],
      dataSource: { endpoint: '/api/admin/automations/runs/:runId' },
    }

    // WHEN/THEN: validation rejects the malformed binding
    expect(() => Schema.decodeUnknownSync(PageSchema)(page)).toThrow()
  })
})

const meta = (title) => ({
  lang: 'en-US',
  title,
  description: `${title} page`,
})

describe('PagesSchema', () => {
  test('should accept pages array with single page', () => {
    // GIVEN: Array with one page
    const pages = [
      {
        name: 'home',
        path: '/',
        meta: {
          lang: 'en-US',
          title: 'Home',
          description: 'Homepage',
        },
        components: [],
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PagesSchema)(pages)

    // THEN: Single-page array should be accepted
    expect(result).toHaveLength(1)
    expect(result[0].name).toBe('home')
  })

  test('should accept multiple pages in array', () => {
    // GIVEN: Array with multiple pages
    const pages = [
      {
        name: 'home',
        path: '/',
        meta: {
          lang: 'en-US',
          title: 'Home',
          description: 'Homepage',
        },
        components: [],
      },
      {
        name: 'about',
        path: '/about',
        meta: {
          lang: 'en-US',
          title: 'About',
          description: 'About us',
        },
        components: [],
      },
      {
        name: 'pricing',
        path: '/pricing',
        meta: {
          lang: 'en-US',
          title: 'Pricing',
          description: 'Our pricing',
        },
        components: [],
      },
      {
        name: 'contact',
        path: '/contact',
        meta: {
          lang: 'en-US',
          title: 'Contact',
          description: 'Contact us',
        },
        components: [],
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PagesSchema)(pages)

    // THEN: Multi-page array should be accepted
    expect(result).toHaveLength(4)
    expect(result[0].name).toBe('home')
    expect(result[1].name).toBe('about')
    expect(result[2].name).toBe('pricing')
    expect(result[3].name).toBe('contact')
  })

  test('should reject empty pages array', () => {
    // GIVEN: Empty pages array
    const pages = []

    // WHEN: Schema validation is performed
    // THEN: Should reject (minItems: 1)
    expect(() => Schema.decodeUnknownSync(PagesSchema)(pages)).toThrow()
  })

  test('should accept pages with different locales', () => {
    // GIVEN: Pages for different languages
    const pages = [
      {
        name: 'home_english',
        path: '/',
        meta: {
          lang: 'en',
          title: 'Welcome',
          description: 'Welcome to our platform',
        },
        components: [],
      },
      {
        name: 'home_french',
        path: '/fr',
        meta: {
          lang: 'fr',
          title: 'Bienvenue',
          description: 'Bienvenue sur notre plateforme',
        },
        components: [],
      },
      {
        name: 'home_spanish',
        path: '/es',
        meta: {
          lang: 'es',
          title: 'Bienvenido',
          description: 'Bienvenido a nuestra plataforma',
        },
        components: [],
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PagesSchema)(pages)

    // THEN: Multi-locale pages should be accepted
    expect(result).toHaveLength(3)
    expect(result[0].meta.lang).toBe('en')
    expect(result[1].meta.lang).toBe('fr')
    expect(result[2].meta.lang).toBe('es')
  })

  test('should accept pages with mixed configurations', () => {
    // GIVEN: Pages with different configurations
    const pages = [
      {
        name: 'home',
        path: '/',
        meta: {
          lang: 'en-US',
          title: 'Home',
          description: 'Homepage',
        },
        components: [],
      },
      {
        id: 'about-page',
        name: 'about',
        path: '/about',
        meta: {
          lang: 'en-US',
          title: 'About',
          description: 'About us',
        },
        components: [
          {
            type: 'container',
            element: 'section',
            props: { id: 'about-content' },
          },
        ],
      },
      {
        name: 'contact',
        path: '/contact',
        meta: {
          lang: 'en-US',
          title: 'Contact',
          description: 'Contact us',
        },
        components: [],
        scripts: {
          features: {
            analytics: true,
          },
        },
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PagesSchema)(pages)

    // THEN: Mixed configurations should be accepted
    expect(result).toHaveLength(3)
    expect(result[0].id).toBeUndefined()
    expect(result[1].id).toBe('about-page')
    expect(result[1].components).toHaveLength(1)
    expect(result[2].scripts).toBeDefined()
  })

  describe('contentDir.index base-path conflict validation', () => {
    test('should reject when another page claims the contentDir index base path', () => {
      // GIVEN: A collection page with contentDir.index at /en/docs/:slug
      //        AND a sibling page declared at exactly /en/docs (its base path)
      const pages = [
        {
          name: 'docs-landing-en',
          path: '/en/docs',
          meta: meta('Docs Landing'),
          components: [],
        },
        {
          name: 'docs-en',
          path: '/en/docs/:slug',
          meta: meta('Docs'),
          components: [],
          contentDir: {
            directory: 'content/docs',
            slugFrom: 'filepath',
            index: 'introduction',
          },
        },
      ]

      // WHEN: Schema validation is performed
      // THEN: The conflict is rejected with a message naming BOTH pages
      expect(() => Schema.decodeUnknownSync(PagesSchema)(pages)).toThrow(
        /page "docs-landing-en" \(\/en\/docs\) conflicts with the contentDir index base path of page "docs-en" \(\/en\/docs\/:slug\)/
      )
    })

    test('should accept an index-bearing collection page without a conflicting sibling', () => {
      // GIVEN: A collection page with contentDir.index and no sibling at its base path
      const pages = [
        {
          name: 'home',
          path: '/',
          meta: meta('Home'),
          components: [],
        },
        {
          name: 'docs-en',
          path: '/en/docs/:slug',
          meta: meta('Docs'),
          components: [],
          contentDir: {
            directory: 'content/docs',
            slugFrom: 'filepath',
            index: 'introduction',
          },
        },
      ]

      // WHEN: Schema validation is performed
      const result = Schema.decodeUnknownSync(PagesSchema)(pages)

      // THEN: The pages are accepted
      expect(result).toHaveLength(2)
      expect(result[1].contentDir?.index).toBe('introduction')
    })

    test('should normalize a root-level collection base path to "/" and detect the conflict', () => {
      // GIVEN: A collection at /:slug with contentDir.index (base path '' → '/')
      //        AND a page at exactly /
      const pages = [
        {
          name: 'home',
          path: '/',
          meta: meta('Home'),
          components: [],
        },
        {
          name: 'articles',
          path: '/:slug',
          meta: meta('Articles'),
          components: [],
          contentDir: {
            directory: 'content/articles',
            slugFrom: 'filename',
            index: 'introduction',
          },
        },
      ]

      // WHEN: Schema validation is performed
      // THEN: The '' base path normalizes to '/' and conflicts with the home page
      expect(() => Schema.decodeUnknownSync(PagesSchema)(pages)).toThrow(
        /page "home" \(\/\) conflicts with the contentDir index base path of page "articles" \(\/:slug\)/
      )
    })

    test('should leave pages without contentDir.index unaffected (existing configs stay valid)', () => {
      // GIVEN: A collection page WITHOUT index and a sibling at its would-be base path
      const pages = [
        {
          name: 'docs-landing-en',
          path: '/en/docs',
          meta: meta('Docs Landing'),
          components: [],
        },
        {
          name: 'docs-en',
          path: '/en/docs/:slug',
          meta: meta('Docs'),
          components: [],
          contentDir: {
            directory: 'content/docs',
            slugFrom: 'filepath',
          },
        },
      ]

      // WHEN: Schema validation is performed
      const result = Schema.decodeUnknownSync(PagesSchema)(pages)

      // THEN: No index means no base-path claim — both pages stay valid
      expect(result).toHaveLength(2)
      expect(result[1].contentDir?.index).toBeUndefined()
    })
  })
})

// The client-primitive rules live on the ARRAY, not on PageSchema — see the
// comment on the filter in `./index.ts`. Each case decodes a one-page array.
const decodeOnePage = (page) => Schema.decodeUnknownSync(PagesSchema)([page])[0]

describe('PagesSchema — client primitives (route params, redirectToFirst, query, breadcrumb)', () => {
  const decode = decodeOnePage
  const meta = { lang: 'en-US', title: 'T', description: 'D' }

  test('decodes a page whose system source binds to a declared route param', () => {
    const result = decode({
      name: 'browse',
      path: '/items/:group',
      meta,
      components: [
        {
          type: 'table',
          dataSource: {
            system: { endpoint: '/api/tables/:group/records', param: 'group', rowsKey: 'records' },
          },
        },
      ],
    })

    expect(result.path).toBe('/items/:group')
  })

  test('rejects a system-source param the page path does not declare, naming both', () => {
    expect(() =>
      decode({
        name: 'browse',
        path: '/items/:group',
        meta,
        components: [
          {
            type: 'table',
            dataSource: { system: { endpoint: '/api/tables/:g/records', param: 'g' } },
          },
        ],
      })
    ).toThrow(/"g".*\/items\/:group|\/items\/:group.*"g"/s)
  })

  test('rejects a $param filter reference the page path does not declare', () => {
    expect(() =>
      decode({
        name: 'browse',
        path: '/team/:owner',
        meta,
        components: [
          {
            type: 'table',
            dataSource: {
              table: 'tasks',
              filter: [{ field: 'owner', operator: 'eq', value: '$param.assignee' }],
            },
          },
        ],
      })
    ).toThrow(/\$param\.assignee/)
  })

  test('decodes redirectToFirst beside a system rows source', () => {
    const result = decode({
      name: 'tables',
      path: '/tables',
      meta,
      redirectToFirst: { hrefTemplate: '/tables/{name}' },
      components: [{ type: 'list', dataSource: { system: { endpoint: '/api/admin/tables' } } }],
    })

    expect(result.redirectToFirst?.hrefTemplate).toBe('/tables/{name}')
  })

  test('rejects redirectToFirst on a page that resolves no list', () => {
    expect(() =>
      decode({
        name: 'tables',
        path: '/tables',
        meta,
        redirectToFirst: { hrefTemplate: '/tables/{name}' },
        components: [{ type: 'text', content: 'nothing' }],
      })
    ).toThrow(/redirectToFirst/)
  })

  test('rejects an hrefTemplate with no {field} placeholder', () => {
    expect(() =>
      decode({
        name: 'tables',
        path: '/tables',
        meta,
        redirectToFirst: { hrefTemplate: '/tables' },
        components: [{ type: 'list', dataSource: { system: { endpoint: '/api/admin/tables' } } }],
      })
    ).toThrow()
  })

  test('rejects an hrefTemplate that is not a path', () => {
    expect(() =>
      decode({
        name: 'tables',
        path: '/tables',
        meta,
        redirectToFirst: { hrefTemplate: 'tables/{name}' },
        components: [{ type: 'list', dataSource: { system: { endpoint: '/api/admin/tables' } } }],
      })
    ).toThrow()
  })

  test('decodes declared query properties', () => {
    const result = decode({
      name: 'dash',
      path: '/dash',
      meta,
      query: { period: { default: '7d', enum: ['24h', '7d', '30d'] } },
      components: [],
    })

    expect(result.query?.['period']?.default).toBe('7d')
  })

  test('rejects a query property whose default is outside its enum', () => {
    expect(() =>
      decode({
        name: 'dash',
        path: '/dash',
        meta,
        query: { period: { default: '90d', enum: ['24h', '7d'] } },
        components: [],
      })
    ).toThrow(/90d/)
  })

  test('decodes a path-derived breadcrumb with a label map', () => {
    const result = decode({
      name: 'records',
      path: '/data/tables/:table',
      meta,
      components: [
        { type: 'breadcrumb', derive: 'path', labels: { data: 'Data', tables: 'Tables' } },
      ],
    })

    expect(result.components).toHaveLength(1)
  })

  test('rejects a breadcrumb declaring both an enumerated and a derived trail', () => {
    expect(() =>
      decode({
        name: 'records',
        path: '/data/tables',
        meta,
        components: [
          {
            type: 'breadcrumb',
            derive: 'path',
            breadcrumbItems: [{ label: 'Home', href: '/' }],
          },
        ],
      })
    ).toThrow(/breadcrumbItems/)
  })

  test('rejects breadcrumb labels without derive', () => {
    expect(() =>
      decode({
        name: 'records',
        path: '/data/tables',
        meta,
        components: [
          {
            type: 'breadcrumb',
            breadcrumbItems: [{ label: 'Home', href: '/' }],
            labels: { data: 'Data' },
          },
        ],
      })
    ).toThrow(/labels/)
  })

  test('leaves a page using none of the primitives completely unchanged', () => {
    const page = {
      name: 'about',
      path: '/about',
      meta,
      components: [{ type: 'text', content: 'Hello' }],
    }

    expect(decode(page).name).toBe('about')
  })
})
