/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test } from '@/specs/fixtures'
import {
  dialogOn,
  openAs,
  person,
  recordAsked,
  workshop,
  type Desk,
} from '@/specs/pages/organizations/_larkfield'
import { closeInDatabase, endMembershipIn } from './_organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { ScenePerson } from '@/specs/fixtures/organizations'
import type { SceneOrganization } from '@/specs/fixtures/organizations-core'
import type { Browser, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for a page left on the organisation its reader has changed from
 *
 * Source story: docs/user-stories/as-developer/authentication/organization-stale-page.md
 * Schema: src/domain/models/api/auth/organization-surfaces/organization-changed.ts
 *
 * That nothing is filed is proved by `tenant-organizations.spec.ts` (-024 and
 * -027). Here is what the page says then, and what it lets her press: a band
 * above a form, and for a change that is not a form the sentence that exists.
 *
 * The band is found by its words and by being an alert, not by a class, so its
 * drawing stays free. Each criterion casts its own people, so the regression
 * runs them on one server, and boots again for French (-012) and for an app
 * without organisations (-013): three boots.
 *
 * Spawned servers: the regression runs on SQLite and on PostgreSQL, and one
 * worker keeps one engine in process.
 */

const LARKFIELD = 'Larkfield Joinery'
const MOORSIDE = 'Moorside Cabinets'
const STILL_HERE = 'Nothing was saved. What you typed is still here.'

// ─── The app ────────────────────────────────────────────────────────────────

const SIGNED_IN = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
  delete: 'authenticated',
} as const

const EVERYONE = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

const FORM = { type: 'form', formRef: 'new-visit' } as const

/** Every hour of every day may be booked, so some day is free whenever this runs. */
const ALL_DAY = [{ from: '00:00', to: '24:00' }]

/** The visit whose time the customer picks. */
const APPOINTMENT_FORM = {
  id: 2,
  name: 'new-appointment',
  title: 'New appointment',
  submitTo: { table: 'appointments' },
  fields: [
    { kind: 'table-field', column: 'address', label: 'Address of the visit' },
    { kind: 'table-field', column: 'email', label: 'Email of the customer', required: true },
    {
      kind: 'appointment',
      name: 'slot',
      label: 'Appointment',
      bind: { start: 'starts_at', end: 'ends_at', seat: 'seat', status: 'status' },
      email: 'email',
      timezone: 'Europe/London',
      duration: '1h',
      weeklyHours: {
        monday: ALL_DAY,
        tuesday: ALL_DAY,
        wednesday: ALL_DAY,
        thursday: ALL_DAY,
        friday: ALL_DAY,
        saturday: ALL_DAY,
        sunday: ALL_DAY,
      },
    },
  ],
} as const

const opener = (label: string, modal: string) => ({
  type: 'button',
  props: { label, interactions: { click: { modal } } },
})

/** A button that files a visit when it is pressed. */
const booking = (label: string, address: string, outcome: object = {}) => ({
  type: 'button',
  props: { label },
  action: {
    type: 'fetch',
    url: '/api/tables/visits/records',
    method: 'POST',
    body: { address },
    ...outcome,
  },
})

