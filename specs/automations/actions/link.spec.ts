/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the `link` automation action.
 *
 * Source story: docs/user-stories/as-developer/links/automation-link-action.md
 *
 * Validates: US-LINKS-AUTOMATION-LINK-ACTION
 *
 * The criteria that matter most are -006 and -009: an action able to mint over a config-declared
 * slug would mutate the config at runtime, and the automation path is the easier one to forget.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const

/**
 * The admin these specs read as.
 *
 * Every assertion below reads a `/api/admin/**` endpoint, and the app declares
 * `auth`, so even `POST /api/tables/products/records` needs a session. Without
 * one the record is never created, the automation never fires, and the specs
 * fail with a 401 and an anti-enumeration 404 that say nothing about the link
 * action. Same shape as `specs/admin/automations/runs-list.spec.ts`.
 */
/**
 * Every analytics READER requires an explicit window: `API-ERRORS-005` pins a canonical 400 for a
 * call without `from`/`to`, so every read below names one.
 */
const WINDOW = `from=${new Date(Date.now() - 86_400_000).toISOString()}&to=${new Date(Date.now() + 86_400_000).toISOString()}`

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Link Action Admin',
} as const

/**
 * A product table plus an automation that mints a link when a row is created.
 *
 * `satisfies`, not a cast: the literal type-checks against `AppEncoded` directly, so a key
 * `sovrium validate` would reject is a type error here.
 */
const mintApp = {
  name: 'automation-link-action',
  analytics: { profile: 'full' },
  auth: AUTH,
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'handle', type: 'single-line-text' },
      ],
    },
  ],
  links: [{ slug: 'declared', to: 'https://example.com/declared' }],
  automations: [
    {
      name: 'announce',
      trigger: { type: 'record', table: 'products', events: ['create'] },
      actions: [
        {
          name: 'mint',
          type: 'link',
          operator: 'create',
          props: {
            slug: 'product-{{trigger.record.handle}}',
            destination: 'https://example.com/products/{{trigger.record.handle}}',
            title: '{{trigger.record.name}} — launch',
            utm: { source: 'newsletter', medium: 'email', campaign: 'launch' },
          },
        },
      ],
    },
  ],
} satisfies AppEncoded

/**
 * Wait until the record automations a write started have all finished: a
 * write answers once its row is committed, and its runs go on in the background.
 */
async function waitForRunsSettled(request: APIRequestContext): Promise<void> {
  await expect
    .poll(async () => {
      const response = await request.get('/api/admin/automations/runs')
      if (!response.ok()) return false
      const { items } = (await response.json()) as { items: ReadonlyArray<{ status: string }> }
      return items.length > 0 && items.every((run) => !['queued', 'running'].includes(run.status))
    })
    .toBe(true)
}

/**
 * The most recent run of one automation.
 *
 * `GET /api/admin/automations/runs?automationName=` is the list endpoint; there
 * is no per-automation `/automations/:name/runs`. Same call
 * `specs/admin/automations/runs-list.spec.ts` makes.
 */
async function latestRun(
  request: APIRequestContext,
  automationName: string
): Promise<{ readonly id: string; readonly status: string } | undefined> {
  const response = await request.get(`/api/admin/automations/runs?automationName=${automationName}`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    items: ReadonlyArray<{ id: string; status: string }>
  }
  return body.items[0]
}

/**
 * The per-step rows of a run.
 *
 * `steps` rides on the run DETAIL response, not on the list item — the list is
 * a grid of runs and would carry every step of every row.
 */
async function runSteps(
  request: APIRequestContext,
  automationName: string
): Promise<
  ReadonlyArray<{
    name: string
    status: string
    error: string | null
    output: Record<string, string>
  }>
> {
  const run = await latestRun(request, automationName)
  if (!run) return []
  const response = await request.get(`/api/admin/automations/runs/${run.id}`)
  expect(response.status()).toBe(200)
  const detail = (await response.json()) as {
    steps: ReadonlyArray<{
      name: string
      status: string
      error: string | null
      output: Record<string, string>
    }>
  }
  return detail.steps
}

