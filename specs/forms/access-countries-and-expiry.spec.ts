/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { GEOIP_ADDRESSES, writeCountryDatabase } from './_geoip-country'
import type { FormAccess } from '@/domain/models/app/forms'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Country Gates and Role Expiry
 *
 * User Story: US-FORMS-ACCESS-COUNTRIES-AND-EXPIRY
 * Source: docs/user-stories/as-developer/forms/access-countries-and-expiry.md
 * Schema: src/domain/models/app/forms/access.ts (`countries`, `expires`)
 * Decision: DEC-1459
 *
 * THE VISITOR'S COUNTRY. The specs write a tiny country database of their own
 * (`_geoip-country.ts`): three documentation networks placed in the United
 * Kingdom, Sweden and France, every other address in no country. A boot that
 * reads it is a spawned server, since `GEOIP_DATABASE` and `TRUSTED_PROXY_HOPS`
 * are read once at boot; the visitor's address is named in `X-Forwarded-For`,
 * which the server believes only under `TRUSTED_PROXY_HOPS=1`.
 *
 * "AS AN UNKNOWN FORM". A refusal must not tell a refused visitor that the
 * form exists, so each road is compared, whole, with the same road on a form
 * name nothing declares: status, content type, cache rule and body, the two
 * names written alike.
 */

test.use({ serverMode: 'inprocess' })

const authConfig = {
  strategies: [{ type: 'emailAndPassword' as const }] as const,
  roles: [{ name: 'contractor', level: 20 }],
}

const volunteersTable = {
  id: 1,
  name: 'volunteers',
  fields: [
    { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'availability', type: 'long-text' as const },
  ],
  permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
}

/** A two-step volunteer form with its own path, gated by `access`. */
const volunteerForm = (access: FormAccess) => ({
  id: 1,
  name: 'summer-volunteers',
  title: 'Volunteer for the summer festival',
  path: '/volunteer',
  submitTo: { table: 'volunteers' },
  layout: 'multi-step' as const,
  onSuccess: { type: 'message' as const, message: 'Thank you, see you at the festival' },
  access,
  fields: [
    { kind: 'table-field' as const, column: 'full_name', label: 'Full name', required: true },
    { kind: 'table-field' as const, column: 'availability', label: 'When are you free?' },
  ],
  steps: [
    { id: 'who', title: 'You', fields: ['full_name'] },
    { id: 'when', title: 'Your days', fields: ['availability'] },
  ],
})

/** A form beside it with no country rule: the control every gate leaves alone. */
const newsletterForm = {
  id: 2,
  name: 'festival-news',
  title: 'Festival news',
  submitTo: { table: 'volunteers' },
  access: { require: 'all' as const },
  fields: [
    { kind: 'table-field' as const, column: 'full_name', label: 'Your name', required: true },
  ],
}

const festivalApp = (access: FormAccess) => ({
  name: 'summer-festival',
  auth: authConfig,
  tables: [volunteersTable],
  forms: [volunteerForm(access), newsletterForm],
})

/** The roads into the volunteer form a GET can take, given the form's name and path. */
const getRoads = (name: string, path: string) => [
  `/forms/${name}`,
  path,
  `/forms/${name}?embed=true`,
  `/api/forms/${name}/steps/who`,
  `/forms/${name}/qr.svg`,
]

const fromAddress = (address: string) => ({ 'x-forwarded-for': address })

const normalise = (body: string, name: string, path: string): string =>
  body.split(name).join('<name>').split(path).join('<path>')

/**
 * Each road into the gated form, and the submissions API, answers exactly as
 * the same road on a form nothing declares.
 */
async function expectAnsweredAsUnknown(
  request: APIRequestContext,
  headers: Record<string, string>
): Promise<void> {
  const known = getRoads('summer-volunteers', '/volunteer')
  const unknown = getRoads('no-such-form', '/no-such-path')
  // A header on the page's request context drops its session, so none is sent
  // when the caller names none (the role-expiry specs read as the signed-in account)
  const options = Object.keys(headers).length === 0 ? {} : { headers }
  for (const [index, road] of known.entries()) {
    const refused = await request.get(road, options)
    const nothing = await request.get(unknown[index]!, options)
    expect(refused.status(), road).toBe(nothing.status())
    expect(refused.headers()['content-type'], road).toBe(nothing.headers()['content-type'])
    expect(refused.headers()['cache-control'], road).toBe(nothing.headers()['cache-control'])
    expect(normalise(await refused.text(), 'summer-volunteers', '/volunteer'), road).toBe(
      normalise(await nothing.text(), 'no-such-form', '/no-such-path')
    )
  }
  const posted = await request.post('/api/forms/summer-volunteers/submissions', {
    ...options,
    data: { full_name: 'Ingrid Lund', availability: 'Every weekend in July' },
  })
  const postedNowhere = await request.post('/api/forms/no-such-form/submissions', {
    ...options,
    data: { full_name: 'Ingrid Lund', availability: 'Every weekend in July' },
  })
  expect(posted.status()).toBe(postedNowhere.status())
  expect(normalise(await posted.text(), 'summer-volunteers', '/volunteer')).toBe(
    normalise(await postedNowhere.text(), 'no-such-form', '/no-such-path')
  )
}