/** The visits a joinery makes: filed from a page, a dialog and a drawer, changed in a table, moved on a board, its photos dropped. */
const visitsDesk = (
  change: { readonly french?: boolean; readonly organizations?: boolean } = {}
): AppEncoded => {
  const { french = false, organizations = true } = change
  const lang = french ? 'fr-FR' : 'en-GB'
  const page = (name: string, components: readonly unknown[]) => ({
    id: name,
    name,
    path: `/${name}`,
    meta: { lang, title: `Visits ${name}`, description: `The ${name} page of the visits` },
    ...(organizations ? { access: 'authenticated' } : {}),
    components: [{ type: 'text', element: 'h1', content: `Visits: ${name}` }, ...components],
  })
  return {
    name: 'larkfield-visits',
    ...(organizations
      ? {
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            allowSignUp: true,
            organizations: {},
          },
        }
      : {}),
    ...(french
      ? {
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
          },
        }
      : {}),
    buckets: [{ name: 'photos' }],
    tables: [
      {
        id: 1,
        name: 'visits',
        fields: [
          { id: 1, name: 'address', type: 'single-line-text' },
          { id: 2, name: 'notes', type: 'long-text' },
          { id: 3, name: 'photo', type: 'single-attachment', bucket: 'photos' },
          { id: 4, name: 'stage', type: 'single-select', options: ['Booked', 'Done'] },
        ],
        permissions: organizations ? SIGNED_IN : EVERYONE,
      },
      {
        id: 2,
        name: 'appointments',
        fields: [
          { id: 1, name: 'address', type: 'single-line-text' },
          { id: 2, name: 'email', type: 'email', required: true },
          { id: 3, name: 'starts_at', type: 'datetime' },
          { id: 4, name: 'ends_at', type: 'datetime' },
          { id: 5, name: 'seat', type: 'integer' },
          { id: 6, name: 'status', type: 'single-select', options: ['confirmed', 'cancelled'] },
        ],
        unique: [{ fields: ['starts_at', 'seat'] }],
        permissions: organizations ? SIGNED_IN : EVERYONE,
      },
    ],
    forms: [
      {
        id: 1,
        name: 'new-visit',
        title: 'New visit',
        ...(organizations ? { access: { require: 'authenticated' } } : {}),
        submitTo: { table: 'visits' },
        fields: [
          { kind: 'table-field', column: 'address', label: 'Address of the visit' },
          { kind: 'table-field', column: 'notes', label: 'What to bring' },
          { kind: 'table-field', column: 'photo', label: 'Photo of the room' },
        ],
      },
      {
        ...APPOINTMENT_FORM,
        ...(organizations ? { access: { require: 'authenticated' } } : {}),
      },
    ],
    pages: [
      page('home', []),
      page('new', [FORM]),
      page('appointment', [{ type: 'form', formRef: APPOINTMENT_FORM.name }]),
      page('dialog', [
        opener('Add a visit', 'visit-dialog'),
        { type: 'dialog', props: { id: 'visit-dialog', title: 'A visit' }, children: [FORM] },
      ]),
      page('drawer', [
        opener('Add a visit', 'visit-drawer'),
        {
          type: 'sheet',
          props: { id: 'visit-drawer', title: 'A visit' },
          drawerSide: 'right',
          children: [FORM],
        },
      ]),
      page('table', [
        {
          type: 'table',
          dataSource: { table: 'visits' },
          columns: [{ field: 'address', label: 'Address', editable: true }],
        },
        booking('Book the usual visit', 'The usual one'),
        // It shows the reason the server gives.
        booking('Book the yearly visit', 'The yearly one', {
          onError: { type: 'toast', variant: 'error', message: '$response.message' },
        }),
      ]),
      page('board', [
        {
          type: 'kanban',
          dataSource: { table: 'visits' },
          kanbanGroupBy: { field: 'stage' },
          drag: { enabled: true },
          card: { children: [{ type: 'text', content: '$record.address' }] },
        },
      ]),
      page('photos', [
        {
          type: 'file-upload',
          props: { id: 'room-photos', label: 'Photos of the rooms' },
          dropZone: true,
          uploadAction: '/api/buckets/photos/files',
        },
      ]),
      { ...page('choose-organization', []), access: undefined },
    ].map((one) => (one.name === 'home' ? { ...one, path: '/' } : one)),
  } as unknown as AppEncoded
}

// ─── What the criteria share ────────────────────────────────────────────────

interface Cast {
  readonly priya: ScenePerson
  readonly tom: ScenePerson
  readonly larkfield: SceneOrganization
  readonly moorside: SceneOrganization
}

/** A person of two workshops, working in the first. */
const priyaOfTwo = async (desk: Desk, tag: string): Promise<Cast> => {
  const priya = await person(desk, `priya-${tag}`, 'Priya Nair')
  const tom = await person(desk, `tom-${tag}`, 'Tom Harrow')
  const moorside = await workshop(desk, MOORSIDE, [
    [tom, 'owner'],
    [priya, 'member'],
  ])
  const larkfield = await workshop(desk, LARKFIELD, [
    [tom, 'owner'],
    [priya, 'member'],
  ])
  return { priya, tom, larkfield, moorside }
}

/** She changes in another tab: the same browser, the same session. */
const changeInAnotherTab = async (page: Page, { id }: SceneOrganization): Promise<void> => {
  const chosen = await page.request.post(new URL('/api/organizations/active', page.url()).href, {
    data: { organization: id },
  })
  expect(chosen.status(), await chosen.text()).toBe(200)
}

const addressIn = (place: Page | Locator): Locator => place.getByLabel('Address of the visit')
const notesIn = (place: Page | Locator): Locator => place.getByLabel('What to bring')
const send = (place: Page | Locator): Promise<void> =>
  place.getByRole('button', { name: /^(Submit|Envoyer)$/ }).click()

/** The band above a form: an alert saying that what she typed is still there. */
const bandOn = (page: Page, words = STILL_HERE): Locator =>
  page.getByRole('alert').filter({ hasText: words })

const inBand = (page: Page, button: string): Locator =>
  bandOn(page).getByRole('button', { name: button, exact: true })

/** Which organisation each visit at this address is filed in. */
const filedIn = async ({ scene }: Desk, address: string): Promise<readonly unknown[]> =>
  (await scene.rows('visits', { address })).map((row) => row['organization_id'])

