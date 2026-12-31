/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `page.params` — a route segment constrained to a declared set.
 *
 * Source: src/domain/models/app/pages/params.ts
 * Source: src/domain/models/app/pages/route-param-allow-list-validation.ts
 * Source: src/presentation/render/resolve/route-bound-table-resolver.ts (the shipped
 *         precedent this generalises)
 *
 * ─── WHAT THE DECLARED SET IS FOR ──────────────────────────────────────────
 *
 * An unconstrained `:segment` matches anything: `/kit/buton` would render `/kit/:type` and give the
 * reader a page-shaped emptiness, so a mistyped or dead link would look live. One route family
 * answers on its own — a `$param`-bound `table` naming no declared table 404s, because "this table
 * does not exist" and "this table is empty" must not look the same — but its set is hardcoded to
 * `app.tables`.
 *
 * ─── WHY THE SET IS FETCHED AND NOT WRITTEN OUT ────────────────────────────
 *
 * Every criterion below turns on the set being SUPPLIED rather than authored.
 * A spec that only asserted "`/kit/badge` is 200 and `/kit/buton` is 404" would
 * pass identically against a page that listed its eleven segments by hand — and
 * a hand-written list is the thing that cannot exist here, because the values
 * are an operator's own rows. `-002` is that assertion in its sharpest form: the
 * SAME running app answers 404 for a segment, gains a row, and answers 200.
 */

/** The rows that ARE the allow-list, and the one nobody seeded. */
const SEEDED_KIND = 'sofa'
const ADDED_KIND = 'lamp'
const UNKNOWN_KIND = 'settee'

/** The read the constraint is declared against — the operator's own rows. */
const KINDS_SOURCE = { endpoint: '/api/tables/kinds/records', rowsKey: 'records' }

/**
 * One page whose `:kind` segment may only be a row of `kinds`.
 *
 * The endpoint is a plain records read on an anonymously-readable table, so the
 * set is genuinely the operator's data rather than a build constant — which is
 * what makes `-002` possible at all.
 */
type ParamConstraints = Readonly<
  Record<
    string,
    {
      readonly system: { readonly endpoint: string; readonly rowsKey?: string }
      readonly valueKey?: string
    }
  >
>

const catalogueApp = (
  params: ParamConstraints = { kind: { system: KINDS_SOURCE, valueKey: 'name' } }
) =>
  ({
    name: 'route-param-allow-list-app',
    tables: [
      {
        id: 1,
        name: 'kinds',
        permissions: { read: 'all' },
        fields: [{ name: 'name', type: 'single-line-text' }],
      },
    ],
    pages: [
      {
        name: 'kind',
        path: '/kinds/:kind',
        meta: { lang: 'en-US', title: 'Kind', description: 'One page per declared kind' },
        params,
        components: [{ type: 'text', props: { id: 'kind-name' }, content: 'Kind $param.kind' }],
      },
    ],
  }) as const