/** The volunteer form for members and contractors, the contractors' access ending `on`. */
const contractorAccess = (on: string): FormAccess => ({
  require: ['member', 'contractor'],
  expires: [{ role: 'contractor', on }],
})

const storedNames = async (executeQuery: ExecuteQueryFn): Promise<readonly string[]> =>
  (await executeQuery('SELECT full_name FROM volunteers ORDER BY id')).rows.map(
    (row: { full_name: string }) => row.full_name
  )

test.describe('US-FORMS-ACCESS-COUNTRIES-AND-EXPIRY: a gate on the visitor’s country', () => {
  test(
    'APP-FORMS-COUNTRY-001: a visitor from a blocked country receives, on every road into the form, exactly what an unknown form returns, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the volunteer form blocks Sweden, behind one declared proxy,
      // with the spec's country database
      await startServerWithSchema(festivalApp({ require: 'all', countries: { block: ['SE'] } }), {
        mode: 'spawn',
        env: { TRUSTED_PROXY_HOPS: '1', GEOIP_DATABASE: writeCountryDatabase() },
      })

      // WHEN: a visitor whose address is in Sweden tries every road into the form
      // THEN: each answers exactly as a form nothing declares
      await expectAnsweredAsUnknown(request, fromAddress(GEOIP_ADDRESSES.SE))

      // AND: nothing was stored
      expect(await storedNames(executeQuery)).toEqual([])

      // AND (control): the same visitor still reads the form without a country rule
      const news = await request.get('/forms/festival-news', {
        headers: fromAddress(GEOIP_ADDRESSES.SE),
      })
      expect(news.status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-COUNTRY-002: a visitor from a country the block list does not name, or from an address in no country, opens the form in a browser and sends it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the volunteer form blocks Sweden
      await startServerWithSchema(festivalApp({ require: 'all', countries: { block: ['SE'] } }), {
        mode: 'spawn',
        env: { TRUSTED_PROXY_HOPS: '1', GEOIP_DATABASE: writeCountryDatabase() },
      })

      for (const [address, name] of [
        [GEOIP_ADDRESSES.GB, 'Olivia Hart'],
        [GEOIP_ADDRESSES.NONE, 'Nadia Kerroum'],
      ] as const) {
        // WHEN: a visitor from that address fills both steps in her browser and sends
        await page.setExtraHTTPHeaders(fromAddress(address))
        await page.goto('/volunteer')
        await page.getByLabel('Full name').fill(name)
        await page.getByRole('button', { name: 'Next' }).click()
        await page.getByLabel('When are you free?').fill('Saturday mornings')
        await page.getByRole('button', { name: 'Submit' }).click()

        // THEN: the form thanks her
        await expect(page.getByText('Thank you, see you at the festival')).toBeVisible()
      }

      // AND: both answers were stored
      expect(await storedNames(executeQuery)).toEqual(['Olivia Hart', 'Nadia Kerroum'])
    }
  )

  test(
    'APP-FORMS-COUNTRY-003: with an allow list, a listed country is admitted, and an unlisted country and an address in no country are answered as an unknown form while the health route still answers',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the volunteer form admits only the United Kingdom and France
      await startServerWithSchema(
        festivalApp({ require: 'all', countries: { allow: ['GB', 'FR'] } }),
        {
          mode: 'spawn',
          env: { TRUSTED_PROXY_HOPS: '1', GEOIP_DATABASE: writeCountryDatabase() },
        }
      )

      // WHEN: a visitor from France sends her answer
      const french = await request.post('/api/forms/summer-volunteers/submissions', {
        headers: fromAddress(GEOIP_ADDRESSES.FR),
        data: { full_name: 'Camille Durand', availability: 'The first week of August' },
      })

      // THEN: it is accepted
      expect(french.status()).toBe(201)

      // WHEN: a visitor from Sweden, then one from an address in no country, try every road
      // THEN: each is answered as an unknown form
      await expectAnsweredAsUnknown(request, fromAddress(GEOIP_ADDRESSES.SE))
      await expectAnsweredAsUnknown(request, fromAddress(GEOIP_ADDRESSES.NONE))

      // AND: the system routes still answer them
      const health = await request.get('/api/health', {
        headers: fromAddress(GEOIP_ADDRESSES.SE),
      })
      expect(health.status()).toBe(200)

      // AND: only the French answer was stored
      expect(await storedNames(executeQuery)).toEqual(['Camille Durand'])
    }
  )

  test(
    'APP-FORMS-COUNTRY-004: without TRUSTED_PROXY_HOPS, an X-Forwarded-For header naming a listed country does not admit a connection the allow list refuses',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the volunteer form admits only France, on a server that declares
      // no proxy in front of it
      await startServerWithSchema(festivalApp({ require: 'all', countries: { allow: ['FR'] } }), {
        mode: 'spawn',
        env: { GEOIP_DATABASE: writeCountryDatabase() },
      })

      // WHEN: a client connecting from loopback (an address in no country)
      // claims a French address in the header
      // THEN: the header is ignored, and every road answers as an unknown form
      await expectAnsweredAsUnknown(request, fromAddress(GEOIP_ADDRESSES.FR))
    }
  )

  test(
    'APP-FORMS-COUNTRY-005: without a readable country database, a form with a country rule answers every visitor as an unknown form, a form without one is served, and the server warns naming GEOIP_DATABASE and the form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, serverOutput }) => {
      // GIVEN: a block list on a server whose GEOIP_DATABASE names a file that does not exist
      await startServerWithSchema(festivalApp({ require: 'all', countries: { block: ['SE'] } }), {
        mode: 'spawn',
        env: { TRUSTED_PROXY_HOPS: '1', GEOIP_DATABASE: '/nonexistent/sovrium/country.mmdb' },
      })

      // WHEN: a visitor from the United Kingdom, a country the list does not block, tries the form
      // THEN: the door is shut: every road answers as an unknown form
      await expectAnsweredAsUnknown(request, fromAddress(GEOIP_ADDRESSES.GB))

      // AND: the form without a country rule is served
      expect((await request.get('/forms/festival-news')).status()).toBe(200)

      // AND: the server said why, naming the variable and the form, and no address
      const output = serverOutput()
      expect(output).toContain('GEOIP_DATABASE')
      expect(output).toContain('summer-volunteers')
      expect(output).not.toContain(GEOIP_ADDRESSES.GB)

      // GIVEN: the same app on a server with no GEOIP_DATABASE at all
      await startServerWithSchema(festivalApp({ require: 'all', countries: { block: ['SE'] } }), {
        mode: 'spawn',
        env: { TRUSTED_PROXY_HOPS: '1' },
        freshDatabase: true,
      })

      // THEN: the door is shut there too
      await expectAnsweredAsUnknown(request, fromAddress(GEOIP_ADDRESSES.GB))
    }
  )

  test(
    'APP-FORMS-COUNTRY-006: a country rule with both lists, with neither, with an empty list or naming a code that is not an assigned country code is refused when the config is read, naming the form and the code',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: each malformed rule is read
      // WHEN: the config is read when the server starts
      // THEN: each is refused, naming the form (and the code where there is one)
      await expect(
        startServerWithSchema(
          festivalApp({ require: 'all', countries: { block: ['SE'], allow: ['FR'] } })
        )
      ).rejects.toThrow(/summer-volunteers[\s\S]*(block|allow)/)
      await expect(
        startServerWithSchema(festivalApp({ require: 'all', countries: {} }))
      ).rejects.toThrow(/summer-volunteers/)
      await expect(
        startServerWithSchema(festivalApp({ require: 'all', countries: { block: [] } }))
      ).rejects.toThrow(/countries|block/)
      await expect(
        startServerWithSchema(festivalApp({ require: 'all', countries: { block: ['UK'] } }))
      ).rejects.toThrow(/summer-volunteers[\s\S]*UK/)
      await expect(
        startServerWithSchema(festivalApp({ require: 'all', countries: { allow: ['fr'] } }))
      ).rejects.toThrow(/fr/)

      // GIVEN (control): a well-formed allow list
      await startServerWithSchema(festivalApp({ require: 'all', countries: { allow: ['GB'] } }))

      // THEN: it boots and serves the form without the rule
      expect((await request.get('/forms/festival-news')).status()).toBe(200)
    }
  )
})