/** Type a visit on a page of the first workshop, change to the second elsewhere, and send it. */
const sentTooLate = async (
  desk: Desk,
  page: Page,
  { priya, moorside }: Cast,
  address: string
): Promise<void> => {
  await openAs(desk, page, priya, '/new')
  await addressIn(page).fill(address)
  await notesIn(page).fill('The long ladder, two trestles')
  await changeInAnotherTab(page, moorside)
  await send(page)
}

/** Whether one element is drawn above another. */
const expectAbove = async (upper: Locator, lower: Locator): Promise<void> => {
  const [first, second] = [await upper.boundingBox(), await lower.boundingBox()]
  expect(first, 'the band is drawn').not.toBeNull()
  expect(second, 'the field is drawn').not.toBeNull()
  expect(first!.y + first!.height).toBeLessThanOrEqual(second!.y)
}

// ─── In a form ──────────────────────────────────────────────────────────────

/** -001 */
const expectBandSaid = async (desk: Desk, page: Page): Promise<void> => {
  const cast = await priyaOfTwo(desk, 'band')

  await sentTooLate(desk, page, cast, '14 Mill Lane')

  await expect(bandOn(page)).toContainText(`You now work in ${MOORSIDE}`)
  await expect(inBand(page, `Go back to ${LARKFIELD}`)).toBeVisible()
  await expect(inBand(page, `Start again in ${MOORSIDE}`)).toBeVisible()
  await expectAbove(bandOn(page), addressIn(page))
  await expect(addressIn(page)).toHaveValue('14 Mill Lane')
  await expect(notesIn(page)).toHaveValue('The long ladder, two trestles')
  // The band says it: the sentence of a change that is not a form does not say it again.
  await expect(page.getByText('open it again to continue there')).toHaveCount(0)
  expect(await filedIn(desk, '14 Mill Lane')).toEqual([])
}

/** -002 */
const expectBackInTheFirst = async (desk: Desk, page: Page): Promise<void> => {
  const cast = await priyaOfTwo(desk, 'back')
  await sentTooLate(desk, page, cast, '15 Mill Lane')
  await expect(bandOn(page)).toBeVisible()
  const asked = recordAsked(page)

  await inBand(page, `Go back to ${LARKFIELD}`).click()

  await expect(bandOn(page)).toHaveCount(0)
  await expect(addressIn(page)).toHaveValue('15 Mill Lane')
  await expect(notesIn(page)).toHaveValue('The long ladder, two trestles')
  asked.stop()
  expect(asked.documents(), 'without a page load').toEqual([])
  expect(await desk.scene.worksIn(cast.priya)).toBe(cast.larkfield.id)
  expect(await filedIn(desk, '15 Mill Lane'), 'going back sends nothing').toEqual([])

  await send(page)
  await expect.poll(() => filedIn(desk, '15 Mill Lane')).toEqual([cast.larkfield.id])
}

/** -003 */
const expectStartedAgain = async (desk: Desk, page: Page): Promise<void> => {
  const cast = await priyaOfTwo(desk, 'again')
  await sentTooLate(desk, page, cast, '16 Mill Lane')

  await inBand(page, `Start again in ${MOORSIDE}`).click()

  await expect(addressIn(page)).toHaveValue('')
  await expect(notesIn(page)).toHaveValue('')
  await expect(bandOn(page)).toHaveCount(0)
  expect(new URL(page.url()).pathname).toBe('/new')
  expect(await desk.scene.worksIn(cast.priya)).toBe(cast.moorside.id)

  await addressIn(page).fill('17 Mill Lane')
  await send(page)
  await expect.poll(() => filedIn(desk, '17 Mill Lane')).toEqual([cast.moorside.id])
  expect(await filedIn(desk, '16 Mill Lane')).toEqual([])
}

/** -004 */
const expectNoWayBack = async (desk: Desk, page: Page): Promise<void> => {
  const { scene, executeQuery } = desk
  const expectOnlyAgain = async (label: string) => {
    await expect(bandOn(page), label).toContainText(`You now work in ${MOORSIDE}`)
    await expect(bandOn(page).getByRole('button', { name: /^Start again/ }), label).toBeVisible()
    await expect(bandOn(page).getByRole('button', { name: /^Go back/ }), label).toHaveCount(0)
  }

  const left = await priyaOfTwo(desk, 'left')
  await openAs(desk, page, left.priya, '/new')
  await addressIn(page).fill('18 Mill Lane')
  await changeInAnotherTab(page, left.moorside)
  await endMembershipIn(executeQuery, scene.dialect, left.larkfield, left.priya)
  await send(page)
  await expectOnlyAgain('she no longer belongs to it')

  const shut = await priyaOfTwo(desk, 'shut')
  await openAs(desk, page, shut.priya, '/new')
  await addressIn(page).fill('19 Mill Lane')
  await changeInAnotherTab(page, shut.moorside)
  await closeInDatabase(executeQuery, scene.dialect, shut.larkfield)
  await send(page)
  await expectOnlyAgain('it is closed')
}

