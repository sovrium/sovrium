/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type IncomingHttpHeaders } from 'node:http'
import { expect, findSubmissionsByFormName, test } from '@/specs/fixtures'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import type { FormField } from '@/domain/models/app/forms'
import type { Locator, Page, Request } from '@playwright/test'

/**
 * E2E Tests for Address and Location Questions
 *
 * User Story: US-FORMS-ADDRESS-AND-LOCATION-QUESTIONS (DEC-1543 points 2 to 4)
 *
 * An address question asks its parts and stores one object; with
 * `address.autocomplete` and the operator's `GEOCODER_URL`, a search box
 * suggests addresses that THIS server asks the geocoder for, through the
 * outbound check, rate-limited, waiting 3 seconds at most, and answering every
 * failure with the same fixed words. A location question asks a latitude and
 * a longitude, read from the device on request.
 *
 * THE GEOCODER IS A STAND-IN, started by each spec on a loopback port: a
 * Nominatim-shaped `/search` answering two Paris addresses. It records every
 * request and every TCP CONNECTION, and the connection count is the oracle of
 * the outbound refusals: a refused lookup must not even open a socket to it,
 * which a message-only assertion could not tell from "connected and failed".
 * Each refusal is paired with a permitted twin in the same spec, so a zero
 * means refusal and not a broken stand-in.
 *
 * SERVER MODE. The file runs in-process; every boot that sets `GEOCODER_URL`
 * or the private-outbound list is spawned (`mode: 'spawn'`), since a module may
 * read those once per process. The harness's global setup sets
 * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`; the geocoder must ignore it, which
 * APP-FORMS-ADDRESS-009 pins by leaving it on.
 */

test.use({ serverMode: 'inprocess' })

// ── The stand-in geocoder ──────────────────────────────────────────────────

/** Two results in the shape of a Nominatim `format=jsonv2&addressdetails=1` answer. */
const PARIS_RESULTS = [
  {
    place_id: 101,
    lat: '48.8693',
    lon: '2.3315',
    display_name:
      '12, Rue de la Pantoufle Rêveuse, Paris 2e Arrondissement, Paris, Île-de-France, 75002, France',
    address: {
      house_number: '12',
      road: 'Rue de la Pantoufle Rêveuse',
      city: 'Paris',
      state: 'Île-de-France',
      postcode: '75002',
      country: 'France',
      country_code: 'fr',
    },
  },
  {
    place_id: 102,
    lat: '48.8606',
    lon: '2.3376',
    display_name:
      '1, Rue de la Pantoufle Rêveuse, Saint-Ouen-sur-Seine, Île-de-France, 93400, France',
    address: {
      house_number: '1',
      road: 'Rue de la Pantoufle Rêveuse',
      town: 'Saint-Ouen-sur-Seine',
      state: 'Île-de-France',
      postcode: '93400',
      country: 'France',
      country_code: 'fr',
    },
  },
]

interface RecordedLookup {
  readonly path: string
  readonly query: URLSearchParams
  readonly headers: IncomingHttpHeaders
}

type GeocoderBehaviour = 'answer' | 'slow' | 'error'

interface StandInGeocoder {
  readonly port: number
  /** `http://127.0.0.1:{port}/search`. */
  readonly searchUrl: string
  readonly lookups: RecordedLookup[]
  /** TCP connections opened to it, whether or not a request followed. */
  connections: () => number
  behave: (behaviour: GeocoderBehaviour) => void
  close: () => Promise<void>
}