test.describe('US-PAGES-CREATING-PAGES-ROUTE-PARAM-ALLOW-LIST: Route Param Allow List', () => {
  test(
    'APP-PAGES-ROUTE-PARAMS-001: should serve a segment the source supplies and 404 one it does not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A page whose `:kind` segment is constrained to the rows of `kinds`
      await startServerWithSchema(catalogueApp())
      await executeQuery(`INSERT INTO kinds (name) VALUES ('${SEEDED_KIND}')`)

      // THE POSITIVE CONTROL FIRST. A 404 for an unknown segment is
      // byte-identical to a 404 for "this page was never served", so a permitted
      // segment must answer 200 in this same session before any refusal below
      // says anything at all.
      const permitted = await page.request.get(`/kinds/${SEEDED_KIND}`)
      expect(permitted.status()).toBe(200)

      // AND: it is really THIS page that answered, rather than some fallback
      await page.goto(`/kinds/${SEEDED_KIND}`)
      await expect(page.locator('#kind-name')).toHaveText(`Kind ${SEEDED_KIND}`)

      // WHEN: A segment the source does not supply is requested
      // THEN: The page 404s rather than rendering an empty frame. Both halves
      // matter: a mistyped URL that silently rendered SOME page makes a broken
      // link look live, and a page rendered around a value nothing supplied
      // leaves the reader believing the record exists and is empty.
      expect((await page.request.get(`/kinds/${UNKNOWN_KIND}`)).status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-ROUTE-PARAMS-002: should follow the source, so a segment that 404s starts answering when its row appears',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The same page, with one kind seeded and a second one absent
      await startServerWithSchema(catalogueApp())
      await executeQuery(`INSERT INTO kinds (name) VALUES ('${SEEDED_KIND}')`)

      // THE CONTROL: the seeded kind answers, so the route itself is live
      expect((await page.request.get(`/kinds/${SEEDED_KIND}`)).status()).toBe(200)

      // WHEN: The absent kind is requested
      // THEN: 404 — it is not in the set
      expect((await page.request.get(`/kinds/${ADDED_KIND}`)).status()).toBe(404)

      // WHEN: A row for it is created, and nothing else changes
      await executeQuery(`INSERT INTO kinds (name) VALUES ('${ADDED_KIND}')`)

      // THEN — THE CRITERION. The same URL, in the same session, against the
      // same config, now answers 200.
      //
      // This is the assertion no hand-written allow-list can pass, and it is why
      // the set is declared as a SOURCE rather than as a list of values: an
      // operator's segments are their own rows, and a config that enumerated
      // them would be a config that goes stale the first time they add one.
      expect((await page.request.get(`/kinds/${ADDED_KIND}`)).status()).toBe(200)

      // AND: the first kind still answers, so the set GREW rather than moved
      expect((await page.request.get(`/kinds/${SEEDED_KIND}`)).status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-ROUTE-PARAMS-003: should read the segment values from `valueKey`, not from the row identity',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The same page — its `valueKey` is `name`, and a record's identity
      // is its numeric `id`
      await startServerWithSchema(catalogueApp())
      await executeQuery(`INSERT INTO kinds (name) VALUES ('${SEEDED_KIND}')`)

      // WHEN: The segment names the row's `name`
      // THEN: It is served
      expect((await page.request.get(`/kinds/${SEEDED_KIND}`)).status()).toBe(200)

      // AND — THE OTHER HALF. The row's own id is NOT a permitted segment, so a
      // resolver that ignored `valueKey` and fell through to the envelope's
      // `idKey` would answer 200 here and pass the assertion above unchanged.
      // Without this, `valueKey` could be dead and every criterion still green.
      expect((await page.request.get('/kinds/1')).status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-ROUTE-PARAMS-004: should constrain only the parameters it names, leaving the others open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A two-segment path constraining the FIRST segment only
      await startServerWithSchema({
        ...catalogueApp(),
        pages: [
          {
            name: 'kind-item',
            path: '/kinds/:kind/:item',
            meta: { lang: 'en-US', title: 'Item', description: 'One item of one kind' },
            params: { kind: { system: KINDS_SOURCE, valueKey: 'name' } },
            components: [{ type: 'text', props: { id: 'item' }, content: 'Item $param.item' }],
          },
        ],
      })
      await executeQuery(`INSERT INTO kinds (name) VALUES ('${SEEDED_KIND}')`)

      // WHEN: An arbitrary value is supplied for the UNCONSTRAINED segment
      // THEN: It is served, and renders that value — declaring the map narrows
      // the parameters it names and no others. Without this, adding one
      // constraint would silently close every other segment of the same path,
      // which is the opposite of an opt-in key.
      await page.goto(`/kinds/${SEEDED_KIND}/anything-at-all`)
      await expect(page.locator('#item')).toHaveText('Item anything-at-all')

      // AND: the constrained segment is still constrained on the same path
      expect((await page.request.get(`/kinds/${UNKNOWN_KIND}/anything-at-all`)).status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-ROUTE-PARAMS-005: should 404 when the set cannot be read at all, rather than serving every segment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A page constrained against an endpoint that answers no rows —
      // here a table the app does not declare, which is what a renamed table or
      // a withdrawn endpoint looks like from the page's side
      await startServerWithSchema(
        catalogueApp({
          kind: {
            system: { endpoint: '/api/tables/gone/records', rowsKey: 'records' },
            valueKey: 'name',
          },
        })
      )
      await executeQuery(`INSERT INTO kinds (name) VALUES ('${SEEDED_KIND}')`)

      // WHEN: A segment that WOULD be permitted by the intended source is
      // requested
      // THEN: 404, not 200.
      //
      // The direction is the criterion. An allow-list is the page's statement of
      // which URLs exist, so a page that cannot evaluate it does not know that
      // this URL exists — and answering 200 would mean an unreachable endpoint
      // silently unlocks every segment, which is the failure mode a constraint
      // is written to prevent. The cost is that a broken source takes the whole
      // route down; that is the same direction `route-bound-table-resolver`
      // already chose, and it is loud rather than silent.
      expect((await page.request.get(`/kinds/${SEEDED_KIND}`)).status()).toBe(404)

      // AND — THE CONTROL that keeps this from passing vacuously: the very same
      // page, pointed at the real endpoint, serves that very same segment.
      await startServerWithSchema(catalogueApp())
      await executeQuery(`INSERT INTO kinds (name) VALUES ('${SEEDED_KIND}')`)
      expect((await page.request.get(`/kinds/${SEEDED_KIND}`)).status()).toBe(200)
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
// ONE optimized test verifying the constrained route works end to end.
// Generated from 5 @spec tests — covers: the set is served and enforced, it
// follows its source, `valueKey` selects the segment, unnamed parameters stay
// open, and an unreadable source fails closed.
// ============================================================================

test(
  'APP-PAGES-ROUTE-PARAMS-REGRESSION: an operator’s own rows decide which URLs a page serves',
  { tag: ['@regression', '@domain:pages'] },
  async ({ page, startServerWithSchema, executeQuery }) => {
    await test.step('Setup: one constrained route over an anonymously-readable table', async () => {
      await startServerWithSchema(catalogueApp())
      await executeQuery(`INSERT INTO kinds (name) VALUES ('${SEEDED_KIND}')`)
    })

    await test.step('APP-PAGES-ROUTE-PARAMS-001: a supplied segment serves, an unsupplied one 404s', async () => {
      expect((await page.request.get(`/kinds/${SEEDED_KIND}`)).status()).toBe(200)
      await page.goto(`/kinds/${SEEDED_KIND}`)
      await expect(page.locator('#kind-name')).toHaveText(`Kind ${SEEDED_KIND}`)
      expect((await page.request.get(`/kinds/${UNKNOWN_KIND}`)).status()).toBe(404)
    })

    await test.step('APP-PAGES-ROUTE-PARAMS-003: the segment is `valueKey`, not the row identity', async () => {
      expect((await page.request.get('/kinds/1')).status()).toBe(404)
    })

    await test.step('APP-PAGES-ROUTE-PARAMS-002: a new row opens the URL it names', async () => {
      expect((await page.request.get(`/kinds/${ADDED_KIND}`)).status()).toBe(404)
      await executeQuery(`INSERT INTO kinds (name) VALUES ('${ADDED_KIND}')`)
      expect((await page.request.get(`/kinds/${ADDED_KIND}`)).status()).toBe(200)
      expect((await page.request.get(`/kinds/${SEEDED_KIND}`)).status()).toBe(200)
    })

    await test.step('APP-PAGES-ROUTE-PARAMS-004: an unnamed parameter stays open', async () => {
      // A second config: the same table, a two-segment path constraining only
      // the first. Restarting is what the criterion needs — the claim is about a
      // path this page does not have.
      await startServerWithSchema({
        ...catalogueApp(),
        pages: [
          {
            name: 'kind-item',
            path: '/kinds/:kind/:item',
            meta: { lang: 'en-US', title: 'Item', description: 'One item of one kind' },
            params: { kind: { system: KINDS_SOURCE, valueKey: 'name' } },
            components: [{ type: 'text', props: { id: 'item' }, content: 'Item $param.item' }],
          },
        ],
      })
      await executeQuery(`INSERT INTO kinds (name) VALUES ('${SEEDED_KIND}')`)
      await page.goto(`/kinds/${SEEDED_KIND}/anything-at-all`)
      await expect(page.locator('#item')).toHaveText('Item anything-at-all')
      expect((await page.request.get(`/kinds/${UNKNOWN_KIND}/anything-at-all`)).status()).toBe(404)
    })

    await test.step('APP-PAGES-ROUTE-PARAMS-005: an unreadable source fails closed', async () => {
      await startServerWithSchema(
        catalogueApp({
          kind: {
            system: { endpoint: '/api/tables/gone/records', rowsKey: 'records' },
            valueKey: 'name',
          },
        })
      )
      await executeQuery(`INSERT INTO kinds (name) VALUES ('${SEEDED_KIND}')`)
      expect((await page.request.get(`/kinds/${SEEDED_KIND}`)).status()).toBe(404)
    })
  }
)