/** -005 */
const expectNoneSaid = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield } = await priyaOfTwo(desk, 'none')
  await openAs(desk, page, priya, '/new')
  await addressIn(page).fill('20 Mill Lane')
  await desk.scene.workIn(priya, undefined)

  await send(page)

  await expect(bandOn(page)).toContainText('You work in no organisation at the moment')
  await expect(addressIn(page)).toHaveValue('20 Mill Lane')
  // She still belongs to the first; there is no second to start again in.
  await expect(inBand(page, `Go back to ${LARKFIELD}`)).toBeVisible()
  await expect(bandOn(page).getByRole('button', { name: /^Start again/ })).toHaveCount(0)
  await bandOn(page).getByRole('link', { name: 'Choose an organisation' }).click()
  await expect(page.getByRole('heading', { name: 'Visits: choose-organization' })).toBeVisible()
  const choosing = new URL(page.url())
  expect(choosing.pathname).toBe('/choose-organization')
  expect(choosing.searchParams.get('callbackURL'), 'the way back').toBe('/new')
  expect(await filedIn(desk, '20 Mill Lane')).toEqual([])

  // A button says it in its sentence.
  await desk.scene.workIn(priya, larkfield)
  await openAs(desk, page, priya, '/table')
  await desk.scene.workIn(priya, undefined)
  await page.getByRole('button', { name: 'Book the usual visit' }).click()
  await expect(
    page.getByRole('alert').filter({
      hasText: 'You work in no organisation at the moment. Nothing was saved from this page',
    })
  ).toBeVisible()
  expect(await filedIn(desk, 'The usual one')).toEqual([])
}

// ─── A change that is not a form ────────────────────────────────────────────

/** The sentence that exists, and that she closes. */
const sentenceOn = (page: Page): Locator =>
  page
    .getByRole('alert')
    .filter({ hasText: `You now work in ${MOORSIDE}. Nothing was saved from this page` })

const expectSentenceClosed = async (page: Page, label: string): Promise<void> => {
  await expect(sentenceOn(page), label).toHaveCount(1)
  await expect(page.getByRole('alert'), `${label}: said once`).toHaveCount(1)
  // It has not gone when any other message of a page would have.
  await page.clock.runFor(60_000)
  await expect(sentenceOn(page), label).toBeVisible()
  await expect(bandOn(page), label).toHaveCount(0)
  await sentenceOn(page).getByRole('button').click()
  await expect(sentenceOn(page), label).toHaveCount(0)
}

/** Move the card of a visit from one column of the board to another. */
const moveCard = async (page: Page, address: string, to: string): Promise<void> => {
  const card = page.locator('[data-card]').filter({ hasText: address })
  await expect(card).toHaveAttribute('draggable', 'true', { timeout: 30_000 })
  const [source, target] = [
    await card.boundingBox(),
    await page.locator(`[data-column="${to}"]`).boundingBox(),
  ]
  if (source === null || target === null) throw new Error('the board is not laid out yet')
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
  await page.mouse.down()
  await page.mouse.move(source.x + source.width / 2 + 12, source.y + source.height / 2 + 12, {
    steps: 4,
  })
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 })
  await page.mouse.up()
}

/** Drop a file on the zone of the photos. */
const dropPhoto = async (page: Page, name: string): Promise<void> => {
  const dataTransfer = await page.evaluateHandle((fileName) => {
    const held = new DataTransfer()
    held.items.add(new File(['The room, seen from the door'], fileName, { type: 'text/plain' }))
    return held
  }, name)
  await page.locator('#room-photos [data-slot="empty"]').dispatchEvent('drop', { dataTransfer })
}