/** Start the stand-in on a free loopback port. */
async function startStandInGeocoder(): Promise<StandInGeocoder> {
  const lookups: RecordedLookup[] = []
  const state = { connections: 0, behaviour: 'answer' as GeocoderBehaviour }
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://stand-in')
    lookups.push({ path: url.pathname, query: url.searchParams, headers: req.headers })
    if (state.behaviour === 'error') {
      res.writeHead(500, { 'Content-Type': 'text/plain' })
      res.end('nominatim exploded: database at 10.1.2.3:5432 refused the query')
      return
    }
    const answer = () => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(PARIS_RESULTS))
    }
    if (state.behaviour === 'slow') setTimeout(answer, 6000)
    else answer()
  })
  server.on('connection', () => {
    state.connections += 1
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    port,
    searchUrl: `http://127.0.0.1:${port}/search`,
    lookups,
    connections: () => state.connections,
    behave: (behaviour) => {
      state.behaviour = behaviour
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/** A spawned boot asking the stand-in, its loopback port listed as a private host. */
const listedGeocoder = (geocoder: StandInGeocoder, env: Readonly<Record<string, string>> = {}) => ({
  mode: 'spawn' as const,
  env: {
    GEOCODER_URL: geocoder.searchUrl,
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${geocoder.port}`,
    ...env,
  },
})

/**
 * Wait until the document holding `part`, a form inside a frame of another
 * site, has been drawn on the screen.
 *
 * The browser draws such a frame in a process of its own. Until its first
 * picture reaches the screen, a press at its place goes to the page around it:
 * the frame's document is loaded, its button bound and visible to a script, and
 * the click still lands on the `iframe` element. A person cannot press a button
 * they do not see yet; a test can, so it waits for the frame's own record of
 * its first drawn content.
 */
const expectFrameDrawn = (part: Locator): Promise<void> =>
  expect
    .poll(
      () =>
        part.evaluate(() => performance.getEntriesByName('first-contentful-paint', 'paint').length),
      { message: 'the frame never drew its form' }
    )
    .toBe(1)

// ── A shop's delivery request ──────────────────────────────────────────────

const deliveriesTable = {
  id: 1,
  name: 'deliveries',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'shipping_address', type: 'json' as const },
    { id: 3, name: 'drop_point', type: 'geolocation' as const },
    { id: 4, name: 'notes', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const shopLanguages = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
  ],
}

/** The delivery address, with suggestions narrowed to France. */
const shippingAddress: FormField = {
  kind: 'standalone',
  name: 'shipping_address',
  inputType: 'address',
  label: 'Delivery address',
  required: true,
  address: { autocomplete: true, countries: ['fr'] },
}

/** The shop app: a delivery request asking an address, a pickup request and a site visit. */
const shopApp = (
  name: string,
  delivery: readonly FormField[] = [
    { kind: 'table-field', column: 'email', label: 'Email', required: true },
    shippingAddress,
  ]
) => ({
  name,
  tables: [deliveriesTable],
  languages: shopLanguages,
  forms: [
    {
      id: 1,
      name: 'delivery-request',
      title: 'Where should we deliver?',
      submitTo: { table: 'deliveries' },
      fields: delivery,
      display: { submitLabel: 'Book the delivery' },
    },
    {
      id: 2,
      name: 'pickup-request',
      title: 'Where should we pick it up?',
      submitTo: { table: 'deliveries' },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        {
          kind: 'standalone' as const,
          name: 'shipping_address',
          inputType: 'address' as const,
          label: 'Pickup address',
        },
      ],
      display: { submitLabel: 'Book the pickup' },
    },
    {
      id: 3,
      name: 'site-visit',
      title: 'Report a site visit',
      submitTo: { table: 'deliveries' },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        {
          kind: 'standalone' as const,
          name: 'spot',
          inputType: 'location' as const,
          label: 'Spot',
        },
        { kind: 'table-field' as const, column: 'drop_point', label: 'Drop point' },
      ],
      display: { submitLabel: 'Send the report' },
    },
  ],
})

const DELIVERY_SUBMISSIONS = '/api/forms/delivery-request/submissions'
const SUGGESTIONS = '/api/forms/delivery-request/address-suggestions'

type FieldErrorsBody = {
  readonly error?: string
  readonly fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
}

/** Fill the parts of an address group named `label`. */
async function fillAddress(
  page: Page,
  label: string,
  parts: Readonly<Partial<Record<'Street' | 'City' | 'Postal code' | 'Country', string>>>
): Promise<void> {
  const group = page.getByRole('group', { name: label })
  for (const [part, value] of Object.entries(parts)) {
    await group.getByLabel(part, { exact: true }).fill(value)
  }
}

const UNAVAILABLE = {
  success: false,
  error: 'address_suggestions_unavailable',
  message: 'Address suggestions are unavailable.',
  code: 'SERVICE_UNAVAILABLE',
}

test.describe('US-FORMS-ADDRESS-AND-LOCATION-QUESTIONS: address and location questions', () => {
  test(
    'APP-FORMS-ADDRESS-001: an address question is a group of six named parts with their autofill hints, stores the parts filled in as one object into a json column, asks only the parts listed, and reads Rue, Ville, Pays in French',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the delivery request, asking the address without suggestions,
      // and a pickup form whose address asks three parts only
      await startServerWithSchema({
        ...shopApp('shop-address', [
          { kind: 'table-field', column: 'email', label: 'Email', required: true },
          { ...shippingAddress, address: {} },
        ]),
      })

      // WHEN: a customer opens it
      await page.goto('/forms/delivery-request')

      // THEN: the address is a group named by its label, holding six parts with their hints
      const group = page.getByRole('group', { name: 'Delivery address' })
      const hints = [
        ['Street', 'address-line1'],
        ['Address line 2', 'address-line2'],
        ['City', 'address-level2'],
        ['Region', 'address-level1'],
        ['Postal code', 'postal-code'],
        ['Country', 'country-name'],
      ] as const
      for (const [part, hint] of hints) {
        await expect(group.getByLabel(part, { exact: true })).toHaveAttribute('autocomplete', hint)
      }

      // WHEN: she fills four parts, leaves the second line and the region empty, and sends
      await page.getByLabel('Email').fill('claire.moreau@example.org')
      await fillAddress(page, 'Delivery address', {
        Street: '12 Rue de la Pantoufle Rêveuse',
        City: 'Paris',
        'Postal code': '75002',
        Country: 'France',
      })
      await page.getByRole('button', { name: 'Book the delivery' }).click()

      // THEN: the json column holds one object, the empty parts left out
      await expect
        .poll(async () => (await executeQuery('SELECT shipping_address FROM deliveries')).rows)
        .toEqual([
          {
            shipping_address: {
              street: '12 Rue de la Pantoufle Rêveuse',
              city: 'Paris',
              postalCode: '75002',
              country: 'France',
            },
          },
        ])

      // WHEN: the pickup form asks the street, the city and the postal code only
      await startServerWithSchema(
        {
          ...shopApp('shop-address-parts'),
          forms: [
            {
              id: 1,
              name: 'pickup-request',
              title: 'Where should we pick it up?',
              submitTo: { table: 'deliveries' },
              fields: [
                {
                  kind: 'standalone' as const,
                  name: 'shipping_address',
                  inputType: 'address' as const,
                  label: 'Pickup address',
                  address: { parts: ['postalCode', 'street', 'city'] as const },
                },
              ],
            },
          ],
        },
        { freshDatabase: true }
      )
      await page.goto('/forms/pickup-request')

      // THEN: it draws those three, in the address's own order, and no other
      const pickup = page.getByRole('group', { name: 'Pickup address' })
      await expect(pickup.getByRole('textbox')).toHaveCount(3)
      const names = await pickup
        .getByRole('textbox')
        .evaluateAll((boxes) => boxes.map((box) => box.getAttribute('autocomplete')))
      expect(names).toEqual(['address-line1', 'address-level2', 'postal-code'])

      // AND: a French page names the parts in French
      await page.goto('/forms/pickup-request?lang=fr')
      await expect(pickup.getByLabel('Rue', { exact: true })).toBeVisible()
      await expect(pickup.getByLabel('Ville', { exact: true })).toBeVisible()
      await expect(pickup.getByLabel('Code postal', { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-ADDRESS-002: a required address without its city is refused in the page and from a JSON client with « Delivery address: enter the city », and a part over 200 characters or a key that is not a part is refused, nothing stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the delivery request, its address required, without suggestions
      await startServerWithSchema(
        shopApp('shop-required', [
          { kind: 'table-field', column: 'email', label: 'Email', required: true },
          { ...shippingAddress, address: {} },
        ])
      )

      // WHEN: a customer leaves the city empty and sends
      await page.goto('/forms/delivery-request')
      await page.getByLabel('Email').fill('claire.moreau@example.org')
      await fillAddress(page, 'Delivery address', {
        Street: '12 Rue de la Pantoufle Rêveuse',
        'Postal code': '75002',
        Country: 'France',
      })
      await page.getByRole('button', { name: 'Book the delivery' }).click()

      // THEN: the page names the question and the part
      await expect(page.getByText('Delivery address: enter the city')).toBeVisible()

      // WHEN: a script posts the same address without its city
      const withoutCity = await request.post(DELIVERY_SUBMISSIONS, {
        data: {
          email: 'paul.renard@example.org',
          shipping_address: {
            street: '12 Rue de la Pantoufle Rêveuse',
            postalCode: '75002',
            country: 'France',
          },
        },
      })

      // THEN: it is refused with the same sentence
      expect(withoutCity.status()).toBe(400)
      expect(((await withoutCity.json()) as FieldErrorsBody).fieldErrors).toEqual([
        { name: 'shipping_address', message: 'Delivery address: enter the city' },
      ])

      // WHEN: a script posts a 201-character street, then a part the address does not have
      const tooLong = await request.post(DELIVERY_SUBMISSIONS, {
        data: {
          email: 'paul.renard@example.org',
          shipping_address: {
            street: 'R'.repeat(201),
            city: 'Paris',
            postalCode: '75002',
            country: 'France',
          },
        },
      })
      const unknownPart = await request.post(DELIVERY_SUBMISSIONS, {
        data: {
          email: 'paul.renard@example.org',
          shipping_address: {
            street: '12 Rue de la Pantoufle Rêveuse',
            city: 'Paris',
            postalCode: '75002',
            country: 'France',
            county: 'Seine',
          },
        },
      })

      // THEN: both are refused, naming the question
      for (const refused of [tooLong, unknownPart]) {
        expect(refused.status()).toBe(400)
        const body = (await refused.json()) as FieldErrorsBody
        expect(body.fieldErrors?.map((error) => error.name)).toEqual(['shipping_address'])
      }

      // AND: nothing was stored
      expect((await executeQuery('SELECT count(*)::int AS n FROM deliveries')).rows).toEqual([
        { n: 0 },
      ])
    }
  )

  test(
    'APP-FORMS-ADDRESS-003: without JavaScript an address is posted and stored, a refused post draws each part again as posted, and the review step reads it on one line',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser, executeQuery }) => {
      // GIVEN: the delivery request, and the same question in two steps with a review
      const app = shopApp('shop-no-script', [
        { kind: 'table-field', column: 'email', label: 'Email', required: true },
        { ...shippingAddress, address: {} },
      ])
      await startServerWithSchema({
        ...app,
        forms: [
          ...app.forms,
          {
            id: 4,
            name: 'delivery-review',
            title: 'Delivery, step by step',
            submitTo: { table: 'deliveries' },
            layout: 'multi-step' as const,
            review: { enabled: true },
            steps: [
              { id: 'who', title: 'Who', fields: ['email'] },
              { id: 'where', title: 'Where', fields: ['shipping_address'] },
            ],
            fields: [
              { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
              { ...shippingAddress, address: {} },
            ],
          },
        ],
      })
      await page.goto('/forms/delivery-request')

      // WHEN: a customer whose browser runs no script sends the address without its city
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/forms/delivery-request')
      await still.getByLabel('Email').fill('claire.moreau@example.org')
      await fillAddress(still, 'Delivery address', {
        Street: '12 Rue de la Pantoufle Rêveuse',
        'Postal code': '75002',
        Country: 'France',
      })
      await still.getByRole('button', { name: 'Book the delivery' }).click()

      // THEN: the page is drawn again with the reason and every part as posted
      await expect(still.getByText('Delivery address: enter the city')).toBeVisible()
      const group = still.getByRole('group', { name: 'Delivery address' })
      await expect(group.getByLabel('Street', { exact: true })).toHaveValue(
        '12 Rue de la Pantoufle Rêveuse'
      )
      await expect(group.getByLabel('Postal code', { exact: true })).toHaveValue('75002')
      await expect(group.getByLabel('Country', { exact: true })).toHaveValue('France')

      // WHEN: she adds the city and sends again
      await group.getByLabel('City', { exact: true }).fill('Paris')
      await still.getByRole('button', { name: 'Book the delivery' }).click()

      // THEN: the address is stored whole
      await expect
        .poll(async () => (await executeQuery('SELECT shipping_address FROM deliveries')).rows)
        .toEqual([
          {
            shipping_address: {
              street: '12 Rue de la Pantoufle Rêveuse',
              city: 'Paris',
              postalCode: '75002',
              country: 'France',
            },
          },
        ])
      await noScript.close()

      // WHEN: a customer with JavaScript walks the two steps and asks to review them
      await page.goto('/forms/delivery-review')
      await page.getByLabel('Email').fill('paul.renard@example.org')
      await page.getByRole('button', { name: 'Next' }).click()
      await fillAddress(page, 'Delivery address', {
        Street: '12 Rue de la Pantoufle Rêveuse',
        City: 'Paris',
        'Postal code': '75002',
        Country: 'France',
      })
      await page.getByRole('button', { name: 'Review answers' }).click()

      // THEN: the review reads the address on one line
      await expect(
        page.getByText('12 Rue de la Pantoufle Rêveuse, 75002 Paris, France', { exact: true })
      ).toBeVisible()
    }
  )

  test(
    'APP-FORMS-ADDRESS-004: a location question fills Latitude and Longitude from the device and stores them with the accuracy, a refused reading says it could not be read and typed coordinates are stored, and a latitude of 91 is refused',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser, request, executeQuery }) => {
      // GIVEN: the site visit report, asking the spot
      await startServerWithSchema(shopApp('shop-location'))
      await page.goto('/forms/site-visit')
      const origin = new URL(page.url()).origin

      // WHEN: an inspector whose device is at the Paris town hall uses her location
      const located = await browser.newContext({
        baseURL: origin,
        geolocation: { latitude: 48.8566, longitude: 2.3522, accuracy: 20 },
        permissions: ['geolocation'],
      })
      const inspector = await located.newPage()
      await inspector.goto('/forms/site-visit')
      const spot = inspector.getByRole('group', { name: 'Spot' })
      await spot.getByRole('button', { name: 'Use my location' }).click()

      // THEN: both boxes are filled from the device
      await expect(spot.getByLabel('Latitude', { exact: true })).toHaveValue('48.8566')
      await expect(spot.getByLabel('Longitude', { exact: true })).toHaveValue('2.3522')

      // WHEN: she sends the report
      await inspector.getByLabel('Email').fill('ines.laurent@example.org')
      await inspector.getByRole('button', { name: 'Send the report' }).click()

      // THEN: the spot is stored with the accuracy
      await expect
        .poll(async () => {
          const [latest] = await findSubmissionsByFormName(executeQuery, 'site-visit')
          return latest?.data?.['spot']
        })
        .toEqual({ latitude: 48.8566, longitude: 2.3522, accuracy: 20 })
      await located.close()

      // WHEN: an inspector whose browser refuses the location presses the button
      const refusing = await browser.newContext({ baseURL: origin, permissions: [] })
      const other = await refusing.newPage()
      await other.goto('/forms/site-visit')
      const otherSpot = other.getByRole('group', { name: 'Spot' })
      await otherSpot.getByRole('button', { name: 'Use my location' }).click()

      // THEN: she is told, and types the coordinates herself
      await expect(other.getByRole('status')).toContainText(
        'Your location could not be read. Enter it below.'
      )
      await otherSpot.getByLabel('Latitude', { exact: true }).fill('45.764')
      await otherSpot.getByLabel('Longitude', { exact: true }).fill('4.8357')
      await other.getByLabel('Email').fill('paul.renard@example.org')
      await other.getByRole('button', { name: 'Send the report' }).click()

      // THEN: the typed spot is stored, without an accuracy
      await expect
        .poll(async () => {
          const [latest] = await findSubmissionsByFormName(executeQuery, 'site-visit')
          return latest?.data?.['spot']
        })
        .toEqual({ latitude: 45.764, longitude: 4.8357 })
      await refusing.close()

      // WHEN: a script posts a latitude of 91
      const offTheGlobe = await request.post('/api/forms/site-visit/submissions', {
        data: { email: 'paul.renard@example.org', spot: { latitude: 91, longitude: 2.35 } },
      })

      // THEN: it is refused, naming the question
      expect(offTheGlobe.status()).toBe(400)
      expect(((await offTheGlobe.json()) as FieldErrorsBody).fieldErrors).toEqual([
        {
          name: 'spot',
          message: 'Spot must be a latitude from -90 to 90 and a longitude from -180 to 180',
        },
      ])
    }
  )

  test(
    'APP-FORMS-ADDRESS-005: a table field bound to a geolocation column is a location question writing the point, and the page of a form asking a location allows geolocation to itself while another form keeps it denied',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser, executeQuery }) => {
      // GIVEN: the site visit report, whose drop point is a geolocation column
      await startServerWithSchema(shopApp('shop-drop-point'))

      // WHEN: its page is served
      const visit = await page.goto('/forms/site-visit')

      // THEN: it allows the browser's location to itself
      expect(visit?.headers()['permissions-policy']).toContain('geolocation=(self)')

      // AND (control): a form asking no location keeps it denied
      const delivery = await page.goto('/forms/delivery-request')
      expect(delivery?.headers()['permissions-policy']).toContain('geolocation=()')

      // WHEN: an inspector at the Lyon town hall fills the drop point from her device
      const located = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        geolocation: { latitude: 45.7676, longitude: 4.8344 },
        permissions: ['geolocation'],
      })
      const inspector = await located.newPage()
      await inspector.goto('/forms/site-visit')
      const drop = inspector.getByRole('group', { name: 'Drop point' })
      await drop.getByRole('button', { name: 'Use my location' }).click()
      await expect(drop.getByLabel('Latitude', { exact: true })).toHaveValue('45.7676')
      await inspector.getByLabel('Email').fill('ines.laurent@example.org')
      await inspector.getByRole('button', { name: 'Send the report' }).click()

      // THEN: the geolocation column holds the point
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                'SELECT drop_point[0] AS lat, drop_point[1] AS lng FROM deliveries'
              )
            ).rows
        )
        .toEqual([{ lat: 45.7676, lng: 4.8344 }])
      await located.close()
    }
  )

  test(
    'APP-FORMS-ADDRESS-006: a server whose GEOCODER_URL is http on another machine, or carries a password, refuses to start with its sentence, the password never printed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the shop, its geocoder on another machine over plain http
      // WHEN: the server starts
      const plainHttp = await bootRefusal(
        startServerWithSchema(shopApp('shop-geocoder-http'), {
          mode: 'spawn',
          env: { GEOCODER_URL: 'http://geo.example.com/search' },
        })
      )

      // THEN: it refuses, quoting the address
      expect(plainHttp).toContain(
        'GEOCODER_URL must be an https:// address, or an http:// address on this machine (localhost, 127.0.0.1 or [::1]), with no query or fragment; got "http://geo.example.com/search"'
      )

      // GIVEN: the geocoder named with a user name and a password
      const credentialed = await bootRefusal(
        startServerWithSchema(shopApp('shop-geocoder-password'), {
          mode: 'spawn',
          env: { GEOCODER_URL: 'https://shop:Geo-Secret-77@geo.example.com/search' },
        })
      )

      // THEN: it refuses without printing them
      expect(credentialed).toContain('GEOCODER_URL must not carry a user name or a password')
      expect(credentialed).not.toContain('Geo-Secret-77')

      // GIVEN (control): the geocoder over https
      // WHEN / THEN: the server starts
      await startServerWithSchema(shopApp('shop-geocoder-https'), {
        mode: 'spawn',
        env: { GEOCODER_URL: 'https://geo.example.com/search' },
      })
    }
  )

  test(
    'APP-FORMS-ADDRESS-007: the suggestions route answers the geocoder results mapped to the parts, refuses a two-character query with 400 and a form asking no suggestions with 404, and the geocoder receives the typed text and the form settings and nothing of the caller',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      const geocoder = await startStandInGeocoder()
      try {
        // GIVEN: the shop asking the stand-in geocoder
        await startServerWithSchema(shopApp('shop-route'), listedGeocoder(geocoder))

        // WHEN: a caller carrying a cookie, a forwarded address, a trace header,
        // a referrer and its own user agent asks for suggestions
        const answer = await request.get(
          `${SUGGESTIONS}?q=${encodeURIComponent('12 rue de la p')}`,
          {
            headers: {
              Cookie: 'shop_basket=basket-9f3c2a',
              'X-Forwarded-For': '203.0.113.77',
              traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
              Referer: 'https://shop.example.org/checkout',
              'User-Agent': 'ClaireBrowser/7.1',
              'Accept-Language': 'de-DE',
            },
          }
        )

        // THEN: the two results come back mapped to the address parts
        expect(answer.status()).toBe(200)
        expect(await answer.json()).toEqual({
          suggestions: [
            {
              label:
                '12, Rue de la Pantoufle Rêveuse, Paris 2e Arrondissement, Paris, Île-de-France, 75002, France',
              street: '12 Rue de la Pantoufle Rêveuse',
              city: 'Paris',
              region: 'Île-de-France',
              postalCode: '75002',
              country: 'France',
              latitude: 48.8693,
              longitude: 2.3315,
            },
            {
              label:
                '1, Rue de la Pantoufle Rêveuse, Saint-Ouen-sur-Seine, Île-de-France, 93400, France',
              street: '1 Rue de la Pantoufle Rêveuse',
              city: 'Saint-Ouen-sur-Seine',
              region: 'Île-de-France',
              postalCode: '93400',
              country: 'France',
              latitude: 48.8606,
              longitude: 2.3376,
            },
          ],
        })

        // AND: the geocoder was asked once, with the typed text and the form's settings only
        expect(geocoder.lookups).toHaveLength(1)
        const [lookup] = geocoder.lookups
        expect(lookup?.path).toBe('/search')
        expect(Object.fromEntries(lookup?.query ?? [])).toEqual({
          q: '12 rue de la p',
          format: 'jsonv2',
          addressdetails: '1',
          limit: '5',
          'accept-language': 'en',
          countrycodes: 'fr',
        })

        // AND: nothing of the caller reached it
        const sent = JSON.stringify(lookup?.headers ?? {})
        for (const trace of [
          'basket-9f3c2a',
          '203.0.113.77',
          '4bf92f3577b34da6a3ce929d0e0e4736',
          'shop.example.org',
          'ClaireBrowser',
          'de-DE',
        ]) {
          expect(sent).not.toContain(trace)
        }
        expect(lookup?.headers['cookie']).toBeUndefined()
        expect(lookup?.headers['user-agent']).toBe('Sovrium')

        // WHEN: a caller asks with two characters
        const short = await request.get(`${SUGGESTIONS}?q=12`)

        // THEN: it is refused and the geocoder is not asked
        expect(short.status()).toBe(400)

        // WHEN: a caller asks the pickup form, whose address asks no suggestions
        const pickup = await request.get(
          '/api/forms/pickup-request/address-suggestions?q=12%20rue%20de%20la%20p'
        )

        // THEN: it answers 404 and the geocoder is not asked
        expect(pickup.status()).toBe(404)
        expect(geocoder.lookups).toHaveLength(1)
      } finally {
        await geocoder.close()
      }
    }
  )

  test(
    'APP-FORMS-ADDRESS-008: from one address, the 31st lookup within a minute on one form is answered 429 with Retry-After and the geocoder is not asked again, while another form still answers',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      const geocoder = await startStandInGeocoder()
      try {
        // GIVEN: the shop asking the stand-in, and a second form asking suggestions
        const app = shopApp('shop-rate')
        await startServerWithSchema(
          {
            ...app,
            forms: [
              ...app.forms,
              {
                id: 4,
                name: 'return-request',
                title: 'Where should we collect the return?',
                submitTo: { table: 'deliveries' },
                fields: [{ ...shippingAddress, label: 'Return address' }],
              },
            ],
          },
          listedGeocoder(geocoder)
        )

        // WHEN: one caller asks thirty times in a row
        const statuses: number[] = []
        for (let typed = 0; typed < 30; typed += 1) {
          const answer = await request.get(`${SUGGESTIONS}?q=rue%20de%20la%20pantoufle%20${typed}`)
          statuses.push(answer.status())
        }

        // THEN: every lookup is answered
        expect(statuses.every((status) => status === 200)).toBe(true)

        // WHEN: it asks a thirty-first time
        const flood = await request.get(`${SUGGESTIONS}?q=rue%20de%20la%20pantoufle%2030`)

        // THEN: it is refused with a delay to wait, and the geocoder saw thirty
        expect(flood.status()).toBe(429)
        expect(Number(flood.headers()['retry-after'])).toBeGreaterThan(0)
        expect(geocoder.lookups).toHaveLength(30)

        // AND: the return form keeps its own count
        const otherForm = await request.get(
          '/api/forms/return-request/address-suggestions?q=rue%20de%20la%20pantoufle'
        )
        expect(otherForm.status()).toBe(200)
      } finally {
        await geocoder.close()
      }
    }
  )

  test(
    'APP-FORMS-ADDRESS-009: a geocoder on an unlisted loopback address, or on a name resolving to a private address, is never contacted even with private outbound allowed, and the route answers 503 naming neither host nor port',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      const geocoder = await startStandInGeocoder()
      try {
        // GIVEN (control): the stand-in on loopback, listed as a private host
        await startServerWithSchema(shopApp('shop-guard-listed'), listedGeocoder(geocoder))

        // WHEN / THEN: a lookup reaches it
        expect((await request.get(`${SUGGESTIONS}?q=rue%20de%20la%20pantoufle`)).status()).toBe(200)
        const reached = geocoder.connections()
        expect(reached).toBeGreaterThan(0)

        // GIVEN: the same address, not listed, with every private address allowed otherwise
        await startServerWithSchema(shopApp('shop-guard-loopback'), {
          mode: 'spawn',
          env: { GEOCODER_URL: geocoder.searchUrl, SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
        })

        // WHEN: a lookup is asked
        const loopback = await request.get(`${SUGGESTIONS}?q=rue%20de%20la%20pantoufle`)

        // THEN: the stand-in is never contacted and the answer names nothing
        expect(loopback.status()).toBe(503)
        expect(await loopback.json()).toEqual(UNAVAILABLE)
        expect(geocoder.connections()).toBe(reached)

        // GIVEN: a name that resolves to the stand-in's loopback address
        await startServerWithSchema(shopApp('shop-guard-name'), {
          mode: 'spawn',
          env: {
            GEOCODER_URL: `https://geo-sidecar.test:${geocoder.port}/search`,
            SOVRIUM_TEST_RESOLVE_HOST: 'geo-sidecar.test=127.0.0.1',
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
          },
        })

        // WHEN: a lookup is asked
        const named = await request.get(`${SUGGESTIONS}?q=rue%20de%20la%20pantoufle`)

        // THEN: the stand-in is never contacted, and neither host nor port is named
        expect(named.status()).toBe(503)
        const body = await named.text()
        expect(JSON.parse(body)).toEqual(UNAVAILABLE)
        expect(body).not.toContain('geo-sidecar')
        expect(body).not.toContain(String(geocoder.port))
        expect(geocoder.connections()).toBe(reached)
      } finally {
        await geocoder.close()
      }
    }
  )

  test(
    'APP-FORMS-ADDRESS-010: a geocoder slower than 3 seconds, or answering an error in its own words, is answered 503 with the same fixed words in under 4 seconds, carrying nothing of its answer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      const geocoder = await startStandInGeocoder()
      try {
        // GIVEN: the shop asking the stand-in, which now takes six seconds
        await startServerWithSchema(shopApp('shop-slow'), listedGeocoder(geocoder))
        geocoder.behave('slow')

        // WHEN: a lookup is asked
        const started = Date.now()
        const slow = await request.get(`${SUGGESTIONS}?q=rue%20de%20la%20pantoufle`, {
          timeout: 15_000,
        })
        const waited = Date.now() - started

        // THEN: it is answered 503 with the fixed words, well before the geocoder
        expect(slow.status()).toBe(503)
        expect(await slow.json()).toEqual(UNAVAILABLE)
        expect(waited).toBeLessThan(4000)
        expect(geocoder.lookups).toHaveLength(1)

        // WHEN: the stand-in answers an error in its own words
        geocoder.behave('error')
        const failing = await request.get(`${SUGGESTIONS}?q=rue%20de%20la%20pantoufle%20bis`)

        // THEN: the same fixed words, nothing of the geocoder's
        expect(failing.status()).toBe(503)
        const body = await failing.text()
        expect(JSON.parse(body)).toEqual(UNAVAILABLE)
        expect(body).not.toContain('nominatim')
        expect(body).not.toContain('10.1.2.3')
        expect(body).not.toContain('500')
      } finally {
        await geocoder.close()
      }
    }
  )

  test(
    'APP-FORMS-ADDRESS-011: typing three characters lists the geocoder suggestions, a keyboard pick fills the parts, which stay editable, and the stored answer carries its coordinates',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      const geocoder = await startStandInGeocoder()
      try {
        // GIVEN: the delivery request asking the stand-in, narrowed to France
        await startServerWithSchema(shopApp('shop-suggest'), listedGeocoder(geocoder))

        // WHEN: a customer types into the search box
        await page.goto('/forms/delivery-request')
        const search = page.getByRole('combobox', { name: 'Search for an address' })
        await search.pressSequentially('12 rue de la p')

        // THEN: the suggestions are listed
        const listbox = page.getByRole('listbox')
        await expect(listbox.getByRole('option')).toHaveCount(2)
        await expect(listbox.getByRole('option').first()).toContainText(
          '12, Rue de la Pantoufle Rêveuse'
        )

        // WHEN: she picks the first one with the keyboard
        await search.press('ArrowDown')
        await search.press('Enter')

        // THEN: the parts are filled
        const group = page.getByRole('group', { name: 'Delivery address' })
        await expect(group.getByLabel('Street', { exact: true })).toHaveValue(
          '12 Rue de la Pantoufle Rêveuse'
        )
        await expect(group.getByLabel('City', { exact: true })).toHaveValue('Paris')
        await expect(group.getByLabel('Postal code', { exact: true })).toHaveValue('75002')

        // AND: they stay editable
        await group.getByLabel('Address line 2', { exact: true }).fill('Bâtiment B, 3e étage')

        // WHEN: she sends the request
        await page.getByLabel('Email').fill('claire.moreau@example.org')
        await page.getByRole('button', { name: 'Book the delivery' }).click()

        // THEN: the address is stored with the suggestion's coordinates
        await expect
          .poll(async () => (await executeQuery('SELECT shipping_address FROM deliveries')).rows)
          .toEqual([
            {
              shipping_address: {
                street: '12 Rue de la Pantoufle Rêveuse',
                line2: 'Bâtiment B, 3e étage',
                city: 'Paris',
                region: 'Île-de-France',
                postalCode: '75002',
                country: 'France',
                latitude: 48.8693,
                longitude: 2.3315,
              },
            },
          ])

        // AND: every lookup asked France only
        expect(geocoder.lookups.length).toBeGreaterThan(0)
        expect(geocoder.lookups.every((lookup) => lookup.query.get('countrycodes') === 'fr')).toBe(
          true
        )
      } finally {
        await geocoder.close()
      }
    }
  )

  test(
    'APP-FORMS-ADDRESS-012: when the geocoder cannot answer, the respondent reads « Address suggestions are unavailable. Enter the address below. », types the parts and sends, and the address is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      const geocoder = await startStandInGeocoder()
      try {
        // GIVEN: the delivery request, its geocoder answering errors
        await startServerWithSchema(shopApp('shop-unavailable'), listedGeocoder(geocoder))
        geocoder.behave('error')

        // WHEN: a customer types into the search box
        await page.goto('/forms/delivery-request')
        await page
          .getByRole('combobox', { name: 'Search for an address' })
          .pressSequentially('12 rue de la p')

        // THEN: she is told, politely, to type the address
        await expect(page.getByRole('status')).toContainText(
          'Address suggestions are unavailable. Enter the address below.'
        )

        // WHEN: she types the parts and sends
        await page.getByLabel('Email').fill('claire.moreau@example.org')
        await fillAddress(page, 'Delivery address', {
          Street: '12 Rue de la Pantoufle Rêveuse',
          City: 'Paris',
          'Postal code': '75002',
          Country: 'France',
        })
        await page.getByRole('button', { name: 'Book the delivery' }).click()

        // THEN: the address is stored, without coordinates
        await expect
          .poll(async () => (await executeQuery('SELECT shipping_address FROM deliveries')).rows)
          .toEqual([
            {
              shipping_address: {
                street: '12 Rue de la Pantoufle Rêveuse',
                city: 'Paris',
                postalCode: '75002',
                country: 'France',
              },
            },
          ])
      } finally {
        await geocoder.close()
      }
    }
  )

  test(
    'APP-FORMS-ADDRESS-013: without GEOCODER_URL an address asking suggestions draws no search box and the route answers 404; with it, the search box code is loaded only on a page whose form asks for suggestions',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: the shop, its operator having set no geocoder
      await startServerWithSchema(shopApp('shop-no-geocoder'), {
        mode: 'spawn',
        env: { GEOCODER_URL: '' },
      })

      // WHEN: a customer opens the delivery request
      await page.goto('/forms/delivery-request')

      // THEN: the parts are drawn, with no search box
      await expect(
        page.getByRole('group', { name: 'Delivery address' }).getByLabel('Street', { exact: true })
      ).toBeVisible()
      await expect(page.getByRole('combobox', { name: 'Search for an address' })).toHaveCount(0)

      // AND: the route answers 404
      expect((await request.get(`${SUGGESTIONS}?q=rue%20de%20la%20pantoufle`)).status()).toBe(404)

      const geocoder = await startStandInGeocoder()
      try {
        // GIVEN: the shop asking the stand-in
        await startServerWithSchema(shopApp('shop-lazy'), listedGeocoder(geocoder))
        const suggestingScripts = new Set<string>()
        const scriptsOf = async (path: string): Promise<ReadonlySet<string>> => {
          const scripts = new Set<string>()
          const record = (sent: Request) => {
            if (sent.resourceType() === 'script') scripts.add(new URL(sent.url()).pathname)
          }
          page.on('request', record)
          await page.goto(path)
          await expect(
            page.getByRole('group').first().getByLabel('Street', { exact: true })
          ).toBeVisible()
          await page.waitForLoadState('load')
          page.off('request', record)
          return scripts
        }

        // WHEN: a customer opens the pickup form, whose address asks no suggestions,
        // then the delivery request, whose address does
        const plain = await scriptsOf('/forms/pickup-request')
        page.on('request', (sent) => {
          if (sent.resourceType() === 'script') suggestingScripts.add(new URL(sent.url()).pathname)
        })
        await page.goto('/forms/delivery-request')

        // THEN: the delivery page draws the search box, its code loaded once drawn
        await expect(page.getByRole('combobox', { name: 'Search for an address' })).toBeVisible()
        const suggesting: ReadonlySet<string> = suggestingScripts

        // AND: it loaded code the pickup page never loaded
        const onlyWhereAsked = [...suggesting].filter((script) => !plain.has(script))
        expect(onlyWhereAsked.length).toBeGreaterThan(0)
      } finally {
        await geocoder.close()
      }
    }
  )

  test(
    'APP-FORMS-ADDRESS-014: address on a question that is not an address, countries without autocomplete, and an address or a location mapped into a column of another type are refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      const email: FormField = {
        kind: 'table-field',
        column: 'email',
        label: 'Email',
        required: true,
      }

      // GIVEN: a short text question carrying address settings
      // WHEN / THEN: the config is refused
      await expect(
        startServerWithSchema(
          shopApp('shop-address-on-text', [
            email,
            {
              kind: 'standalone',
              name: 'landmark',
              inputType: 'short-text',
              label: 'Landmark',
              address: { autocomplete: true },
            },
          ])
        )
      ).rejects.toThrow(
        "Form 'delivery-request': question 'landmark' sets address, which only an address question takes"
      )

      // GIVEN: countries named without suggestions
      await expect(
        startServerWithSchema(
          shopApp('shop-countries-alone', [
            email,
            { ...shippingAddress, address: { countries: ['fr'] } },
          ])
        )
      ).rejects.toThrow(
        "Form 'delivery-request': question 'shipping_address' sets address.countries without address.autocomplete"
      )

      // GIVEN: the address written into the notes, a text column
      const intoNotes = shopApp('shop-address-into-text')
      await expect(
        startServerWithSchema({
          ...intoNotes,
          forms: intoNotes.forms.map((form) =>
            form.name === 'delivery-request'
              ? {
                  ...form,
                  submitTo: { table: 'deliveries', mapping: { shipping_address: 'notes' } },
                }
              : form
          ),
        })
      ).rejects.toThrow(
        "Form 'delivery-request': question 'shipping_address' is an address, which submitTo.mapping can write only into a json column; 'notes' is single-line-text"
      )

      // GIVEN: the spot written into the notes
      const spotIntoNotes = shopApp('shop-location-into-text')
      await expect(
        startServerWithSchema({
          ...spotIntoNotes,
          forms: spotIntoNotes.forms.map((form) =>
            form.name === 'site-visit'
              ? { ...form, submitTo: { table: 'deliveries', mapping: { spot: 'notes' } } }
              : form
          ),
        })
      ).rejects.toThrow(
        "Form 'site-visit': question 'spot' is a location, which submitTo.mapping can write only into a geolocation column; 'notes' is single-line-text"
      )

      // GIVEN (control): the shop as declared
      // WHEN / THEN: it starts
      await startServerWithSchema(shopApp('shop-declared'))
    }
  )

  test(
    'APP-FORMS-ADDRESS-015: a page placing a form that asks a location allows geolocation to itself, and the frame the launcher opens on another site delegates it, so « Use my location » fills the spot in both',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: the shop, its site visit report open to the launcher from the
      // partner's site and placed on the shop's visit page, its delivery
      // request placed on the order page
      const partnerOrigin = 'http://127.0.0.1:4798'
      const app = shopApp('shop-placed-location')
      const { url } = await startServerWithSchema(
        {
          ...app,
          forms: app.forms.map((form) =>
            form.name === 'site-visit' ? { ...form, embed: { enabled: true } } : form
          ),
          pages: [
            {
              name: 'visit',
              path: '/visit',
              components: [{ type: 'form' as const, formRef: 'site-visit' }],
            },
            {
              name: 'order',
              path: '/order',
              components: [{ type: 'form' as const, formRef: 'delivery-request' }],
            },
          ],
        },
        { mode: 'spawn', env: { SOVRIUM_FORM_EMBED_ORIGINS: partnerOrigin } }
      )

      // WHEN: the visit page is served
      const visit = await page.goto('/visit')

      // THEN: it allows the browser's location to itself
      expect(visit?.headers()['permissions-policy']).toContain('geolocation=(self)')

      // AND (control): the order page, whose form asks no location, keeps it denied
      const order = await page.goto('/order')
      expect(order?.headers()['permissions-policy']).toContain('geolocation=()')

      // WHEN: an inspector at the Bordeaux town hall uses her location on the visit page
      const located = await browser.newContext({
        baseURL: url,
        geolocation: { latitude: 44.8378, longitude: -0.5792 },
        permissions: ['geolocation'],
      })
      const inspector = await located.newPage()
      await inspector.goto('/visit')
      const spot = inspector.getByRole('group', { name: 'Spot' })
      await spot.getByRole('button', { name: 'Use my location' }).click()

      // THEN: the spot is filled from her device
      await expect(spot.getByLabel('Latitude', { exact: true })).toHaveValue('44.8378')
      await expect(spot.getByLabel('Longitude', { exact: true })).toHaveValue('-0.5792')

      // GIVEN: the partner's depot page, opening the report with the launcher
      await inspector.route(`${partnerOrigin}/**`, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Partner depot</title></head>
<body><h1>Partner depot</h1>
<button data-sovrium-form="site-visit" data-sovrium-mode="popup">Report a visit</button>
<script src="${url}/forms/embed.js"></script></body></html>`,
        })
      )
      await inspector.goto(`${partnerOrigin}/depot`)

      // WHEN: she opens the report there
      await inspector.getByRole('button', { name: 'Report a visit' }).click()
      const frame = inspector.locator('iframe[data-sovrium-embed-mode="popup"]')
      await expect(frame).toBeVisible()

      // THEN: the frame delegates the location to the form
      await expect(frame).toHaveAttribute('allow', /geolocation/)

      // WHEN: she uses her location inside the frame
      const report = inspector.frameLocator('iframe[data-sovrium-embed-mode="popup"]')
      const framedSpot = report.getByRole('group', { name: 'Spot' })
      await expectFrameDrawn(framedSpot)
      await framedSpot.getByRole('button', { name: 'Use my location' }).click()

      // THEN: the spot is filled from her device there too
      await expect(framedSpot.getByLabel('Latitude', { exact: true })).toHaveValue('44.8378')
      await located.close()
    }
  )

  test(
    'APP-FORMS-ADDRESS-016: suggestions on a form past its closing time or before its opening time get the not-found answer of a form that does not exist, and the geocoder is not asked',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      const geocoder = await startStandInGeocoder()
      try {
        // GIVEN: the shop whose delivery request closed in 2020, whose winter
        // returns open in 2099, and whose callback request is open
        const app = shopApp('shop-closed-suggestions')
        await startServerWithSchema(
          {
            ...app,
            forms: [
              ...app.forms.map((form) =>
                form.name === 'delivery-request'
                  ? { ...form, availability: { closesAt: '2020-01-01T00:00:00Z' } }
                  : form
              ),
              {
                id: 4,
                name: 'winter-returns',
                title: 'Where should we collect the return?',
                submitTo: { table: 'deliveries' },
                availability: { opensAt: '2099-01-01T00:00:00Z' },
                fields: [{ ...shippingAddress, label: 'Return address' }],
              },
              {
                id: 5,
                name: 'callback-request',
                title: 'Where should we call on you?',
                submitTo: { table: 'deliveries' },
                fields: [{ ...shippingAddress, label: 'Visit address' }],
              },
            ],
          },
          listedGeocoder(geocoder)
        )
        const ask = (form: string) =>
          request.get(`/api/forms/${form}/address-suggestions?q=rue%20de%20la%20pantoufle`)

        // WHEN: a caller asks a form the app does not declare
        const missing = await ask('summer-returns')
        expect(missing.status()).toBe(404)
        const notFound = await missing.text()

        // AND: the closed delivery request, and the winter returns not open yet
        const closed = await ask('delivery-request')
        const early = await ask('winter-returns')

        // THEN: both get the answer of the missing form
        expect(closed.status()).toBe(404)
        expect(await closed.text()).toBe(notFound)
        expect(early.status()).toBe(404)
        expect(await early.text()).toBe(notFound)

        // AND: the geocoder was never asked
        expect(geocoder.lookups).toHaveLength(0)

        // WHEN (control): the caller asks the open callback request
        const open = await ask('callback-request')

        // THEN: it is answered from the geocoder
        expect(open.status()).toBe(200)
        expect(geocoder.lookups).toHaveLength(1)
      } finally {
        await geocoder.close()
      }
    }
  )

  test(
    'APP-FORMS-ADDRESS-017: the typed text is measured and forwarded without its surrounding spaces, so three spaces are refused with 400 and never reach the geocoder, and no answer of the route is kept by a cache',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      const geocoder = await startStandInGeocoder()
      try {
        // GIVEN: the shop asking the stand-in geocoder
        await startServerWithSchema(shopApp('shop-trimmed'), listedGeocoder(geocoder))

        // WHEN: a caller sends three spaces, then two letters between spaces
        const blank = await request.get(`${SUGGESTIONS}?q=${encodeURIComponent('   ')}`)
        const short = await request.get(`${SUGGESTIONS}?q=${encodeURIComponent('  ru  ')}`)

        // THEN: both are refused as too short, and the geocoder is not asked
        expect(blank.status()).toBe(400)
        expect(short.status()).toBe(400)
        expect(geocoder.lookups).toHaveLength(0)

        // AND: the refusal is not kept by a cache
        expect(blank.headers()['cache-control']).toContain('no-store')

        // WHEN (control): the caller sends a street between spaces
        const street = await request.get(
          `${SUGGESTIONS}?q=${encodeURIComponent('  rue de la pantoufle ')}`
        )

        // THEN: it is answered, and the geocoder receives the text without the spaces
        expect(street.status()).toBe(200)
        expect(geocoder.lookups).toHaveLength(1)
        expect(geocoder.lookups[0]?.query.get('q')).toBe('rue de la pantoufle')

        // AND: the answer is not kept by a cache
        expect(street.headers()['cache-control']).toContain('no-store')
      } finally {
        await geocoder.close()
      }
    }
  )

  test(
    'APP-FORMS-ADDRESS-018: suggestions on a form that has reached its submission cap get the not-found answer of a form that does not exist, and the geocoder is not asked',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      const geocoder = await startStandInGeocoder()
      try {
        // GIVEN: the shop, whose spring collection takes one booking in all
        const app = shopApp('shop-capped-suggestions')
        await startServerWithSchema(
          {
            ...app,
            forms: [
              ...app.forms,
              {
                id: 4,
                name: 'spring-collection',
                title: 'Where should we collect the spring order?',
                submitTo: { table: 'deliveries' },
                availability: { maxSubmissions: 1 },
                fields: [
                  { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
                  { ...shippingAddress, label: 'Collection address' },
                ],
              },
            ],
          },
          listedGeocoder(geocoder)
        )
        const ask = (form: string) =>
          request.get(`/api/forms/${form}/address-suggestions?q=rue%20de%20la%20pantoufle`)

        // WHEN (control): the spring collection, still open, is asked for suggestions
        const open = await ask('spring-collection')

        // THEN: it is answered from the geocoder
        expect(open.status()).toBe(200)
        expect(geocoder.lookups).toHaveLength(1)

        // WHEN: its one booking is taken
        const booked = await request.post('/api/forms/spring-collection/submissions', {
          data: {
            email: 'claire.moreau@example.org',
            shipping_address: {
              street: '12 Rue de la Pantoufle Rêveuse',
              city: 'Paris',
              postalCode: '75002',
              country: 'France',
            },
          },
        })
        expect(booked.status()).toBe(201)

        // AND: a caller asks a form the app does not declare, then the full spring collection
        const missing = await ask('summer-collection')
        expect(missing.status()).toBe(404)
        const full = await ask('spring-collection')

        // THEN: the full form gets the answer of the missing one
        expect(full.status()).toBe(404)
        expect(await full.text()).toBe(await missing.text())

        // AND: the geocoder was not asked again
        expect(geocoder.lookups).toHaveLength(1)
      } finally {
        await geocoder.close()
      }
    }
  )

  // The file's ONE @regression test: three boots serve every criterion.
  test(
    'APP-FORMS-ADDRESS-REGRESSION: a shop takes a delivery address picked from the operator geocoder and a drop point read from the device',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser, request, executeQuery }) => {
      // Boot 1 of 3: the shop with no geocoder (steps 001 to 005 and 014's control)
      await startServerWithSchema(shopApp('shop-regression-plain'), {
        mode: 'spawn',
        env: { GEOCODER_URL: '' },
      })

      await test.step('APP-FORMS-ADDRESS-013: no geocoder, no search box, and 404', async () => {
        await page.goto('/forms/delivery-request')
        await expect(page.getByRole('combobox', { name: 'Search for an address' })).toHaveCount(0)
        expect((await request.get(`${SUGGESTIONS}?q=rue%20de%20la%20pantoufle`)).status()).toBe(404)
      })

      await test.step('APP-FORMS-ADDRESS-001: the address parts are stored as one object', async () => {
        await page.getByLabel('Email').fill('claire.moreau@example.org')
        await fillAddress(page, 'Delivery address', {
          Street: '12 Rue de la Pantoufle Rêveuse',
          City: 'Paris',
          'Postal code': '75002',
          Country: 'France',
        })
        await page.getByRole('button', { name: 'Book the delivery' }).click()
        await expect
          .poll(async () => (await executeQuery('SELECT shipping_address FROM deliveries')).rows)
          .toEqual([
            {
              shipping_address: {
                street: '12 Rue de la Pantoufle Rêveuse',
                city: 'Paris',
                postalCode: '75002',
                country: 'France',
              },
            },
          ])
      })

      await test.step('APP-FORMS-ADDRESS-002: an address without its city is refused', async () => {
        const refused = await request.post(DELIVERY_SUBMISSIONS, {
          data: {
            email: 'paul.renard@example.org',
            shipping_address: {
              street: '1 Rue de la Pantoufle Rêveuse',
              postalCode: '93400',
              country: 'France',
            },
          },
        })
        expect(refused.status()).toBe(400)
        expect(((await refused.json()) as FieldErrorsBody).fieldErrors).toEqual([
          { name: 'shipping_address', message: 'Delivery address: enter the city' },
        ])
      })

      await test.step('APP-FORMS-ADDRESS-003: without JavaScript a refused post keeps its parts', async () => {
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const still = await noScript.newPage()
        await still.goto('/forms/delivery-request')
        await still.getByLabel('Email').fill('paul.renard@example.org')
        await fillAddress(still, 'Delivery address', {
          Street: '1 Rue de la Pantoufle Rêveuse',
          Country: 'France',
        })
        await still.getByRole('button', { name: 'Book the delivery' }).click()
        await expect(still.getByText('Delivery address: enter the city')).toBeVisible()
        await expect(
          still
            .getByRole('group', { name: 'Delivery address' })
            .getByLabel('Street', { exact: true })
        ).toHaveValue('1 Rue de la Pantoufle Rêveuse')
        await noScript.close()
      })

      await test.step('APP-FORMS-ADDRESS-004: a location is read from the device', async () => {
        const located = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          geolocation: { latitude: 48.8566, longitude: 2.3522, accuracy: 20 },
          permissions: ['geolocation'],
        })
        const inspector = await located.newPage()
        await inspector.goto('/forms/site-visit')
        const spot = inspector.getByRole('group', { name: 'Spot' })
        await spot.getByRole('button', { name: 'Use my location' }).click()
        await expect(spot.getByLabel('Latitude', { exact: true })).toHaveValue('48.8566')
        await located.close()
      })

      await test.step('APP-FORMS-ADDRESS-005: a location page allows geolocation to itself', async () => {
        const visit = await page.goto('/forms/site-visit')
        expect(visit?.headers()['permissions-policy']).toContain('geolocation=(self)')
      })

      await test.step('APP-FORMS-ADDRESS-014: a misplaced address setting is refused', async () => {
        await expect(
          startServerWithSchema(
            shopApp('shop-regression-countries', [
              { kind: 'table-field', column: 'email', label: 'Email', required: true },
              { ...shippingAddress, address: { countries: ['fr'] } },
            ])
          )
        ).rejects.toThrow(
          "Form 'delivery-request': question 'shipping_address' sets address.countries without address.autocomplete"
        )
      })

      await test.step('APP-FORMS-ADDRESS-006: an http geocoder elsewhere is refused at start', async () => {
        const refusal = await bootRefusal(
          startServerWithSchema(shopApp('shop-regression-http'), {
            mode: 'spawn',
            env: { GEOCODER_URL: 'http://geo.example.com/search' },
          })
        )
        expect(refusal).toContain('GEOCODER_URL must be an https:// address')
      })

      const geocoder = await startStandInGeocoder()
      try {
        // Boot 2 of 3: the shop asking the stand-in, listed (steps 007, 008, 010 to 012,
        // 015 to 018), on a fresh database so step 011 reads its own delivery alone; its
        // site visit report placed on a page and open to the launcher of a partner's site,
        // a returns form closed, one not open yet, a callback request open and a spring
        // collection taking one booking
        const partnerOrigin = 'http://127.0.0.1:4798'
        const ask = (form: string) =>
          request.get(`/api/forms/${form}/address-suggestions?q=rue%20de%20la%20pantoufle`)
        const shop = shopApp('shop-regression-geocoder')
        const returns = (id: number, name: string, availability?: Record<string, string>) => ({
          id,
          name,
          title: 'Where should we call on you?',
          submitTo: { table: 'deliveries' },
          ...(availability === undefined ? {} : { availability }),
          fields: [{ ...shippingAddress, label: 'Visit address' }],
        })
        const { url } = await startServerWithSchema(
          {
            ...shop,
            forms: [
              ...shop.forms.map((form) =>
                form.name === 'site-visit' ? { ...form, embed: { enabled: true } } : form
              ),
              returns(4, 'spring-returns', { closesAt: '2020-01-01T00:00:00Z' }),
              returns(5, 'winter-returns', { opensAt: '2099-01-01T00:00:00Z' }),
              returns(6, 'callback-request'),
              {
                ...returns(7, 'spring-collection'),
                availability: { maxSubmissions: 1 },
                fields: [
                  { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
                  { ...shippingAddress, label: 'Collection address' },
                ],
              },
            ],
            pages: [
              {
                name: 'visit',
                path: '/visit',
                components: [{ type: 'form' as const, formRef: 'site-visit' }],
              },
              {
                name: 'order',
                path: '/order',
                components: [{ type: 'form' as const, formRef: 'delivery-request' }],
              },
            ],
          },
          {
            ...listedGeocoder(geocoder, { SOVRIUM_FORM_EMBED_ORIGINS: partnerOrigin }),
            freshDatabase: true,
          }
        )

        await test.step('APP-FORMS-ADDRESS-011: a picked suggestion fills the parts and its coordinates', async () => {
          await page.goto('/forms/delivery-request')
          const search = page.getByRole('combobox', { name: 'Search for an address' })
          await search.pressSequentially('12 rue de la p')
          await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(2)
          await search.press('ArrowDown')
          await search.press('Enter')
          await page.getByLabel('Email').fill('claire.moreau@example.org')
          await page.getByRole('button', { name: 'Book the delivery' }).click()
          await expect
            .poll(
              async () =>
                (
                  await executeQuery(
                    "SELECT shipping_address->>'latitude' AS latitude FROM deliveries"
                  )
                ).rows
            )
            .toEqual([{ latitude: '48.8693' }])
        })

        await test.step('APP-FORMS-ADDRESS-007: the geocoder receives nothing of the caller', async () => {
          await request.get(`${SUGGESTIONS}?q=rue%20de%20la%20pantoufle`, {
            headers: { Cookie: 'shop_basket=basket-9f3c2a', 'X-Forwarded-For': '203.0.113.77' },
          })
          const last = geocoder.lookups.at(-1)
          expect(JSON.stringify(last?.headers ?? {})).not.toContain('basket-9f3c2a')
          expect(JSON.stringify(last?.headers ?? {})).not.toContain('203.0.113.77')
          expect(last?.query.get('q')).toBe('rue de la pantoufle')
        })

        await test.step('APP-FORMS-ADDRESS-017: the typed text is trimmed, and no answer is cached', async () => {
          const asked = geocoder.lookups.length
          const blank = await request.get(`${SUGGESTIONS}?q=${encodeURIComponent('   ')}`)
          const short = await request.get(`${SUGGESTIONS}?q=${encodeURIComponent('  ru  ')}`)
          expect(blank.status()).toBe(400)
          expect(short.status()).toBe(400)
          expect(geocoder.lookups).toHaveLength(asked)
          expect(blank.headers()['cache-control']).toContain('no-store')
          const street = await request.get(
            `${SUGGESTIONS}?q=${encodeURIComponent('  rue de la pantoufle ')}`
          )
          expect(street.status()).toBe(200)
          expect(geocoder.lookups.at(-1)?.query.get('q')).toBe('rue de la pantoufle')
          expect(street.headers()['cache-control']).toContain('no-store')
        })

        await test.step('APP-FORMS-ADDRESS-016: a closed or not yet open form answers as a missing one', async () => {
          const asked = geocoder.lookups.length
          const missing = await ask('summer-returns')
          expect(missing.status()).toBe(404)
          const notFound = await missing.text()
          const closed = await ask('spring-returns')
          const early = await ask('winter-returns')
          expect(closed.status()).toBe(404)
          expect(await closed.text()).toBe(notFound)
          expect(early.status()).toBe(404)
          expect(await early.text()).toBe(notFound)
          expect(geocoder.lookups).toHaveLength(asked)
          expect((await ask('callback-request')).status()).toBe(200)
          expect(geocoder.lookups).toHaveLength(asked + 1)
        })

        await test.step('APP-FORMS-ADDRESS-018: a form at its submission cap answers as a missing one', async () => {
          expect((await ask('spring-collection')).status()).toBe(200)
          const asked = geocoder.lookups.length
          const booked = await request.post('/api/forms/spring-collection/submissions', {
            data: {
              email: 'claire.moreau@example.org',
              shipping_address: {
                street: '12 Rue de la Pantoufle Rêveuse',
                city: 'Paris',
                postalCode: '75002',
                country: 'France',
              },
            },
          })
          expect(booked.status()).toBe(201)
          const missing = await ask('summer-returns')
          const full = await ask('spring-collection')
          expect(full.status()).toBe(404)
          expect(await full.text()).toBe(await missing.text())
          expect(geocoder.lookups).toHaveLength(asked)
        })

        await test.step('APP-FORMS-ADDRESS-015: a placed and a launched location form fill the spot', async () => {
          const visit = await page.goto('/visit')
          expect(visit?.headers()['permissions-policy']).toContain('geolocation=(self)')
          const order = await page.goto('/order')
          expect(order?.headers()['permissions-policy']).toContain('geolocation=()')
          const located = await browser.newContext({
            baseURL: url,
            geolocation: { latitude: 44.8378, longitude: -0.5792 },
            permissions: ['geolocation'],
          })
          const inspector = await located.newPage()
          await inspector.goto('/visit')
          const spot = inspector.getByRole('group', { name: 'Spot' })
          await spot.getByRole('button', { name: 'Use my location' }).click()
          await expect(spot.getByLabel('Latitude', { exact: true })).toHaveValue('44.8378')
          await inspector.route(`${partnerOrigin}/**`, (route) =>
            route.fulfill({
              status: 200,
              contentType: 'text/html',
              body: `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Partner depot</title></head>
<body><h1>Partner depot</h1>
<button data-sovrium-form="site-visit" data-sovrium-mode="popup">Report a visit</button>
<script src="${url}/forms/embed.js"></script></body></html>`,
            })
          )
          await inspector.goto(`${partnerOrigin}/depot`)
          await inspector.getByRole('button', { name: 'Report a visit' }).click()
          const frame = inspector.locator('iframe[data-sovrium-embed-mode="popup"]')
          await expect(frame).toHaveAttribute('allow', /geolocation/)
          const framedSpot = inspector
            .frameLocator('iframe[data-sovrium-embed-mode="popup"]')
            .getByRole('group', { name: 'Spot' })
          await expectFrameDrawn(framedSpot)
          await framedSpot.getByRole('button', { name: 'Use my location' }).click()
          await expect(framedSpot.getByLabel('Latitude', { exact: true })).toHaveValue('44.8378')
          await located.close()
        })

        await test.step('APP-FORMS-ADDRESS-010: an erring geocoder is answered with fixed words', async () => {
          geocoder.behave('error')
          const failing = await request.get(`${SUGGESTIONS}?q=rue%20de%20la%20pantoufle%20bis`)
          expect(failing.status()).toBe(503)
          expect(await failing.json()).toEqual(UNAVAILABLE)
        })

        await test.step('APP-FORMS-ADDRESS-012: the respondent is told and types the address', async () => {
          await page.goto('/forms/delivery-request')
          await page
            .getByRole('combobox', { name: 'Search for an address' })
            .pressSequentially('1 rue de la p')
          await expect(page.getByRole('status')).toContainText(
            'Address suggestions are unavailable. Enter the address below.'
          )
          geocoder.behave('answer')
        })

        await test.step('APP-FORMS-ADDRESS-008: the thirty-first lookup in a minute is refused', async () => {
          const answered = geocoder.lookups.length
          const statuses: number[] = []
          for (let typed = 0; typed < 40; typed += 1) {
            statuses.push(
              (await request.get(`${SUGGESTIONS}?q=rue%20de%20la%20pantoufle%20${typed}`)).status()
            )
          }
          expect(statuses).toContain(429)
          expect(geocoder.lookups.length - answered).toBeLessThan(40)
        })

        // Boot 3 of 3: the stand-in left unlisted, private outbound allowed (step 009)
        await startServerWithSchema(shopApp('shop-regression-unlisted'), {
          mode: 'spawn',
          env: { GEOCODER_URL: geocoder.searchUrl, SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
        })

        await test.step('APP-FORMS-ADDRESS-009: an unlisted loopback geocoder is never contacted', async () => {
          const before = geocoder.connections()
          const refused = await request.get(`${SUGGESTIONS}?q=rue%20de%20la%20pantoufle`)
          expect(refused.status()).toBe(503)
          expect(await refused.json()).toEqual(UNAVAILABLE)
          expect(geocoder.connections()).toBe(before)
        })
      } finally {
        await geocoder.close()
      }
    }
  )
})