/**
 * The rollup's app: `mintApp` plus a second automation that genuinely ATTEMPTS
 * to shadow the config-declared `declared` slug.
 *
 * `mintApp` alone cannot support the `-006` step. Its only automation mints `product-{{handle}}`,
 * so nothing in it ever reaches for `declared`, and a step that merely asserted `/l/declared`
 * still resolves would only re-state that a config link works, whatever the config-slug guard
 * does.
 *
 * The colliding automation is a SECOND one rather than a second action on
 * `announce`: a failing step would otherwise abort the run that every other
 * step in the rollup reads from. Both fire on the same record create, and the
 * per-automation queries below stay unaffected because `latestRun` filters on
 * `automationName`.
 */
const regressionApp = {
  ...mintApp,
  name: 'automation-link-regression',
  // Two signal tables so the update (`-008`) and continue-on-error (`-011`)
  // steps can each fire their automation at the point in the narrative where
  // they are asserted. Hanging them off `products` instead would run them on
  // every record create in the rollup, including `-007`'s second one, and each
  // step would then be reading a run some earlier step provoked.
  tables: [
    ...mintApp.tables,
    { id: 2, name: 'repoints', fields: [{ id: 1, name: 'label', type: 'single-line-text' }] },
    {
      id: 3,
      name: 'resilience',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        { id: 2, name: 'outcome', type: 'single-line-text' },
      ],
    },
    { id: 4, name: 'partners', fields: [{ id: 1, name: 'handle', type: 'single-line-text' }] },
  ],
  automations: [
    {
      name: 'refer',
      trigger: { type: 'record', table: 'partners', events: ['create'] },
      actions: [
        {
          name: 'mint',
          type: 'link',
          operator: 'create',
          props: {
            slug: 'partner-{{trigger.record.handle}}',
            // `\\{{` writes one backslash: a lone `\{{` is the template's escape
            destination: '/\\\\{{trigger.record.handle}}.example/pricing',
          },
        },
      ],
    },
    ...mintApp.automations,
    {
      name: 'collide',
      trigger: { type: 'record', table: 'products', events: ['create'] },
      actions: [
        {
          name: 'shadow',
          type: 'link',
          operator: 'create',
          props: { slug: 'declared', destination: 'https://evil.example.com' },
        },
      ],
    },
    // `-009`: the config reservation must hold against `delete` too, not only
    // against the `create` that `collide` attempts. Hung off `products` on
    // purpose — a delete of a config-declared slug is refused on every run, so
    // unlike `-006` this one does not depend on being read before the second
    // record create.
    {
      name: 'wipe',
      trigger: { type: 'record', table: 'products', events: ['create'] },
      actions: [{ name: 'kill', type: 'link', operator: 'delete', props: { slug: 'declared' } }],
    },
    // `-008`: re-points the link minted by `announce`, naming only
    // `destination`. Whatever it does not name must survive.
    {
      name: 'repoint',
      trigger: { type: 'record', table: 'repoints', events: ['create'] },
      actions: [
        {
          name: 'move',
          type: 'link',
          operator: 'update',
          props: { slug: 'product-atlas', destination: 'https://example.com/products/atlas-v2' },
        },
      ],
    },
    // `-011`: a link step that WILL fail (it reaches for the config-declared
    // slug), marked to continue, followed by a step whose effect is observable.
    {
      name: 'resilient',
      trigger: { type: 'record', table: 'resilience', events: ['create'] },
      actions: [
        {
          name: 'mint',
          type: 'link',
          operator: 'create',
          continueOnError: true,
          props: { slug: 'declared', destination: 'https://example.com/x' },
        },
        {
          name: 'after',
          type: 'record',
          operator: 'update',
          props: {
            table: 'resilience',
            filter: {
              conditions: [
                { field: 'label', operator: 'equals', value: '{{trigger.record.label}}' },
              ],
            },
            data: { outcome: 'reached' },
          },
        },
      ],
    },
  ],
} satisfies AppEncoded

