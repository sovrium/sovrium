/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for `GET /api/admin/glossary`: the operator's read of an app's glossary
 *
 * Source: docs/user-stories/as-business-admin/admin/glossary/catalog.md
 * US: US-ADMIN-GLOSSARY-CATALOG
 * Wire contract: src/domain/models/api/admin/glossary/catalog.ts
 *
 * The glossary's own specs (`specs/ai/glossary.spec.ts`) drive the CLI, never an HTTP
 * route.
 */

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Glossary Admin' }

interface GlossaryEntry {
  readonly kind: 'term' | 'rule'
  readonly text: string
  readonly meaning?: string
  readonly standsFor?: string
  readonly avoid: readonly string[]
}

interface CatalogResponse {
  readonly entries: readonly GlossaryEntry[]
  readonly total: number
  readonly terms: number
  readonly rules: number
}

/** Atelier Lune's clients, invoices and bookings, signed in to, with a manager role. */
const STUDIO = {
  name: 'atelier-lune',
  auth: { strategies: [{ type: 'emailAndPassword' }], roles: [{ name: 'manager', level: 60 }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      label: 'Client',
      labelPlural: 'Clients',
      fields: [{ id: 1, name: 'company', label: 'Company', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'invoices',
      label: 'Invoice',
      labelPlural: 'Invoices',
      fields: [
        { id: 1, name: 'reference', label: 'Reference', type: 'single-line-text' },
        { id: 2, name: 'due_date', label: 'Due date', type: 'date' },
      ],
    },
    {
      id: 3,
      name: 'bookings',
      label: 'Booking',
      labelPlural: 'Bookings',
      fields: [{ id: 1, name: 'title', label: 'Title', type: 'single-line-text' }],
    },
  ],
} as const

/** The studio's own words, in the order the owner taught them. */
const GLOSSARY = [
  {
    term: 'Customer',
    meaning: 'Someone who has bought from us at least once',
    table: 'clients',
    avoid: ['client'],
  },
  { term: 'Job', meaning: 'A booking of three hours or more', table: 'bookings', avoid: ['gig'] },
  { term: 'Deadline', table: 'invoices', field: 'due_date' },
  { term: 'Head of team', role: 'manager' },
  { term: 'Quiet week', meaning: 'A week with fewer than five jobs' },
] as const

const studioWithGlossary = { ...STUDIO, glossary: GLOSSARY } as const

test.describe('US-ADMIN-GLOSSARY-CATALOG: the words of the business, read by the operator', () => {
  test(
    'ADMIN-GLOSSARY-CATALOG-001: an admin reads every declared word in declared order, each said in the app labels it stands for',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an admin on the studio's app, whose glossary holds five words
      await startServerWithSchema(studioWithGlossary, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the glossary is read
      const response = await request.get('/api/admin/glossary')

      // THEN: every word comes back, in the order the owner taught them
      expect(response.status()).toBe(200)
      const body = (await response.json()) as CatalogResponse
      expect(body.entries.map((entry) => entry.text)).toEqual([
        'Customer',
        'Job',
        'Deadline',
        'Head of team',
        'Quiet week',
      ])
      // AND: each says what it stands for in the app's labels, never its stored name
      expect(body.entries[0]).toEqual({
        kind: 'term',
        text: 'Customer',
        meaning: 'Someone who has bought from us at least once',
        standsFor: 'Clients',
        avoid: ['client'],
      })
      expect(body.entries[2]?.standsFor).toBe('Invoices › Due date')
      expect(body.entries[3]?.standsFor).toContain('manager')
      // AND: a word that stands for nothing carries no pointer, and an empty avoid list
      expect(body.entries[4]).toEqual({
        kind: 'term',
        text: 'Quiet week',
        meaning: 'A week with fewer than five jobs',
        avoid: [],
      })
    }
  )

  test(
    'ADMIN-GLOSSARY-CATALOG-002: the response carries flat total, terms and rules counts',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an admin on the studio's app with five words and no rule
      await startServerWithSchema(studioWithGlossary, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the glossary is read
      const body = (await (await request.get('/api/admin/glossary')).json()) as CatalogResponse

      // THEN: three flat counts that describe this glossary
      expect(body.total).toBe(5)
      expect(body.terms).toBe(5)
      expect(body.rules).toBe(0)
      expect(body.entries).toHaveLength(body.total)
      expect(body).not.toHaveProperty('totals')
    }
  )

  test(
    'ADMIN-GLOSSARY-CATALOG-003: an app declaring no glossary answers 200 with an empty list and zero counts',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: the studio's app with no glossary at all
      await startServerWithSchema(STUDIO, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the glossary is read
      const response = await request.get('/api/admin/glossary')

      // THEN: 200, never 404, and nothing in it
      expect(response.status()).toBe(200)
      expect(await response.json()).toEqual({ entries: [], total: 0, terms: 0, rules: 0 })
    }
  )

  test(
    'ADMIN-GLOSSARY-CATALOG-004: a member and an anonymous caller both get 404 from the segment-less path, never 401 or 403',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, createAuthenticatedUser, request }) => {
      // GIVEN: the studio's app, read once by the admin (the positive control: a
      //        404 from a guard and from an unmounted route look the same)
      await startServerWithSchema(studioWithGlossary, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await request.get('/api/admin/glossary')).status()).toBe(200)

      // WHEN: a member asks for the same path
      await createAuthenticatedUser({
        email: 'camille@atelier-lune.example',
        password: 'MemberPass123!',
        name: 'Camille Roux',
      })

      // THEN: 404
      expect((await request.get('/api/admin/glossary')).status()).toBe(404)

      // WHEN: nobody is signed in
      await request.post('/api/auth/sign-out')

      // THEN: 404 again
      expect((await request.get('/api/admin/glossary')).status()).toBe(404)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE test walking the @spec criteria as steps.
  // ============================================================================

  test(
    'ADMIN-GLOSSARY-CATALOG-REGRESSION: read the glossary with its counts, an empty one, and refuse a non-admin with 404',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, createAuthenticatedUser, request }) => {
      await startServerWithSchema(studioWithGlossary, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('ADMIN-GLOSSARY-CATALOG-001: every word in declared order, in app labels', async () => {
        const response = await request.get('/api/admin/glossary')
        expect(response.status()).toBe(200)
        const body = (await response.json()) as CatalogResponse
        expect(body.entries.map((entry) => entry.text)).toEqual([
          'Customer',
          'Job',
          'Deadline',
          'Head of team',
          'Quiet week',
        ])
        expect(body.entries[0]?.standsFor).toBe('Clients')
        expect(body.entries[2]?.standsFor).toBe('Invoices › Due date')
      })

      await test.step('ADMIN-GLOSSARY-CATALOG-002: flat total, terms and rules', async () => {
        const body = (await (await request.get('/api/admin/glossary')).json()) as CatalogResponse
        expect([body.total, body.terms, body.rules]).toEqual([5, 5, 0])
        expect(body).not.toHaveProperty('totals')
      })

      await test.step('ADMIN-GLOSSARY-CATALOG-004: a member, then an anonymous caller, gets 404', async () => {
        await createAuthenticatedUser({
          email: 'camille@atelier-lune.example',
          password: 'MemberPass123!',
          name: 'Camille Roux',
        })
        expect((await request.get('/api/admin/glossary')).status()).toBe(404)
        await request.post('/api/auth/sign-out')
        expect((await request.get('/api/admin/glossary')).status()).toBe(404)
      })

      await test.step('ADMIN-GLOSSARY-CATALOG-003: no glossary answers 200 and zero counts', async () => {
        await startServerWithSchema(STUDIO, { adminBootstrap: ADMIN, freshDatabase: true })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const response = await request.get('/api/admin/glossary')
        expect(response.status()).toBe(200)
        expect(await response.json()).toEqual({ entries: [], total: 0, terms: 0, rules: 0 })
      })
    }
  )
})