test.describe('US-FORMS-ACCESS-COUNTRIES-AND-EXPIRY: a role’s access that ends on a date', () => {
  test(
    'APP-FORMS-EXPIRY-001: an account whose only role of require expired yesterday receives, on the form’s roads, exactly what an unknown form returns, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      signOut,
      signIn,
    }) => {
      // GIVEN: the volunteer form, whose contractors' access ended on 1 January 2020
      await startServerWithSchema(festivalApp(contractorAccess('2020-01-01')))
      const contractor = await createAuthenticatedUser({
        email: 'jonas.berg@festival-crew.example',
        password: 'Lantern-Harbour-48!',
        name: 'Jonas Berg',
      })
      await executeQuery(`UPDATE auth."user" SET role = 'contractor' WHERE id = $1`, [
        contractor.user.id,
      ])
      await signOut()
      await signIn({ email: 'jonas.berg@festival-crew.example', password: 'Lantern-Harbour-48!' })

      // WHEN: the contractor tries every road into the form
      // THEN: each answers exactly as a form nothing declares
      await expectAnsweredAsUnknown(request, {})

      // AND: nothing was stored
      expect(await storedNames(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-FORMS-EXPIRY-002: an account of a role that expires next year, and an account of a role of require with no expiry, open the form in a browser and send it',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedUser,
      executeQuery,
      signOut,
      signIn,
    }) => {
      // GIVEN: the volunteer form, whose contractors keep their access until 2099
      await startServerWithSchema(festivalApp(contractorAccess('2099-12-31')))
      const contractor = await createAuthenticatedUser({
        email: 'jonas.berg@festival-crew.example',
        password: 'Lantern-Harbour-48!',
        name: 'Jonas Berg',
      })
      await executeQuery(`UPDATE auth."user" SET role = 'contractor' WHERE id = $1`, [
        contractor.user.id,
      ])
      await signOut()

      for (const account of [
        {
          email: 'jonas.berg@festival-crew.example',
          password: 'Lantern-Harbour-48!',
          name: 'Jonas Berg',
        },
        {
          email: 'ana.silva@festival-crew.example',
          password: 'Cobalt-Meadow-27!',
          name: 'Ana Silva',
        },
      ]) {
        // WHEN: each signs in, fills both steps in her browser and sends
        if (account.name === 'Jonas Berg') await signIn(account)
        else await createAuthenticatedUser(account)
        await page.goto('/volunteer')
        await page.getByLabel('Full name').fill(account.name)
        await page.getByRole('button', { name: 'Next' }).click()
        await page.getByLabel('When are you free?').fill('Sunday afternoons')
        await page.getByRole('button', { name: 'Submit' }).click()

        // THEN: the form thanks her
        await expect(page.getByText('Thank you, see you at the festival')).toBeVisible()
        await signOut()
      }

      // AND: both answers were stored
      expect(await storedNames(executeQuery)).toEqual(['Jonas Berg', 'Ana Silva'])
    }
  )

  test(
    'APP-FORMS-EXPIRY-003: an expiry beside require all or authenticated, naming a role require does not list, naming a role twice, or written with another date format, is refused when the config is read, naming the form and the role',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: each malformed expiry is read
      // WHEN: the config is read when the server starts
      // THEN: each is refused, naming the form and the role
      await expect(
        startServerWithSchema(
          festivalApp({ require: 'all', expires: [{ role: 'contractor', on: '2026-12-31' }] })
        )
      ).rejects.toThrow(/summer-volunteers[\s\S]*expires/)
      await expect(
        startServerWithSchema(
          festivalApp({
            require: 'authenticated',
            expires: [{ role: 'contractor', on: '2026-12-31' }],
          })
        )
      ).rejects.toThrow(/summer-volunteers[\s\S]*expires/)
      await expect(
        startServerWithSchema(
          festivalApp({ require: ['member'], expires: [{ role: 'contractor', on: '2026-12-31' }] })
        )
      ).rejects.toThrow(/summer-volunteers[\s\S]*contractor/)
      await expect(
        startServerWithSchema(
          festivalApp({
            require: ['member', 'contractor'],
            expires: [
              { role: 'contractor', on: '2026-12-31' },
              { role: 'contractor', on: '2027-06-30' },
            ],
          })
        )
      ).rejects.toThrow(/summer-volunteers[\s\S]*contractor/)
      await expect(
        startServerWithSchema(festivalApp(contractorAccess('31/12/2026')))
      ).rejects.toThrow(/expires|2026-12-31/)

      // GIVEN (control): a well-formed expiry
      await startServerWithSchema(festivalApp(contractorAccess('2026-12-31')))

      // THEN: it boots
      expect((await request.get('/forms/festival-news')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-ACCESS-COUNTRIES-AND-EXPIRY-REGRESSION: a festival’s volunteer form admits the countries it lists until its contractors’ season ends',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      page,
      createAuthenticatedUser,
      executeQuery,
      signOut,
      signIn,
      serverOutput,
    }) => {
      await test.step('APP-FORMS-COUNTRY-006: malformed country rules are refused when the config is read', async () => {
        await expect(
          startServerWithSchema(
            festivalApp({ require: 'all', countries: { block: ['SE'], allow: ['FR'] } })
          )
        ).rejects.toThrow(/summer-volunteers[\s\S]*(block|allow)/)
        await expect(
          startServerWithSchema(festivalApp({ require: 'all', countries: { block: ['UK'] } }))
        ).rejects.toThrow(/summer-volunteers[\s\S]*UK/)
      })

      await test.step('APP-FORMS-EXPIRY-003: malformed expiries are refused when the config is read', async () => {
        await expect(
          startServerWithSchema(
            festivalApp({
              require: ['member'],
              expires: [{ role: 'contractor', on: '2026-12-31' }],
            })
          )
        ).rejects.toThrow(/summer-volunteers[\s\S]*contractor/)
      })

      await test.step('APP-FORMS-COUNTRY-007 + APP-FORMS-EXPIRY-004: a page placing a gated form, and a date that names no day, are refused when the config is read', async () => {
        await expect(
          startServerWithSchema(festivalWithPage({ require: 'all', countries: { block: ['SE'] } }))
        ).rejects.toThrow(/^(?=[\s\S]*join-the-crew)(?=[\s\S]*summer-volunteers)[\s\S]*countr/)
        await expect(
          startServerWithSchema(festivalApp(contractorAccess('2026-02-31')))
        ).rejects.toThrow(/summer-volunteers[\s\S]*contractor[\s\S]*2026-02-31/)
      })

      await test.step("APP-FORMS-COUNTRY-013: a page placing a gated form in a card's footer is refused when the config is read", async () => {
        await expect(
          startServerWithSchema(
            festivalWithPage({ require: 'all', countries: { block: ['SE'] } }, formInACardFooter)
          )
        ).rejects.toThrow(/^(?=[\s\S]*join-the-crew)(?=[\s\S]*summer-volunteers)[\s\S]*countr/)
      })

      await test.step('APP-FORMS-COUNTRY-001: a blocked country is answered as an unknown form on every road', async () => {
        await startServerWithSchema(festivalApp({ require: 'all', countries: { block: ['SE'] } }), {
          mode: 'spawn',
          env: { TRUSTED_PROXY_HOPS: '1', GEOIP_DATABASE: writeCountryDatabase() },
        })
        await expectAnsweredAsUnknown(request, fromAddress(GEOIP_ADDRESSES.SE))
      })

      await test.step('APP-FORMS-COUNTRY-012: a step fragment of the gated form is never kept by a shared cache', async () => {
        const step = await request.get('/api/forms/summer-volunteers/steps/who', {
          headers: fromAddress(GEOIP_ADDRESSES.GB),
        })
        expect(step.status()).toBe(200)
        expect(step.headers()['cache-control']).toBe('private, no-store')
      })

      await test.step('APP-FORMS-COUNTRY-009 + APP-FORMS-COUNTRY-010: an IPv4-mapped address is read as its IPv4 address, and an address that is not one keeps the door shut', async () => {
        await expectAnsweredAsUnknown(request, fromAddress(`::ffff:${GEOIP_ADDRESSES.SE}`))
        const british = await request.get('/forms/summer-volunteers', {
          headers: fromAddress(`::ffff:${GEOIP_ADDRESSES.GB}`),
        })
        expect(british.status()).toBe(200)
        await expectAnsweredAsUnknown(request, fromAddress('unknown'))
      })

      await test.step('APP-FORMS-COUNTRY-002: another country sends the form from a browser', async () => {
        await page.setExtraHTTPHeaders(fromAddress(GEOIP_ADDRESSES.GB))
        await page.goto('/volunteer')
        await page.getByLabel('Full name').fill('Olivia Hart')
        await page.getByRole('button', { name: 'Next' }).click()
        await page.getByRole('button', { name: 'Submit' }).click()
        await expect(page.getByText('Thank you, see you at the festival')).toBeVisible()
        expect(await storedNames(executeQuery)).toEqual(['Olivia Hart'])
        await page.setExtraHTTPHeaders({})
      })

      await test.step('APP-FORMS-COUNTRY-003 + APP-FORMS-COUNTRY-008: an allow list naming XK admits France and refuses an address in no country', async () => {
        await startServerWithSchema(
          festivalApp({ require: 'all', countries: { allow: ['GB', 'FR', 'XK'] } }),
          {
            mode: 'spawn',
            env: { TRUSTED_PROXY_HOPS: '1', GEOIP_DATABASE: writeCountryDatabase() },
            freshDatabase: true,
          }
        )
        const french = await request.post('/api/forms/summer-volunteers/submissions', {
          headers: fromAddress(GEOIP_ADDRESSES.FR),
          data: { full_name: 'Camille Durand' },
        })
        expect(french.status()).toBe(201)
        await expectAnsweredAsUnknown(request, fromAddress(GEOIP_ADDRESSES.NONE))
      })

      await test.step('APP-FORMS-COUNTRY-004: without a declared proxy the header admits no one', async () => {
        await startServerWithSchema(festivalApp({ require: 'all', countries: { allow: ['FR'] } }), {
          mode: 'spawn',
          env: { GEOIP_DATABASE: writeCountryDatabase() },
          freshDatabase: true,
        })
        await expectAnsweredAsUnknown(request, fromAddress(GEOIP_ADDRESSES.FR))
      })

      await test.step('APP-FORMS-COUNTRY-011: behind an undeclared proxy a block list keeps the door shut', async () => {
        await startServerWithSchema(festivalApp({ require: 'all', countries: { block: ['SE'] } }), {
          mode: 'spawn',
          env: { GEOIP_DATABASE: writeCountryDatabase() },
          freshDatabase: true,
        })
        for (const header of ['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip']) {
          await expectAnsweredAsUnknown(request, { [header]: GEOIP_ADDRESSES.GB })
        }
        expect((await request.get('/forms/summer-volunteers')).status()).toBe(200)
      })

      await test.step('APP-FORMS-COUNTRY-005: without a readable database the door is shut and the server says so', async () => {
        await startServerWithSchema(festivalApp({ require: 'all', countries: { block: ['SE'] } }), {
          mode: 'spawn',
          env: { TRUSTED_PROXY_HOPS: '1', GEOIP_DATABASE: '/nonexistent/sovrium/country.mmdb' },
          freshDatabase: true,
        })
        await expectAnsweredAsUnknown(request, fromAddress(GEOIP_ADDRESSES.GB))
        expect(serverOutput()).toContain('GEOIP_DATABASE')
      })

      await test.step('APP-FORMS-EXPIRY-001: an expired contractor is answered as an unknown form', async () => {
        await startServerWithSchema(festivalApp(contractorAccess('2020-01-01')), {
          freshDatabase: true,
        })
        const contractor = await createAuthenticatedUser({
          email: 'jonas.berg@festival-crew.example',
          password: 'Lantern-Harbour-48!',
          name: 'Jonas Berg',
        })
        await executeQuery(`UPDATE auth."user" SET role = 'contractor' WHERE id = $1`, [
          contractor.user.id,
        ])
        await signOut()
        await signIn({ email: 'jonas.berg@festival-crew.example', password: 'Lantern-Harbour-48!' })
        await expectAnsweredAsUnknown(request, {})
        await signOut()
      })

      await test.step('APP-FORMS-EXPIRY-002: a member with no expiry still sends the form', async () => {
        await createAuthenticatedUser({
          email: 'ana.silva@festival-crew.example',
          password: 'Cobalt-Meadow-27!',
          name: 'Ana Silva',
        })
        await page.goto('/volunteer')
        await page.getByLabel('Full name').fill('Ana Silva')
        await page.getByRole('button', { name: 'Next' }).click()
        await page.getByRole('button', { name: 'Submit' }).click()
        await expect(page.getByText('Thank you, see you at the festival')).toBeVisible()
        expect(await storedNames(executeQuery)).toEqual(['Ana Silva'])
      })
    }
  )
})