/** -006 */
const expectSentenceStays = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const { priya, larkfield, moorside } = await priyaOfTwo(desk, 'cell')
  await scene.seedRecord('visits', { address: '21 Mill Lane', stage: 'Booked' }, larkfield)
  await page.clock.install()

  // A cell edited in place.
  await openAs(desk, page, priya, '/table')
  const cell = page.locator('td[data-field="address"]').first()
  await expect(cell).toContainText('21 Mill Lane')
  await changeInAnotherTab(page, moorside)
  await cell.dblclick()
  await cell.locator('input').fill('99 Mill Lane')
  await cell.locator('input').press('Enter')
  await expectSentenceClosed(page, 'a cell')
  await expect(cell).toContainText('21 Mill Lane')
  // Nobody else changed that visit, and no message says so.
  await expect(page.getByText(/changed (by another user|this record)/)).toHaveCount(0)
  expect(await filedIn(desk, '21 Mill Lane')).toEqual([larkfield.id])

  // A button, then one that shows the reason of a refusal.
  for (const [button, address] of [
    ['Book the usual visit', 'The usual one'],
    ['Book the yearly visit', 'The yearly one'],
  ] as const) {
    await page.getByRole('button', { name: button }).click()
    await expectSentenceClosed(page, button)
    expect(await filedIn(desk, address), button).toEqual([])
  }

  // A card moved.
  await scene.workIn(priya, larkfield)
  await openAs(desk, page, priya, '/board')
  // The board reads its cards once the page is there: she changes after that.
  await expect(page.locator('[data-column="Booked"]')).toContainText('21 Mill Lane')
  await changeInAnotherTab(page, moorside)
  await moveCard(page, '21 Mill Lane', 'Done')
  await expectSentenceClosed(page, 'a card')
  await expect(page.locator('[data-column="Booked"]')).toContainText('21 Mill Lane')
  await expect(page.locator('[data-column="Done"]')).not.toContainText('21 Mill Lane')

  // A file dropped: it was not kept, and is still listed to be sent again.
  await scene.workIn(priya, larkfield)
  await openAs(desk, page, priya, '/photos')
  await expect(page.locator('#room-photos')).toHaveAttribute('data-island-ready', 'true')
  await changeInAnotherTab(page, moorside)
  await dropPhoto(page, 'hall.txt')
  await expectSentenceClosed(page, 'a file')
  await expect(page.locator('#room-photos')).toContainText('hall.txt')
  await expect(page.locator('#room-photos').getByRole('button', { name: /retry/i })).toBeVisible()

  // The same button, on a page of the workshop she works in, files its visit there.
  await openAs(desk, page, priya, '/table')
  await page.getByRole('button', { name: 'Book the usual visit' }).click()
  await expect.poll(() => filedIn(desk, 'The usual one')).toEqual([moorside.id])
}

/** -007 */
const expectBandInside = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const { priya, larkfield, moorside } = await priyaOfTwo(desk, 'inside')
  for (const [path, address] of [
    ['/dialog', '22 Mill Lane'],
    ['/drawer', '23 Mill Lane'],
  ] as const) {
    await scene.workIn(priya, larkfield)
    await openAs(desk, page, priya, path)
    await page.getByRole('button', { name: 'Add a visit' }).click()
    await addressIn(dialogOn(page)).fill(address)
    await changeInAnotherTab(page, moorside)
    await send(dialogOn(page))

    const band = dialogOn(page).getByRole('alert').filter({ hasText: STILL_HERE })
    await expect(band, path).toContainText(`You now work in ${MOORSIDE}`)
    await expectAbove(band, addressIn(dialogOn(page)))
    await band.getByRole('button', { name: `Go back to ${LARKFIELD}` }).click()
    await expect(band, path).toHaveCount(0)
    await expect(addressIn(dialogOn(page)), path).toHaveValue(address)
    await send(dialogOn(page))
    await expect.poll(() => filedIn(desk, address), path).toEqual([larkfield.id])
  }
}

/** -008 */
const expectFileKept = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const { priya, larkfield, moorside } = await priyaOfTwo(desk, 'file')
  await openAs(desk, page, priya, '/new')
  await addressIn(page).fill('24 Mill Lane')
  const input = page.locator('input[type="file"][name="photo"]')
  await input.setInputFiles({
    name: 'kitchen.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('The kitchen, seen from the door'),
  })
  await changeInAnotherTab(page, moorside)
  await send(page)

  await inBand(page, `Go back to ${LARKFIELD}`).click()

  await expect(bandOn(page)).toHaveCount(0)
  expect(await input.evaluate((one: HTMLInputElement) => one.files?.[0]?.name)).toBe('kitchen.txt')
  await send(page)
  await expect.poll(() => filedIn(desk, '24 Mill Lane')).toEqual([larkfield.id])
  const [visit] = await scene.rows('visits', { address: '24 Mill Lane' })
  expect(JSON.stringify(visit?.['photo'])).toContain('kitchen')
}