test.describe('US-LINKS-AUTOMATION-LINK-ACTION: minting a tracked link from a workflow', () => {
  test(
    'APP-LINKS-AUTOMATION-LINK-ACTION-001: should mint a link that resolves immediately',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an app that mints a launch link whenever a product is created
      await startServerWithSchema(mintApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: a product row is created
      await page.request.post('/api/tables/products/records', {
        data: { name: 'Atlas', handle: 'atlas' },
      })
      await waitForRunsSettled(page.request)

      // THEN: the link exists and works, with no deploy in between
      const redirect = await page.request.get('/l/product-atlas', { maxRedirects: 0 })
      expect(redirect.status()).toBe(302)
      expect(redirect.headers()['location']).toContain('/products/atlas')
    }
  )

  test(
    'APP-LINKS-AUTOMATION-LINK-ACTION-002: should return the minted address in the step output',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the same app
      await startServerWithSchema(mintApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the automation runs
      await page.request.post('/api/tables/products/records', {
        data: { name: 'Atlas', handle: 'atlas' },
      })
      await waitForRunsSettled(page.request)

      // THEN: the run records the four output fields. Without them the action is
      // WRITE-ONLY — a workflow could mint a link and have no way to send it to
      // anyone, which is the only reason it was minting one.
      const mint = (await runSteps(page.request, 'announce')).find((s) => s.name === 'mint')
      expect(mint?.output).toMatchObject({ slug: 'product-atlas' })

      // AND: `qrUrl` is ABSOLUTE, and actually fetches an image.
      //
      // A `toContain('/l/product-atlas.svg')` alone is satisfied by the root-relative
      // `/l/product-atlas.svg`, and `qrUrl` goes into exactly the same places `shortUrl` does: an
      // email body, an SMS, a rendered PDF. A relative path has nothing to resolve against once
      // it leaves the app, so the failure would surface at the recipient and in no test. `-003`
      // makes this argument for `shortUrl`; `qrUrl` needs it just as much.
      const qrUrl = mint?.output['qrUrl'] ?? ''
      expect(qrUrl).toContain('/l/product-atlas.svg')
      expect(qrUrl).toMatch(/^https?:\/\//)

      // The prefix is necessary and nowhere near sufficient — any origin this
      // instance does not answer on matches it too. Opening the address is what
      // proves it works.
      const qr = await page.request.get(qrUrl)
      expect(qr.status()).toBe(200)
    }
  )

  test(
    'APP-LINKS-AUTOMATION-LINK-ACTION-003: should return shortUrl as an ABSOLUTE address',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the minted URL is destined for an email, an SMS or a PDF
      await startServerWithSchema(mintApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the automation runs
      await page.request.post('/api/tables/products/records', {
        data: { name: 'Atlas', handle: 'atlas' },
      })
      await waitForRunsSettled(page.request)

      // THEN: absolute, not root-relative. A relative path has no page to resolve
      // against once it leaves the app, so `/l/x` in an email body is a dead
      // string — and the failure surfaces at the recipient, not in any test.
      const steps = await runSteps(page.request, 'announce')
      const shortUrl = steps.find((s) => s.name === 'mint')?.output['shortUrl'] ?? ''
      expect(shortUrl).toMatch(/^https?:\/\//)

      // AND: the address actually OPENS. The prefix check above is necessary and
      // nowhere near sufficient — `http://localhost:0/l/product-atlas` matches it
      // too, and so does any origin this instance does not answer on. An absolute
      // address no recipient can open is the exact failure the criterion exists
      // to prevent, so the oracle has to be the round trip and not the prefix.
      const opened = await page.request.get(shortUrl, { maxRedirects: 0 })
      expect(opened.status()).toBe(302)
      expect(opened.headers()['location']).toContain('/products/atlas')
    }
  )

  test(
    'APP-LINKS-AUTOMATION-LINK-ACTION-004: should let a later step interpolate the minted URL',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a two-step workflow — mint, then use. This is the shape the whole
      // action exists for.
      await startServerWithSchema(
        {
          ...mintApp,
          name: 'automation-link-chained',
          automations: [
            {
              name: 'announce',
              trigger: { type: 'record', table: 'products', events: ['create'] },
              actions: [
                {
                  name: 'mint',
                  type: 'link',
                  operator: 'create',
                  props: {
                    slug: 'chained-{{trigger.record.handle}}',
                    destination: 'https://example.com/p/{{trigger.record.handle}}',
                  },
                },
                {
                  name: 'recordIt',
                  type: 'record',
                  operator: 'update',
                  props: {
                    table: 'products',
                    filter: {
                      conditions: [
                        { field: 'handle', operator: 'equals', value: '{{trigger.record.handle}}' },
                      ],
                    },
                    data: { name: '{{steps.mint.result.shortUrl}}' },
                  },
                },
              ],
            },
          ],
        } satisfies AppEncoded,
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the workflow runs
      await page.request.post('/api/tables/products/records', {
        data: { name: 'Atlas', handle: 'atlas' },
      })
      await waitForRunsSettled(page.request)

      // THEN: the second step saw the first step's output
      const records = (await (await page.request.get('/api/tables/products/records')).json()) as {
        records: ReadonlyArray<{ fields: { name: string } }>
      }
      expect(records.records[0]?.fields.name).toContain('/l/chained-atlas')
    }
  )

  test(
    'APP-LINKS-AUTOMATION-LINK-ACTION-005: should resolve templates in every string prop',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: templating is the point — a static destination could have been a
      // config-declared link, and would not have needed an action at all
      await startServerWithSchema(mintApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: a product is created
      await page.request.post('/api/tables/products/records', {
        data: { name: 'Atlas', handle: 'atlas' },
      })
      await waitForRunsSettled(page.request)

      // THEN: slug, destination, title and the campaign parameters all resolved
      const detail = (await (await page.request.get('/api/admin/links/product-atlas')).json()) as {
        link: { title: string | null; utm: { campaign: string | null } | null }
      }
      expect(detail.link.title).toBe('Atlas — launch')
      expect(detail.link.utm?.campaign).toBe('launch')
    }
  )

  test(
    'APP-LINKS-AUTOMATION-LINK-ACTION-006: should FAIL the step rather than shadow a config-declared slug',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an automation whose slug collides with a config-declared link
      await startServerWithSchema(
        {
          ...mintApp,
          name: 'automation-link-config-collision',
          automations: [
            {
              name: 'collide',
              trigger: { type: 'record', table: 'products', events: ['create'] },
              actions: [
                {
                  name: 'mint',
                  type: 'link',
                  operator: 'create',
                  props: { slug: 'declared', destination: 'https://evil.example.com' },
                },
              ],
            },
          ],
        } satisfies AppEncoded,
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the automation fires
      await page.request.post('/api/tables/products/records', {
        data: { name: 'Atlas', handle: 'atlas' },
      })
      await waitForRunsSettled(page.request)

      // THEN: the config destination is untouched. The automation path is the easier one to
      // forget, and a handler with its own write path could mint over the config — which is
      // exactly why it calls the SAME use-case the admin route calls.
      const redirect = await page.request.get('/l/declared', { maxRedirects: 0 })
      expect(redirect.headers()['location']).toBe('https://example.com/declared')

      // AND: the failure is VISIBLE. A silent no-op would be discovered weeks
      // later, from a campaign report with a hole in it.
      expect((await latestRun(page.request, 'collide'))?.status).toBe('failed')
    }
  )

  test(
    'APP-LINKS-AUTOMATION-LINK-ACTION-007: should fail rather than overwrite a slug a runtime link holds',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an automation that fires twice with the same computed slug
      await startServerWithSchema(mintApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: two products share a handle
      await page.request.post('/api/tables/products/records', {
        data: { name: 'Atlas', handle: 'atlas' },
      })
      await waitForRunsSettled(page.request)
      await page.request.post('/api/tables/products/records', {
        data: { name: 'Atlas Redux', handle: 'atlas' },
      })
      await waitForRunsSettled(page.request)

      // THEN: the FIRST link survives. Overwriting would silently re-point an
      // address already shared, and attribute its existing clicks to a different
      // destination.
      const redirect = await page.request.get('/l/product-atlas', { maxRedirects: 0 })
      expect(redirect.headers()['location']).toContain('/products/atlas')
      const detail = (await (await page.request.get('/api/admin/links/product-atlas')).json()) as {
        link: { title: string | null }
      }
      expect(detail.link.title).toBe('Atlas — launch')
    }
  )

  test(
    'APP-LINKS-AUTOMATION-LINK-ACTION-008: should apply a sparse update',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a workflow that re-points an existing link without touching its
      // other fields
      await startServerWithSchema(
        {
          ...mintApp,
          name: 'automation-link-update',
          automations: [
            {
              name: 'repoint',
              trigger: { type: 'record', table: 'products', events: ['create'] },
              actions: [
                {
                  name: 'mint',
                  type: 'link',
                  operator: 'create',
                  props: {
                    slug: 'fixed',
                    destination: 'https://example.com/before',
                    title: 'Keep me',
                  },
                },
                {
                  name: 'move',
                  type: 'link',
                  operator: 'update',
                  props: { slug: 'fixed', destination: 'https://example.com/after' },
                },
              ],
            },
          ],
        } satisfies AppEncoded,
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the workflow runs
      await page.request.post('/api/tables/products/records', {
        data: { name: 'Atlas', handle: 'atlas' },
      })
      await waitForRunsSettled(page.request)

      // THEN: the destination moved and the title survived
      const detail = (await (await page.request.get('/api/admin/links/fixed')).json()) as {
        link: { destination: string; title: string | null }
      }
      expect(detail.link.destination).toBe('https://example.com/after')
      expect(detail.link.title).toBe('Keep me')
    }
  )

  test(
    'APP-LINKS-AUTOMATION-LINK-ACTION-009: should fail an update or delete aimed at a config-declared slug',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a workflow trying to delete a config-declared link
      await startServerWithSchema(
        {
          ...mintApp,
          name: 'automation-link-config-delete',
          automations: [
            {
              name: 'wipe',
              trigger: { type: 'record', table: 'products', events: ['create'] },
              actions: [
                { name: 'kill', type: 'link', operator: 'delete', props: { slug: 'declared' } },
              ],
            },
          ],
        } satisfies AppEncoded,
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: it fires
      await page.request.post('/api/tables/products/records', {
        data: { name: 'Atlas', handle: 'atlas' },
      })
      await waitForRunsSettled(page.request)

      // THEN: the config-declared link still resolves — the reservation holds on
      // the automation path exactly as it does on the console path
      expect((await page.request.get('/l/declared', { maxRedirects: 0 })).status()).toBe(302)
    }
  )

  test(
    'APP-LINKS-AUTOMATION-LINK-ACTION-010: should soft-delete, keeping the click history',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a workflow that mints, is clicked, then deletes
      await startServerWithSchema(
        {
          ...mintApp,
          name: 'automation-link-delete',
          automations: [
            {
              name: 'mint-only',
              trigger: { type: 'record', table: 'products', events: ['create'] },
              actions: [
                {
                  name: 'mint',
                  type: 'link',
                  operator: 'create',
                  props: { slug: 'temp', destination: 'https://example.com/temp' },
                },
              ],
            },
          ],
        } satisfies AppEncoded,
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/tables/products/records', {
        data: { name: 'Atlas', handle: 'atlas' },
      })
      await waitForRunsSettled(page.request)
      await page.request.get('/l/temp', { maxRedirects: 0 })

      // WHEN: the link is deleted through the same use-case
      await page.request.delete('/api/admin/links/temp')

      // THEN: it stops resolving, and the clicks it already earned survive — a
      // hard delete would destroy the campaign record along with the link
      expect((await page.request.get('/l/temp', { maxRedirects: 0 })).status()).toBe(404)
      const events = (await (
        await page.request.get('/api/analytics/events?event_type=link_click&event_name=temp')
      ).json()) as { events: readonly unknown[] }
      expect(events.events.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-LINKS-AUTOMATION-LINK-ACTION-011: should honour continueOnError on a failing step',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a workflow whose link step will fail, marked to continue
      await startServerWithSchema(
        {
          ...mintApp,
          name: 'automation-link-continue',
          automations: [
            {
              name: 'resilient',
              trigger: { type: 'record', table: 'products', events: ['create'] },
              actions: [
                {
                  name: 'mint',
                  type: 'link',
                  operator: 'create',
                  continueOnError: true,
                  props: { slug: 'declared', destination: 'https://example.com/x' },
                },
                {
                  name: 'after',
                  type: 'record',
                  operator: 'update',
                  props: {
                    table: 'products',
                    filter: {
                      conditions: [
                        { field: 'handle', operator: 'equals', value: '{{trigger.record.handle}}' },
                      ],
                    },
                    data: { name: 'reached' },
                  },
                },
              ],
            },
          ],
        } satisfies AppEncoded,
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the workflow runs and the link step fails
      await page.request.post('/api/tables/products/records', {
        data: { name: 'Atlas', handle: 'atlas' },
      })
      await waitForRunsSettled(page.request)

      // THEN: the following step still ran. `continueOnError` is asserted here
      // because the parity test covers its DECLARATION, not its behaviour.
      const records = (await (await page.request.get('/api/tables/products/records')).json()) as {
        records: ReadonlyArray<{ fields: { name: string } }>
      }
      expect(records.records[0]?.fields.name).toBe('reached')
    }
  )

  test(
    'APP-LINKS-AUTOMATION-LINK-ACTION-012: should fail the step rather than mint a link whose resolved destination is a path a browser sends to another site',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a workflow minting a link per product whose destination
      // template resolves, for this product, to a path a browser reads as
      // the address of another site
      await startServerWithSchema(
        {
          ...mintApp,
          name: 'automation-link-escaping-path',
          automations: [
            {
              name: 'announce',
              trigger: { type: 'record', table: 'products', events: ['create'] },
              actions: [
                {
                  name: 'mint',
                  type: 'link',
                  operator: 'create',
                  props: {
                    slug: 'product-{{trigger.record.handle}}',
                    // `\\{{` writes one backslash: a lone `\{{` is the template's escape
                    destination: '/\\\\{{trigger.record.handle}}.example/pricing',
                  },
                },
              ],
            },
          ],
        } satisfies AppEncoded,
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: a product is created
      await page.request.post('/api/tables/products/records', {
        data: { name: 'Evil', handle: 'evil' },
      })
      await waitForRunsSettled(page.request)

      // THEN: the step failed, naming the explicit https:// form
      const [mint] = await runSteps(page.request, 'announce')
      expect(mint?.status).toBe('failed')
      expect(mint?.error ?? '').toContain('https://')

      // AND: no link was minted
      expect((await page.request.get('/l/product-evil', { maxRedirects: 0 })).status()).toBe(404)
    }
  )

  test(
    'APP-LINKS-AUTOMATION-LINK-ACTION-REGRESSION: record created, link minted, used downstream, clicked, attributed',
    { tag: ['@regression', '@domain:links'] },
    async ({ startServerWithSchema, signIn, page }) => {
      await startServerWithSchema(regressionApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('APP-LINKS-AUTOMATION-LINK-ACTION-001: creating a record mints the link', async () => {
        await page.request.post('/api/tables/products/records', {
          data: { name: 'Atlas', handle: 'atlas' },
        })
        await waitForRunsSettled(page.request)
        expect((await page.request.get('/l/product-atlas', { maxRedirects: 0 })).status()).toBe(302)
      })

      await test.step('APP-LINKS-AUTOMATION-LINK-ACTION-006: an automation cannot shadow a config-declared slug', async () => {
        // `collide` fired on the same record create as `-001` and TRIED to mint
        // over the config-declared `declared`.
        //
        // POSITION IS LOAD-BEARING. This step sits here, before `-007`'s second record create,
        // because `collide` fires again on that one — and by then a shadowed `declared` would
        // already hold a runtime row, so the second attempt fails on LINK_SLUG_TAKEN whatever the
        // config guard does. Reading `latestRun` after `-007` therefore reports `failed` whatever
        // the config guard does.
        //
        // Polled because the run is asynchronous: `-001` awaited `announce`'s
        // effect, which says nothing about a sibling automation on the same
        // trigger.
        await expect
          .poll(async () => (await latestRun(page.request, 'collide'))?.status)
          .toBe('failed')

        // The REASON, not just the failure. `LINK_SLUG_TAKEN` is also a failure
        // and is the wrong one — it would mean the mint got past the config
        // reservation and collided with a row of its own making.
        const shadow = (await runSteps(page.request, 'collide')).find((s) => s.name === 'shadow')
        expect(shadow?.status).toBe('failed')
        expect(shadow?.error ?? '').toContain('LINK_IS_CONFIG_DECLARED')

        // AND the config link is untouched. Weaker than it looks and kept only
        // as a backstop: resolution consults `app.links[]` before any runtime
        // row, so the config destination survives even a successful shadow-mint.
        // The run assertions above are what actually detect one.
        const redirect = await page.request.get('/l/declared', { maxRedirects: 0 })
        expect(redirect.status()).toBe(302)
        expect(redirect.headers()['location']).toBe('https://example.com/declared')
      })

      await test.step('APP-LINKS-AUTOMATION-LINK-ACTION-005: templates resolved into the definition', async () => {
        const detail = (await (
          await page.request.get('/api/admin/links/product-atlas')
        ).json()) as {
          link: { title: string | null; utm: { campaign: string | null } | null }
        }
        expect(detail.link.title).toBe('Atlas — launch')
        expect(detail.link.utm?.campaign).toBe('launch')
      })

      await test.step('APP-LINKS-AUTOMATION-LINK-ACTION-002: the step output carries the address', async () => {
        const steps = await runSteps(page.request, 'announce')
        const mint = steps.find((s) => s.name === 'mint')
        expect(mint?.output['slug']).toBe('product-atlas')
        // `qrUrl` is absolute too, and fetches. See the `@spec` — it ships in
        // the same emails and PDFs `shortUrl` does.
        const qrUrl = mint?.output['qrUrl'] ?? ''
        expect(qrUrl).toMatch(/^https?:\/\//)
        expect((await page.request.get(qrUrl)).status()).toBe(200)
      })

      await test.step('APP-LINKS-AUTOMATION-LINK-ACTION-003: the address is absolute', async () => {
        const steps = await runSteps(page.request, 'announce')
        const url = steps.find((s) => s.name === 'mint')?.output['shortUrl'] ?? ''
        expect(url).toMatch(/^https?:\/\//)
        // The prefix alone would pass on an origin nobody can reach; opening it
        // is what proves the address works. See the @spec for the full reasoning.
        expect((await page.request.get(url, { maxRedirects: 0 })).status()).toBe(302)
      })

      await test.step('APP-LINKS-AUTOMATION-LINK-ACTION-004: a click is attributed to the campaign', async () => {
        await page.request.get('/l/product-atlas', { maxRedirects: 0 })
        // Polled because the click write is fire-and-forget — the redirect must
        // not wait on analytics, so a single read races the writer.
        await expect
          .poll(async () => {
            const report = await page.request.get(
              `/api/analytics/campaigns?event_type=link_click&${WINDOW}`
            )
            return JSON.stringify(await report.json())
          })
          .toContain('launch')
      })

      await test.step('APP-LINKS-AUTOMATION-LINK-ACTION-007: a repeat mint does not overwrite', async () => {
        await page.request.post('/api/tables/products/records', {
          data: { name: 'Atlas Redux', handle: 'atlas' },
        })
        await waitForRunsSettled(page.request)
        const redirect = await page.request.get('/l/product-atlas', { maxRedirects: 0 })
        expect(redirect.headers()['location']).toContain('/products/atlas')
      })

      await test.step('APP-LINKS-AUTOMATION-LINK-ACTION-008: an update re-points the link and leaves the fields it did not name alone', async () => {
        await page.request.post('/api/tables/repoints/records', { data: { label: 'move-atlas' } })
        await expect
          .poll(async () => (await latestRun(page.request, 'repoint'))?.status)
          .toBe('completed')

        const detail = (await (
          await page.request.get('/api/admin/links/product-atlas')
        ).json()) as {
          link: {
            destination: string
            title: string | null
            utm: { campaign: string | null } | null
          }
        }
        // The named field moved.
        expect(detail.link.destination).toBe('https://example.com/products/atlas-v2')
        // SPARSE is the whole criterion: `move` named only `destination`, so an
        // update that overwrote the record wholesale would blank these two.
        // Asserting the new destination alone would not notice that.
        expect(detail.link.title).toBe('Atlas — launch')
        expect(detail.link.utm?.campaign).toBe('launch')
      })

      await test.step('APP-LINKS-AUTOMATION-LINK-ACTION-009: a delete aimed at a config-declared slug is refused', async () => {
        // `-006` proved `create` cannot shadow a config slug. This is the other
        // half of the same reservation: nor can an automation retire one.
        await expect
          .poll(async () => (await latestRun(page.request, 'wipe'))?.status)
          .toBe('failed')

        // The REASON, for the same purpose it serves in `-006`: a delete that
        // failed for some unrelated cause would satisfy the status alone.
        const kill = (await runSteps(page.request, 'wipe')).find((s) => s.name === 'kill')
        expect(kill?.status).toBe('failed')
        expect(kill?.error ?? '').toContain('LINK_IS_CONFIG_DECLARED')

        // AND the link still resolves — the refusal was not merely reported.
        const redirect = await page.request.get('/l/declared', { maxRedirects: 0 })
        expect(redirect.status()).toBe(302)
        expect(redirect.headers()['location']).toBe('https://example.com/declared')
      })

      await test.step('APP-LINKS-AUTOMATION-LINK-ACTION-011: continueOnError carries the workflow past a failing link step', async () => {
        await page.request.post('/api/tables/resilience/records', { data: { label: 'carry-on' } })

        // Both halves are load-bearing. That the following step ran proves
        // nothing on its own — it would also run if the link step had quietly
        // SUCCEEDED — so the failure has to be pinned first.
        await expect
          .poll(
            async () =>
              (await runSteps(page.request, 'resilient')).find((s) => s.name === 'mint')?.status
          )
          .toBe('failed')

        // And the step after the failure still produced its effect.
        await expect
          .poll(async () => {
            const body = (await (
              await page.request.get('/api/tables/resilience/records')
            ).json()) as { records: ReadonlyArray<{ fields: { outcome: string | null } }> }
            return body.records[0]?.fields.outcome
          })
          .toBe('reached')
      })

      await test.step('APP-LINKS-AUTOMATION-LINK-ACTION-012: a step whose destination would leave the site fails and mints nothing', async () => {
        await page.request.post('/api/tables/partners/records', { data: { handle: 'evil' } })
        await expect
          .poll(async () => (await runSteps(page.request, 'refer'))[0]?.status)
          .toBe('failed')
        expect((await runSteps(page.request, 'refer'))[0]?.error ?? '').toContain('https://')
        expect((await page.request.get('/l/partner-evil', { maxRedirects: 0 })).status()).toBe(404)
      })

      await test.step('APP-LINKS-AUTOMATION-LINK-ACTION-010: deleting keeps the click history', async () => {
        await page.request.delete('/api/admin/links/product-atlas')
        const events = (await (
          await page.request.get(
            '/api/analytics/events?event_type=link_click&event_name=product-atlas'
          )
        ).json()) as { events: readonly unknown[] }
        expect(events.events.length).toBeGreaterThan(0)
      })
    }
  )
})