// ── The gate, closed wherever an address cannot be read as a country ─────────
//
// The edges of the country gate and the role expiry: a form with a country rule is
// never placed in a page, an address the gate cannot read as a country keeps the door
// shut, a step of a gated form is never kept by a shared cache, and a date that names
// no day is refused when the config is read.

/** The country database the spec builds, behind one declared proxy. */
const behindOneProxy = () => ({
  mode: 'spawn' as const,
  env: { TRUSTED_PROXY_HOPS: '1', GEOIP_DATABASE: writeCountryDatabase() },
})

/** Whether the form answers `headers` as a form nothing declares. */
async function answeredAsUnknown(
  request: APIRequestContext,
  headers: Record<string, string>
): Promise<boolean> {
  const gated = await request.get('/forms/summer-volunteers', { headers })
  const nothing = await request.get('/forms/no-such-form', { headers })
  return (
    gated.status() === nothing.status() &&
    normalise(await gated.text(), 'summer-volunteers', '/volunteer') ===
      normalise(await nothing.text(), 'no-such-form', '/no-such-path')
  )
}

/** The volunteer form placed on the page itself, or in the footer of a card. */
const placedForm = { type: 'form' as const, formRef: 'summer-volunteers' }
const formInACardFooter = {
  type: 'card' as const,
  title: 'Volunteer this summer',
  children: [{ type: 'text' as const, content: 'A week on the festival, meals included' }],
  footer: [placedForm],
}