/** -014 */
const expectTimeKept = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const { priya, larkfield, moorside } = await priyaOfTwo(desk, 'time')
  await openAs(desk, page, priya, '/appointment')
  await addressIn(page).fill('31 Mill Lane')
  await page.getByLabel('Email of the customer').fill('ada.marsh@example.org')
  const picker = page.getByRole('group', { name: 'Appointment' })
  // The last free day of the month shown, and its last time.
  await picker.getByRole('grid').getByRole('button', { disabled: false }).last().click()
  const last = picker.getByRole('radio').last()
  await last.click()
  const { start } = JSON.parse(await last.inputValue()) as { readonly start: string }
  const time = picker.locator(`input[type="radio"][value*="${start}"]`)
  await expect(time).toBeChecked()
  await changeInAnotherTab(page, moorside)

  await send(page)

  await expect(bandOn(page)).toContainText(`You now work in ${MOORSIDE}`)
  await expect(page.getByText('This time was just booked')).toHaveCount(0)
  await expect(time, 'the time is still chosen').toBeChecked()
  expect(await scene.rows('appointments', { address: '31 Mill Lane' })).toEqual([])

  await inBand(page, `Go back to ${LARKFIELD}`).click()
  await expect(bandOn(page)).toHaveCount(0)
  await expect(time, 'and after going back').toBeChecked()
  await send(page)
  await expect
    .poll(async () => (await scene.rows('appointments', { address: '31 Mill Lane' })).length)
    .toBe(1)
  const [booked] = await scene.rows('appointments', { address: '31 Mill Lane' })
  expect(booked?.['organization_id']).toBe(larkfield.id)
  expect(new Date(String(booked?.['starts_at'])).toISOString()).toBe(new Date(start).toISOString())
}

/** -009 */
const expectBandAnnounced = async (desk: Desk, page: Page): Promise<void> => {
  const cast = await priyaOfTwo(desk, 'heard')
  await sentTooLate(desk, page, cast, '25 Mill Lane')
  await expect(bandOn(page)).toBeFocused()
  // From there the keyboard reaches the first button, then the second.
  await page.keyboard.press('Tab')
  await expect(inBand(page, `Go back to ${LARKFIELD}`)).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(inBand(page, `Start again in ${MOORSIDE}`)).toBeFocused()
}

/** -010 */
const expectThirdTabToldToo = async (desk: Desk, page: Page): Promise<void> => {
  const cast = await priyaOfTwo(desk, 'third')
  await sentTooLate(desk, page, cast, '26 Mill Lane')
  await expect(bandOn(page)).toBeVisible()

  // A page opened meanwhile, on the second.
  const third = await page.context().newPage()
  try {
    await third.goto(new URL('/new', page.url()).href)
    await addressIn(third).fill('27 Mill Lane')
    await inBand(page, `Go back to ${LARKFIELD}`).click()
    await expect(bandOn(page)).toHaveCount(0)

    await send(third)

    await expect(bandOn(third)).toContainText(`You now work in ${LARKFIELD}`)
    await expect(inBand(third, `Go back to ${MOORSIDE}`)).toBeVisible()
    await expect(inBand(third, `Start again in ${LARKFIELD}`)).toBeVisible()
    expect(await filedIn(desk, '27 Mill Lane')).toEqual([])
  } finally {
    await third.close()
  }
}

/** -011. The answer of today: the form comes back with what she typed and the sentence. */
const expectUnscriptedAsToday = async (desk: Desk, page: Page, browser: Browser): Promise<void> => {
  const { priya, larkfield, moorside } = await priyaOfTwo(desk, 'plain')
  await openAs(desk, page, priya, '/new')
  const plain = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  })
  try {
    const drawn = await plain.newPage()
    await drawn.goto('/new')
    await addressIn(drawn).fill('28 Mill Lane')
    await changeInAnotherTab(page, moorside)
    await Promise.all([drawn.waitForEvent('load'), send(drawn)])

    await expect(drawn.getByText(`You now work in ${MOORSIDE}.`).first()).toBeVisible()
    await expect(addressIn(drawn)).toHaveValue('28 Mill Lane')
    // No button that only a script would answer.
    await expect(drawn.getByRole('button', { name: /^(Go back to|Start again in)/ })).toHaveCount(0)
    expect(await filedIn(desk, '28 Mill Lane')).toEqual([])

    await Promise.all([drawn.waitForEvent('load'), send(drawn)])
    expect(await filedIn(desk, '28 Mill Lane')).toEqual([moorside.id])
    expect(larkfield.id).not.toBe(moorside.id)
  } finally {
    await plain.close()
  }
}

/** -012 */
const expectFrench = async (desk: Desk, page: Page): Promise<void> => {
  const cast = await priyaOfTwo(desk, 'french')
  await sentTooLate(desk, page, cast, '29 Mill Lane')

  const band = bandOn(page, 'Rien n’a été enregistré. Ce que vous avez saisi est toujours là.')
  await expect(band).toContainText(`Vous travaillez maintenant dans ${MOORSIDE}`)
  await expect(band.getByRole('button', { name: `Recommencer dans ${MOORSIDE}` })).toBeVisible()
  await band.getByRole('button', { name: `Revenir à ${LARKFIELD}` }).click()
  await expect(band).toHaveCount(0)
  await expect(addressIn(page)).toHaveValue('29 Mill Lane')
}

// ─── What it costs ──────────────────────────────────────────────────────────

/** Words of the band, which a page that will never show it does not carry. */
const BAND_WORDS = /What you typed is still here|Go back to|Start again in/

/** What a page and every script it loads hold. */
const everythingLoaded = async (page: Page, open: () => Promise<void>): Promise<string> => {
  const scripts: string[] = []
  const keep = (response: { url: () => string }) => {
    if (/\.js(\?|$)/.test(response.url())) scripts.push(response.url())
  }
  page.on('response', keep)
  await open()
  await page.waitForLoadState('load')
  page.off('response', keep)
  const bodies = scripts.map(async (url) => (await page.request.get(url)).text())
  return [await page.content(), ...(await Promise.all(bodies))].join('\n')
}

/** -013, for a person of one organisation. */
const expectNothingCarried = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await person(desk, 'owen-weight', 'Owen Price')
  await workshop(desk, LARKFIELD, [[owen, 'owner']])
  const loaded = await everythingLoaded(page, () => openAs(desk, page, owen, '/new'))
  expect(loaded).toContain('Address of the visit')
  expect(loaded).not.toMatch(BAND_WORDS)
}

/** -013, for an app without organisations. */
const expectNothingElsewhere = async (page: Page): Promise<void> => {
  const loaded = await everythingLoaded(page, async () => {
    await page.goto('/new')
    await expect(addressIn(page)).toBeVisible()
  })
  expect(loaded).toContain('Address of the visit')
  expect(loaded).not.toMatch(BAND_WORDS)
  expect(await page.content()).not.toContain('X-Sovrium-Drawn-For')
}

// ─── The criteria ───────────────────────────────────────────────────────────

const SQLITE = { databaseEngine: 'sqlite', people: [] } as const