/** The festival with a page placing the volunteer form, gated by `access`. */
const festivalWithPage = (
  access: FormAccess,
  placement: typeof placedForm | typeof formInACardFooter = placedForm
) => ({
  ...festivalApp(access),
  pages: [
    {
      name: 'join-the-crew',
      path: '/join',
      meta: { lang: 'en-GB', title: 'Join the crew', description: 'Volunteer this summer' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Join the crew' },
        placement,
      ],
    },
  ],
})

test.describe('US-FORMS-ACCESS-COUNTRIES-AND-EXPIRY: a gate that stays shut when the country cannot be read', () => {
  test(
    'APP-FORMS-COUNTRY-007: a page placing a form that has a country rule with formRef is refused when the config is read, naming the page and the form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the festival's page placing the volunteer form, which blocks Sweden
      // WHEN: the config is read when the server starts
      // THEN: it is refused, naming the page and the form
      await expect(
        startServerWithSchema(festivalWithPage({ require: 'all', countries: { block: ['SE'] } }))
      ).rejects.toThrow(/^(?=[\s\S]*join-the-crew)(?=[\s\S]*summer-volunteers)[\s\S]*countr/)

      // GIVEN (control): the same page placing the form without a country rule
      await startServerWithSchema(festivalWithPage({ require: 'all' }))

      // THEN: it boots and draws the form in the page
      expect((await request.get('/join')).status()).toBe(200)
    }
  )

  test(
    "APP-FORMS-COUNTRY-013: a page placing a form that has a country rule in a card's footer is refused when the config is read, naming the page and the form",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN (control): the festival's page placing the volunteer form in a card's footer, with no country rule
      await startServerWithSchema(festivalWithPage({ require: 'all' }, formInACardFooter))

      // THEN: it boots and draws the form there
      await page.goto('/join')
      await expect(page.getByText('A week on the festival, meals included')).toBeVisible()
      await expect(page.locator('form')).toBeVisible()

      // WHEN: the same page is read with a country rule on the form
      // THEN: it is refused, naming the page and the form
      await expect(
        startServerWithSchema(
          festivalWithPage({ require: 'all', countries: { block: ['SE'] } }, formInACardFooter)
        )
      ).rejects.toThrow(/^(?=[\s\S]*join-the-crew)(?=[\s\S]*summer-volunteers)[\s\S]*countr/)
    }
  )

  test(
    'APP-FORMS-COUNTRY-008: an allow list naming XK, the code country databases give Kosovo, is accepted when the config is read, and its listed countries are admitted',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the volunteer form admitting France and Kosovo
      await startServerWithSchema(
        festivalApp({ require: 'all', countries: { allow: ['FR', 'XK'] } }),
        behindOneProxy()
      )

      // WHEN: a visitor from France sends her answer
      const french = await request.post('/api/forms/summer-volunteers/submissions', {
        headers: fromAddress(GEOIP_ADDRESSES.FR),
        data: { full_name: 'Camille Durand', availability: 'The first week of August' },
      })

      // THEN: it is accepted, and a visitor from the United Kingdom is still refused
      expect(french.status()).toBe(201)
      expect(await answeredAsUnknown(request, fromAddress(GEOIP_ADDRESSES.GB))).toBe(true)
    }
  )

  test(
    'APP-FORMS-COUNTRY-009: an IPv6 address carrying an IPv4 address is judged by the country of that IPv4 address',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the volunteer form blocks Sweden
      await startServerWithSchema(
        festivalApp({ require: 'all', countries: { block: ['SE'] } }),
        behindOneProxy()
      )

      // WHEN: a Swedish address arrives written as an IPv4-mapped IPv6 address
      // THEN: it is refused as the Swedish address is
      expect(await answeredAsUnknown(request, fromAddress(`::ffff:${GEOIP_ADDRESSES.SE}`))).toBe(
        true
      )

      // AND (control): a British address written the same way is admitted
      const british = await request.get('/forms/summer-volunteers', {
        headers: fromAddress(`::ffff:${GEOIP_ADDRESSES.GB}`),
      })
      expect(british.status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-COUNTRY-010: a client address that is not an IP address keeps a form with a block list shut, as a database that cannot be read does',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the volunteer form blocks Sweden
      await startServerWithSchema(
        festivalApp({ require: 'all', countries: { block: ['SE'] } }),
        behindOneProxy()
      )

      // WHEN: the proxy forwards a client address it could not determine
      // THEN: the form is answered as an unknown form
      expect(await answeredAsUnknown(request, fromAddress('unknown'))).toBe(true)

      // AND: a post from it stores nothing
      await request.post('/api/forms/summer-volunteers/submissions', {
        headers: fromAddress('unknown'),
        data: { full_name: 'Ingrid Lund', availability: 'Every weekend in July' },
      })
      expect(await storedNames(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-FORMS-COUNTRY-011: without TRUSTED_PROXY_HOPS, a request carrying a forwarding header finds a form with a block list shut, while a request without one is served',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the volunteer form blocks Sweden, on a server that declares no proxy
      await startServerWithSchema(festivalApp({ require: 'all', countries: { block: ['SE'] } }), {
        mode: 'spawn',
        env: { GEOIP_DATABASE: writeCountryDatabase() },
      })

      // WHEN: requests arrive through a proxy the operator did not declare
      // THEN: whichever header carries the address, the form is shut
      for (const header of ['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip']) {
        expect(await answeredAsUnknown(request, { [header]: GEOIP_ADDRESSES.GB }), header).toBe(
          true
        )
      }

      // AND (control): a request carrying no forwarding header is served
      expect((await request.get('/forms/summer-volunteers')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-COUNTRY-012: a step fragment of a form with a country rule is served private, no-store, as its page is',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the volunteer form blocks Sweden
      await startServerWithSchema(
        festivalApp({ require: 'all', countries: { block: ['SE'] } }),
        behindOneProxy()
      )

      // WHEN: a visitor from the United Kingdom reads the page and its first step
      const page = await request.get('/forms/summer-volunteers', {
        headers: fromAddress(GEOIP_ADDRESSES.GB),
      })
      const step = await request.get('/api/forms/summer-volunteers/steps/who', {
        headers: fromAddress(GEOIP_ADDRESSES.GB),
      })

      // THEN: both are served, and neither may be kept by a shared cache
      expect(page.status()).toBe(200)
      expect(page.headers()['cache-control']).toBe('private, no-store')
      expect(step.status()).toBe(200)
      expect(step.headers()['cache-control']).toBe('private, no-store')
    }
  )
})

test.describe('US-FORMS-ACCESS-COUNTRIES-AND-EXPIRY: an expiry date that names a day', () => {
  test(
    'APP-FORMS-EXPIRY-004: an expiry written as a date that does not exist, such as 2026-02-31, is refused when the config is read, naming the form, the role and the date',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the contractors' access ending on the 31st of February
      // WHEN: the config is read when the server starts
      // THEN: it is refused, naming the form, the role and the date
      await expect(
        startServerWithSchema(festivalApp(contractorAccess('2026-02-31')))
      ).rejects.toThrow(/summer-volunteers[\s\S]*contractor[\s\S]*2026-02-31/)

      // GIVEN (control): the last day of February
      await startServerWithSchema(festivalApp(contractorAccess('2026-02-28')))

      // THEN: it boots
      expect((await request.get('/forms/festival-news')).status()).toBe(200)
    }
  )
})