test.describe('US-AUTH-ORGANIZATION-STALE-PAGE: A page left on another organisation says so and offers a way on', () => {
  test(
    'APP-AUTH-ORGANIZATION-STALE-001: a form sent after a switch is not filed, and a band names the second and offers two buttons',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a form filled on a page of the first workshop
      const scene = await startTenantApp(visitsDesk(), SQLITE)

      // WHEN: its reader changes to the second in another tab, then sends it
      // THEN: nothing is filed, and a band above it says where she works and what she may do
      await expectBandSaid({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-STALE-002: going back makes her work in the first without a page load, and the form is filed once',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: the band above a form that was refused
      const scene = await startTenantApp(visitsDesk(), SQLITE)

      // WHEN: she presses "Go back", then sends the form again
      // THEN: what she typed is as she left it, and it is filed once, in the first
      await expectBackInTheFirst({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-STALE-003: starting again opens the same page in the second, empty',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: the band above a form that was refused
      const scene = await startTenantApp(visitsDesk(), SQLITE)

      // WHEN: she presses "Start again" and sends another visit
      // THEN: the page is the same one, empty, and the visit is filed in the second
      await expectStartedAgain({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-STALE-004: when she no longer belongs to the first, or it is closed, the band offers only to start again',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a form of a workshop she was taken out of, and one of a workshop closed since
      const scene = await startTenantApp(visitsDesk(), SQLITE)

      // WHEN: she sends each
      // THEN: there is no way back to offer
      await expectNoWayBack({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-STALE-005: when she works in none any more, the band says so and leads to the page where she chooses',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a filled form, whose reader works in no workshop any more
      const scene = await startTenantApp(visitsDesk(), SQLITE)

      // WHEN: she sends it, then follows the band
      // THEN: it says that she works in none, offers the first, and leads to where she chooses
      await expectNoneSaid({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-STALE-006: a change that is not a form shows the sentence until she closes it, and the page shows what it showed before',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a table, two buttons, a board and a drop zone, on pages of the first workshop
      const scene = await startTenantApp(visitsDesk(), SQLITE)

      // WHEN: after a switch she edits a cell, presses each button, moves a card and drops a file
      // THEN: each time the sentence names the second, once, and stays, and nothing on the page has moved
      await expectSentenceStays({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-STALE-007: a form in a dialog and one in a drawer show the band inside, above their first field',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: the same form in a dialog and in a drawer
      const scene = await startTenantApp(visitsDesk(), SQLITE)

      // WHEN: each is sent after a switch
      // THEN: the band stands inside, and going back leaves the overlay as it was
      await expectBandInside({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-STALE-008: a file already chosen in the form is still chosen after going back',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a form with a file chosen, refused after a switch
      const scene = await startTenantApp(visitsDesk(), SQLITE)

      // WHEN: she goes back and sends it again
      // THEN: the file was still chosen, and is filed with the visit
      await expectFileKept({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-STALE-009: the band is announced to a screen reader when it appears, and focus goes to it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a form filled on a page of the first workshop
      const scene = await startTenantApp(visitsDesk(), SQLITE)

      // WHEN: it is refused after a switch
      // THEN: the band is an alert, holds the focus, and its buttons follow
      await expectBandAnnounced({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-STALE-010: in a third tab a page left on the second is refused in its turn, and told in the same way',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a page of the second workshop, open while she goes back to the first in another
      const scene = await startTenantApp(visitsDesk(), SQLITE)

      // WHEN: she sends a form from it
      // THEN: it is not filed, and its band names the two the other way round
      await expectThirdTabToldToo({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-STALE-011: without scripts the refused form comes back with what she typed and the sentence, and no button',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startTenantApp, executeQuery }) => {
      // GIVEN: a browser that runs no script, on a page of the first workshop
      const scene = await startTenantApp(visitsDesk(), SQLITE)

      // WHEN: she sends its form after a switch
      // THEN: it comes back with what she typed and the sentence, and no button that does nothing
      await expectUnscriptedAsToday({ scene, executeQuery }, page, browser)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-STALE-012: in an app in French the band and its buttons are French',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: the same app, in French
      const scene = await startTenantApp(visitsDesk({ french: true }), SQLITE)

      // WHEN: a form is refused after a switch
      // THEN: every word of the band is French
      await expectFrench({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-STALE-013: a page whose reader belongs to one organisation, and every page of an app without, weighs what it weighed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery, startServerWithSchema }) => {
      // GIVEN: a person of one workshop
      const scene = await startTenantApp(visitsDesk(), SQLITE)

      // WHEN: she opens the page of the form
      // THEN: neither the page nor a script it loads holds the band
      await expectNothingCarried({ scene, executeQuery }, page)

      // AND: nor in an app without organisations
      await scene.showPageAs(undefined)
      await startServerWithSchema(visitsDesk({ organizations: false }), {
        databaseEngine: 'sqlite',
        freshDatabase: true,
      })
      await expectNothingElsewhere(page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-STALE-014: the time picked in a booking form is still chosen when it is refused and after going back, and nothing says that it was taken',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a booking form with a time picked, on a page of the first workshop
      const scene = await startTenantApp(visitsDesk(), SQLITE)

      // WHEN: it is sent after a switch, then again once she went back
      // THEN: the band alone answers the first, the time stays chosen, and the second books it
      await expectTimeKept({ scene, executeQuery }, page)
    }
  )
})

eachDialect('Regression', (dialect) => {
  test(
    'APP-AUTH-ORGANIZATION-STALE-REGRESSION: a person who changed in one tab files nothing from the other by surprise',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, browser, startTenantApp, executeQuery, startServerWithSchema }) => {
      test.setTimeout(480_000)
      const scene = await startTenantApp(visitsDesk(), { databaseEngine: dialect, people: [] })
      const desk = { scene, executeQuery }

      await test.step('APP-AUTH-ORGANIZATION-STALE-001: the band', async () => {
        await expectBandSaid(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-STALE-002: going back', async () => {
        await expectBackInTheFirst(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-STALE-003: starting again', async () => {
        await expectStartedAgain(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-STALE-004: no way back', async () => {
        await expectNoWayBack(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-STALE-005: working in none', async () => {
        await expectNoneSaid(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-STALE-007: in a dialog and a drawer', async () => {
        await expectBandInside(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-STALE-008: a file', async () => {
        await expectFileKept(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-STALE-009: announced', async () => {
        await expectBandAnnounced(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-STALE-010: a third tab', async () => {
        await expectThirdTabToldToo(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-STALE-011: without scripts', async () => {
        await expectUnscriptedAsToday(desk, page, browser)
      })

      await test.step('APP-AUTH-ORGANIZATION-STALE-014: a time picked', async () => {
        await expectTimeKept(desk, page)
      })

      // Last on this server: it puts the page's clock in the test's hands.
      await test.step('APP-AUTH-ORGANIZATION-STALE-006: not a form', async () => {
        await expectSentenceStays(desk, page)
        await page.clock.resume()
      })

      await test.step('APP-AUTH-ORGANIZATION-STALE-012: in French', async () => {
        await scene.restart({ app: visitsDesk({ french: true }) })
        await expectFrench(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-STALE-013: what a page weighs', async () => {
        await scene.restart({ app: visitsDesk() })
        await expectNothingCarried(desk, page)
        await scene.showPageAs(undefined)
        await startServerWithSchema(visitsDesk({ organizations: false }), {
          databaseEngine: dialect,
          freshDatabase: true,
          stopPreviousFirst: true,
        })
        await expectNothingElsewhere(page)
      })
    }
  )
})
