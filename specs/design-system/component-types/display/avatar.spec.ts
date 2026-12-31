/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** How far, in pixels, a group's second disc reaches back over its first. */
const overlapOf = async (group: Locator): Promise<number> => {
  const discs = group.locator('[data-avatar-item]')
  const first = await discs.nth(0).boundingBox()
  const second = await discs.nth(1).boundingBox()
  expect(first !== null && second !== null, 'the group lays out two discs').toBe(true)
  return first!.x + first!.width - second!.x
}

/**
 * E2E specs for the `avatar` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-AVATAR
 *
 * Source: src/domain/models/app/pages/components/component-types/display/avatar.ts
 *
 * ─── EVERY CRITERION NAMES A VALUE THE RENDERER HAD TO COMPUTE ──────────────
 *
 * An avatar's whole substance is a chain of decisions — which rung of the
 * fallback to take, how many members to draw before collapsing, what the
 * overflow disc counts. `expect(avatar).toBeVisible()` passes against a
 * renderer that drew an empty grey circle for every one of them, which is
 * precisely the failure mode this type exists to prevent.
 *
 * So: derived initials are asserted as TEXT the config never contained; the
 * overflow disc is asserted to count the HIDDEN members rather than the total
 * (the two differ, and only one is the arithmetic a reader does); and the size
 * ladder is asserted as a computed box, because a size vocabulary nothing
 * measures is a vocabulary that has already drifted.
 *
 * ─── THE PART VOCABULARY ────────────────────────────────────────────────────
 *
 * `data-avatar-initials`, `data-avatar-image`, `data-avatar-status`,
 * `data-avatar-item` and `data-avatar-overflow` name the parts, in the same
 * vocabulary `design.components.avatar.parts` will restyle and the same one
 * `swatch` established with `data-token-chip`. Addressing them by class would
 * pin the recipe rather than the anatomy.
 */

const buildApp = (components: readonly unknown[]) => ({
  name: 'kit-avatar-app',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'The avatar component type' },
      components,
    },
  ],
})

/** Five people, so `max` has something to hide. */
const TEAM = [
  { label: 'Ada Lovelace' },
  { label: 'Grace Hopper' },
  { label: 'Alan Turing' },
  { label: 'Katherine Johnson' },
  { label: 'Margaret Hamilton' },
]

/**
 * APP-DESIGN-SYSTEM-COMPONENT-AVATAR-009..013 — an events app. Each event page
 * draws its attendees from `attendances` (one row per person, `attendee` a
 * user field) and its speakers from its own multi-person `speakers` field. An
 * attendance marked private is hidden from readers by the read rule.
 */
const eventPageOf = (components: readonly unknown[]) => ({
  name: 'event',
  path: '/events/:slug',
  access: 'authenticated' as const,
  collection: { table: 'events', slugField: 'slug' },
  meta: { lang: 'en-US', title: '$record.title', description: 'An event and who is coming' },
  components,
})

const eventApp = {
  name: 'events-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'events',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
        { id: 3, name: 'speakers', type: 'user' as const, allowMultiple: true },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'attendances',
      fields: [
        {
          id: 1,
          name: 'event',
          type: 'relationship' as const,
          relatedTable: 'events',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        { id: 2, name: 'attendee', type: 'user' as const },
        {
          id: 3,
          name: 'visibility',
          type: 'single-select' as const,
          options: ['public', 'private'],
        },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'eq' as const, value: 'public' } },
      },
    },
  ],
  pages: [
    eventPageOf([
      { type: 'text', element: 'h1', content: '$record.title' },
      {
        type: 'avatar',
        label: 'Attendees',
        props: { 'data-testid': 'attendees' },
        dataSource: {
          table: 'attendances',
          filter: [{ field: 'event', operator: 'eq', value: '$record.id' }],
        },
        userField: 'attendee',
        max: 5,
      },
      {
        type: 'avatar',
        label: 'Speakers',
        props: { 'data-testid': 'speakers' },
        users: '$record.speakers',
        max: 3,
      },
    ]),
  ],
}

/** The events app with one group on its event page (APP-DESIGN-SYSTEM-COMPONENT-AVATAR-013). */
const eventAppWithGroup = (group: Record<string, unknown>) => ({
  ...eventApp,
  pages: [eventPageOf([{ type: 'avatar', label: 'Attendees', ...group }])],
})

/**
 * APP-DESIGN-SYSTEM-COMPONENT-AVATAR-014 — the events app with an agenda: a
 * list of events, each row drawing its attendees as a group bound to the
 * row's attendances. `/agenda` lists both events, `/agenda-next` only the
 * first, so a read made once per row shows as one more statement on the
 * longer page.
 */
const agendaPageOf = (name: string, limit: number) => ({
  name,
  path: `/${name}`,
  access: 'authenticated' as const,
  meta: { lang: 'en-US', title: 'Agenda', description: 'Upcoming events and who is coming' },
  components: [
    {
      type: 'list' as const,
      props: { id: 'agenda' },
      dataSource: { table: 'events', sort: [{ field: 'title', direction: 'asc' as const }], limit },
      children: [
        {
          type: 'container' as const,
          props: { className: 'event-row' },
          children: [
            { type: 'text' as const, element: 'h2' as const, content: '$record.title' },
            {
              type: 'avatar' as const,
              label: 'Attendees',
              props: { 'data-testid': 'row-attendees' },
              max: 2,
              userField: 'attendee',
              dataSource: {
                table: 'attendances',
                filter: [{ field: 'event', operator: 'eq' as const, value: '$record.id' }],
              },
            },
          ],
        },
      ],
    },
  ],
})

const agendaApp = {
  ...eventApp,
  name: 'events-agenda-app',
  pages: [agendaPageOf('agenda', 10), agendaPageOf('agenda-next', 1)],
}

/** Seventeen attendees, in the order their attendances are recorded. */
const ATTENDEES = [
  'Mariam Benali',
  'Théo Garnier',
  'Inès Moreau',
  'Lucas Fontaine',
  'Camille Roux',
  'Hugo Lefèvre',
  'Chloé Mercier',
  'Nathan Girard',
  'Léa Bonnet',
  'Jules Lambert',
  'Sarah Dupuis',
  'Adam Fournier',
  'Zoé Chevalier',
  'Louis Perrin',
  'Manon Blanc',
  'Gabriel Faure',
  'Jade Rousseau',
].map((name, index) => ({
  name,
  email: `attendee${index + 1}@launch.example`,
  password: `Attending${index + 1}Pass!`,
}))

const ORGANISER = {
  email: 'organiser@launch.example',
  password: 'Organise123!',
  name: 'Olivia Marchand',
}

/** Sign every attendee up, answering their account ids in order. */
const signUpAttendees = async (
  signUp: ServerFixtures['signUp'],
  people: readonly { readonly name: string; readonly email: string; readonly password: string }[]
): Promise<readonly { readonly id: string }[]> => {
  const accounts: { readonly id: string }[] = []
  for (const person of people) accounts.push({ id: (await signUp(person)).user.id })
  return accounts
}

/** The launch evening (id 1) and a second event (id 2), as the signed-in organiser. */
const seedEvents = async (
  request: APIRequestContext,
  launch: { readonly speakers?: readonly string[] } = {}
): Promise<void> => {
  for (const fields of [
    { title: 'Launch evening', slug: 'launch-evening', ...launch },
    { title: 'Spring workshop', slug: 'spring-workshop' },
  ]) {
    const response = await request.post('/api/tables/events/records', { data: { fields } })
    expect(response.status(), await response.text()).toBe(201)
  }
}

/** Record one attendance of the launch evening per entry, as the signed-in organiser. */
const recordAttendances = async (
  request: APIRequestContext,
  rows: readonly { readonly attendee: string; readonly visibility: string }[]
): Promise<void> => {
  for (const row of rows) {
    const response = await request.post('/api/tables/attendances/records', {
      data: { fields: { event: 1, ...row } },
    })
    expect(response.status(), await response.text()).toBe(201)
  }
}

/** The statements one request for `path` cost the database. */
const statementsOf = async (request: APIRequestContext, path: string): Promise<number> => {
  const response = await request.get(path)
  expect(response.status(), path).toBe(200)
  const queries = response.headers()['x-sovrium-db-queries']
  expect(queries, 'X-Sovrium-Db-Queries missing: nothing is measured').toMatch(/^\d+$/)
  return Number(queries)
}

/**
 * The two costs of an agenda page (APP-DESIGN-SYSTEM-COMPONENT-AVATAR-014):
 * LIVE, right after a write to the attendances it reads, and ASKED AGAIN, with
 * nothing written since. The write is a private attendance of the spring
 * workshop, which the row rule hides, so the page draws exactly what it drew.
 */
const agendaStatementsLiveThenAgain = async (
  request: APIRequestContext,
  path: string,
  attendee: string
): Promise<{ readonly live: number; readonly again: number }> => {
  const written = await request.post('/api/tables/attendances/records', {
    data: { fields: { event: 2, attendee, visibility: 'private' } },
  })
  expect(written.status(), await written.text()).toBe(201)
  const live = await statementsOf(request, path)
  const again = await statementsOf(request, path)
  return { live, again }
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-AVATAR: avatar', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-001: should derive initials from the name when no picture and no initials are given',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An avatar carrying only a name — the shape a record binding
      // produces for every row whose photo column is null
      await startServerWithSchema(
        buildApp([{ type: 'avatar', label: 'Ada Lovelace', props: { 'data-testid': 'ada' } }])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const ada = page.getByTestId('ada')

      // THEN: The disc reads `AL` — two letters the config never contained, so
      // only a renderer that walked the fallback chain can produce them
      await expect(ada.locator('[data-avatar-initials]')).toHaveText('AL')

      // AND: No image was attempted, so there is no broken-image box
      await expect(ada.locator('img')).toHaveCount(0)

      // AND: The name is still the accessible one — a disc reading "AL" is
      // meaningless to a screen reader on its own
      await expect(ada).toHaveAccessibleName('Ada Lovelace')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-002: should prefer declared initials over derived ones',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A name whose derivation would give the WRONG letters, beside the
      // letters the author actually wants
      await startServerWithSchema(
        buildApp([
          {
            type: 'avatar',
            label: 'Essential Services',
            initials: 'SV',
            props: { 'data-testid': 'org' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The declared letters win. `ES` is what derivation would have
      // produced, so asserting its ABSENCE is what tells the two rungs apart
      await expect(page.getByTestId('org').locator('[data-avatar-initials]')).toHaveText('SV')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-003: should draw the picture when one is given, naming it from the label',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An avatar with a picture and a name, and no `alt` of its own
      await startServerWithSchema(
        buildApp([
          {
            type: 'avatar',
            src: '/assets/ada.avif',
            label: 'Ada Lovelace',
            props: { 'data-testid': 'ada' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const image = page.getByTestId('ada').locator('img[data-avatar-image]')

      // THEN: The picture is drawn from the declared source …
      await expect(image).toHaveAttribute('src', '/assets/ada.avif')

      // … and takes its alternative text from the name, which is the default
      // the schema documents rather than an empty `alt` a reader cannot use
      await expect(image).toHaveAttribute('alt', 'Ada Lovelace')

      // AND: The initials rung is NOT also drawn — a fallback chain that draws
      // two rungs at once is not a fallback chain
      await expect(page.getByTestId('ada').locator('[data-avatar-initials]')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-004: should draw a group as overlapping discs',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Three members and no `max`, so every one of them is drawn
      await startServerWithSchema(
        buildApp([
          {
            type: 'avatar',
            label: 'Reviewers',
            items: TEAM.slice(0, 3),
            props: { 'data-testid': 'group' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const group = page.getByTestId('group')

      // THEN: One disc per member, each with its own derived initials
      await expect(group.locator('[data-avatar-item]')).toHaveCount(3)
      await expect(group.locator('[data-avatar-item]').nth(1)).toContainText('GH')

      // AND: They OVERLAP — the second disc starts before the first one ends. A
      // group drawn as a plain row is the thing this variant is not, and that
      // overlap of the laid-out boxes is the fact that separates them
      expect(await overlapOf(group)).toBeGreaterThan(0)

      // AND: The stack answers to one name, because four discs are one thing to
      // a reader and four to the DOM
      await expect(group).toHaveAccessibleName('Reviewers')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-005: should collapse past `max` into a disc counting the HIDDEN members',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Five members, of which two may be drawn
      await startServerWithSchema(
        buildApp([
          {
            type: 'avatar',
            label: 'Reviewers',
            items: TEAM,
            max: 2,
            props: { 'data-testid': 'group' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const group = page.getByTestId('group')

      // THEN: Two discs are drawn …
      await expect(group.locator('[data-avatar-item]')).toHaveCount(2)

      // … and the overflow reads `+3`, not `+5`. Hidden versus total is the one
      // arithmetic decision this field makes, and `+5` beside two visible faces
      // is the wrong answer a reader would have to correct in their head
      await expect(group.locator('[data-avatar-overflow]')).toHaveText('+3')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-006: should draw a presence dot only when a status is declared',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same person twice — once with a presence, once saying
      // nothing about it
      await startServerWithSchema(
        buildApp([
          {
            type: 'avatar',
            label: 'Ada Lovelace',
            status: 'online',
            props: { 'data-testid': 'present' },
          },
          { type: 'avatar', label: 'Ada Lovelace', props: { 'data-testid': 'silent' } },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The declared presence draws a dot carrying its own value, so a
      // stylesheet and a spec can both tell `online` from `away`
      await expect(page.getByTestId('present').locator('[data-avatar-status]')).toHaveAttribute(
        'data-avatar-status',
        'online'
      )

      // AND: Saying nothing draws NO dot. `offline` is a statement; silence is
      // not, and a renderer that defaults one to the other invents a fact about
      // a person
      await expect(page.getByTestId('silent').locator('[data-avatar-status]')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-007: should draw the three sizes as three measurable boxes',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One avatar per rung of the ladder
      await startServerWithSchema(
        buildApp([
          { type: 'avatar', label: 'Ada Lovelace', size: 'sm', props: { 'data-testid': 'sm' } },
          {
            type: 'avatar',
            label: 'Ada Lovelace',
            size: 'default',
            props: { 'data-testid': 'md' },
          },
          { type: 'avatar', label: 'Ada Lovelace', size: 'lg', props: { 'data-testid': 'lg' } },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const box = async (id: string) => {
        const rect = await page.getByTestId(id).boundingBox()
        return rect === null ? undefined : { w: Math.round(rect.width), h: Math.round(rect.height) }
      }

      // THEN: The ladder measures 24 / 32 / 40, square at every rung — the
      // exact figures the schema names, and the reason it is a ladder rather
      // than a free length
      expect(await box('sm')).toEqual({ w: 24, h: 24 })
      expect(await box('md')).toEqual({ w: 32, h: 32 })
      expect(await box('lg')).toEqual({ w: 40, h: 40 })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-008: should name its parts as shadcn/ui does, beside the part names it already carries',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The three shapes an avatar takes — a picture with a presence at
      // the largest rung, initials at the smallest, and a group past its `max`
      await startServerWithSchema(
        buildApp([
          {
            type: 'avatar',
            src: '/assets/ada.avif',
            label: 'Ada Lovelace',
            status: 'online',
            size: 'lg',
            props: { 'data-testid': 'pictured' },
          },
          {
            type: 'avatar',
            label: 'Grace Hopper',
            size: 'sm',
            props: { 'data-testid': 'lettered' },
          },
          {
            type: 'avatar',
            label: 'Reviewers',
            items: TEAM,
            max: 2,
            props: { 'data-testid': 'group' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const pictured = page.getByTestId('pictured')
      const lettered = page.getByTestId('lettered')
      const group = page.getByTestId('group')

      // THEN: Each root is an `avatar` stating its rung of the ladder — the
      // declared one, so a renderer that stamped one size on every disc fails
      await expect(pictured).toHaveAttribute('data-slot', 'avatar')
      await expect(pictured).toHaveAttribute('data-size', 'lg')
      await expect(lettered).toHaveAttribute('data-slot', 'avatar')
      await expect(lettered).toHaveAttribute('data-size', 'sm')

      // AND: The picture, the initials and the presence dot name their parts,
      // and each is the SAME element the old part name marks — the slot is
      // added beside `data-avatar-*`, never instead of it
      await expect(pictured.locator('img[data-avatar-image]')).toHaveAttribute(
        'data-slot',
        'avatar-image'
      )
      await expect(lettered.locator('[data-avatar-initials]')).toHaveAttribute(
        'data-slot',
        'avatar-fallback'
      )
      await expect(lettered.locator('[data-slot="avatar-fallback"]')).toHaveText('GH')
      await expect(pictured.locator('[data-avatar-status]')).toHaveAttribute(
        'data-slot',
        'avatar-badge'
      )

      // AND: A group is an `avatar-group`, each drawn member is an `avatar` in
      // its own right, and the overflow disc is the `avatar-group-count`
      // reading the hidden members
      await expect(group).toHaveAttribute('data-slot', 'avatar-group')
      await expect(group.locator('[data-avatar-item][data-slot="avatar"]')).toHaveCount(2)
      await expect(group.locator('[data-slot="avatar-group-count"]')).toHaveText('+3')
      await expect(group.locator('[data-avatar-overflow]')).toHaveAttribute(
        'data-slot',
        'avatar-group-count'
      )
    }
  )

  // ── a group read from records ────────────────────────────────────────────
  //
  // An event page shows who is coming: five faces and "+12". The members come
  // from the event's attendances (`dataSource` + `userField`) or from a
  // multi-person field of the event itself (`users`), each person drawn from
  // her account. The count is taken after the reader's read rules, so "+N"
  // never reveals a row she cannot read.

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-009: a group bound to an event’s attendances draws the first max people from their accounts and a +N disc counting the rest, each person once even when two rows name her',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedMember }) => {
      // GIVEN: 17 people attend the launch evening, and Mariam's attendance
      // was recorded twice
      await startServerWithSchema(eventApp)
      const attendees = await signUpAttendees(signUp, ATTENDEES)
      await createAuthenticatedMember(ORGANISER)
      await seedEvents(page.request)
      await recordAttendances(page.request, [
        ...attendees.map((attendee) => ({ attendee: attendee.id, visibility: 'public' })),
        { attendee: attendees[0]!.id, visibility: 'public' },
      ])

      // WHEN: the organiser opens the event page
      await page.goto('/events/launch-evening')
      const group = page.getByTestId('attendees')

      // THEN: five discs and "+12" — 17 people, not 18 rows
      await expect(group.locator('[data-avatar-item]')).toHaveCount(5)
      await expect(group.locator('[data-avatar-overflow]')).toHaveText('+12')

      // AND: each disc is a person drawn from her account: her initials, her
      // name as its accessible name
      const first = group.locator('[data-avatar-item]').first()
      await expect(first.locator('[data-avatar-initials]')).toHaveText('MB')
      await expect(first).toHaveAccessibleName('Mariam Benali')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-010: an attendance the reader may not read is neither drawn nor counted in the +N disc, and its person’s name never reaches the page',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedMember }) => {
      // GIVEN: of the 17 attendances, three are private — the read rule shows
      // the reader only the public ones
      await startServerWithSchema(eventApp)
      const attendees = await signUpAttendees(signUp, ATTENDEES)
      await createAuthenticatedMember(ORGANISER)
      await seedEvents(page.request)
      await recordAttendances(
        page.request,
        attendees.map((attendee, index) => ({
          attendee: attendee.id,
          visibility: index >= 14 ? 'private' : 'public',
        }))
      )

      // AND (control): the records API answers the reader 14 attendances
      const readable = await page.request.get('/api/tables/attendances/records?limit=100')
      expect(((await readable.json()) as { records: unknown[] }).records).toHaveLength(14)

      // WHEN: she opens the event page
      await page.goto('/events/launch-evening')
      const group = page.getByTestId('attendees')

      // THEN: five discs and "+9" — 14 readable people, never "+12"
      await expect(group.locator('[data-avatar-item]')).toHaveCount(5)
      await expect(group.locator('[data-avatar-overflow]')).toHaveText('+9')

      // AND: the three private attendees' names appear nowhere in the page
      for (const hidden of ATTENDEES.slice(14)) {
        await expect(page.locator('body')).not.toContainText(hidden.name)
        expect(await page.content()).not.toContain(hidden.name)
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-011: each disc of a bound group names its person in a tooltip, on pointer hover and on keyboard focus',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedMember }) => {
      // GIVEN: the launch evening and its 17 attendees
      await startServerWithSchema(eventApp)
      const attendees = await signUpAttendees(signUp, ATTENDEES)
      await createAuthenticatedMember(ORGANISER)
      await seedEvents(page.request)
      await recordAttendances(
        page.request,
        attendees.map((attendee) => ({ attendee: attendee.id, visibility: 'public' }))
      )
      await page.goto('/events/launch-evening')
      const discs = page.getByTestId('attendees').locator('[data-avatar-item]')

      // WHEN: the pointer rests on the second disc
      await discs.nth(1).hover()

      // THEN: a tooltip names that person
      await expect(page.getByRole('tooltip')).toHaveText('Théo Garnier')

      // WHEN: the keyboard moves focus to the third disc
      await page.mouse.move(0, 0)
      await discs.nth(2).focus()

      // THEN: the tooltip names her instead
      await expect(page.getByRole('tooltip')).toHaveText('Inès Moreau')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-012: users: $record.attendees draws the people of a multi-person field of the bound record, each from her account, with max and +N as for items',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedMember }) => {
      // GIVEN: the launch evening names five of its speakers in its own
      // multi-person `speakers` field
      await startServerWithSchema(eventApp)
      const attendees = await signUpAttendees(signUp, ATTENDEES.slice(0, 5))
      await createAuthenticatedMember(ORGANISER)
      await seedEvents(page.request, { speakers: attendees.map((attendee) => attendee.id) })

      // WHEN: the organiser opens the event page
      await page.goto('/events/launch-evening')
      const speakers = page.getByTestId('speakers')

      // THEN: three discs named after the first three speakers, and "+2"
      await expect(speakers.locator('[data-avatar-item]')).toHaveCount(3)
      await expect(speakers.locator('[data-avatar-item]').nth(0)).toHaveAccessibleName(
        'Mariam Benali'
      )
      await expect(speakers.locator('[data-avatar-item]').nth(2)).toHaveAccessibleName(
        'Inès Moreau'
      )
      await expect(speakers.locator('[data-avatar-overflow]')).toHaveText('+2')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-013: a group declaring two of items, dataSource and users, or a dataSource without userField, is refused at boot, naming the keys',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the event page's group, given a second source of members
      const bound = {
        dataSource: {
          table: 'attendances',
          filter: [{ field: 'event', operator: 'eq', value: '$record.id' }],
        },
        userField: 'attendee',
      }

      // WHEN: each app boots
      // THEN: items beside dataSource is refused, naming both
      await expect(
        startServerWithSchema(eventAppWithGroup({ ...bound, items: [{ label: 'Ada Lovelace' }] }))
      ).rejects.toThrow(/items[\s\S]*dataSource|dataSource[\s\S]*items/)

      // AND: users beside dataSource is refused, naming both
      await expect(
        startServerWithSchema(eventAppWithGroup({ ...bound, users: '$record.speakers' }))
      ).rejects.toThrow(/users[\s\S]*dataSource|dataSource[\s\S]*users/)

      // AND: a dataSource with no userField is refused, naming userField
      await expect(
        startServerWithSchema(eventAppWithGroup({ dataSource: bound.dataSource }))
      ).rejects.toThrow(/userField/)

      // AND (control): the bound group alone boots
      await startServerWithSchema(eventAppWithGroup(bound))
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-014: a group bound to the attendances of each row of a list draws that row’s people, with max and +N, at a cost that does not grow with the rows',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedMember }) => {
      // GIVEN: an agenda listing two events; three people attend the launch
      // evening, one the spring workshop. Its own spawn boot: the statement
      // count is read from the process environment.
      await startServerWithSchema(agendaApp, {
        mode: 'spawn',
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      const attendees = await signUpAttendees(signUp, ATTENDEES.slice(0, 4))
      await createAuthenticatedMember(ORGANISER)
      await seedEvents(page.request)
      for (const [event, attendee] of [
        [1, attendees[0]!.id],
        [1, attendees[1]!.id],
        [1, attendees[2]!.id],
        [2, attendees[3]!.id],
      ] as const) {
        const response = await page.request.post('/api/tables/attendances/records', {
          data: { fields: { event, attendee, visibility: 'public' } },
        })
        expect(response.status(), await response.text()).toBe(201)
      }

      // WHEN: the organiser opens the agenda
      await page.goto('/agenda')
      const rowOf = (title: string) =>
        page.locator('#agenda .event-row').filter({ hasText: title }).getByTestId('row-attendees')

      // THEN: the launch evening row draws its first two people from their
      // accounts and a +1 disc for the third, never one disc named after the label
      const launch = rowOf('Launch evening')
      await expect(launch.locator('[data-avatar-item]')).toHaveCount(2)
      await expect(launch.locator('[data-avatar-item]').nth(0)).toHaveAccessibleName(
        'Mariam Benali'
      )
      await expect(launch.locator('[data-avatar-item]').nth(1)).toHaveAccessibleName('Théo Garnier')
      await expect(launch.locator('[data-avatar-initials]').first()).toHaveText('MB')
      await expect(launch.locator('[data-avatar-overflow]')).toHaveText('+1')

      // AND: the spring workshop row draws only its own attendee, with no +N
      const workshop = rowOf('Spring workshop')
      await expect(workshop.locator('[data-avatar-item]')).toHaveCount(1)
      await expect(workshop.locator('[data-avatar-item]')).toHaveAccessibleName('Lucas Fontaine')
      await expect(workshop.locator('[data-avatar-initials]')).toHaveText('LF')
      await expect(workshop.locator('[data-avatar-overflow]')).toHaveCount(0)

      // AND: two rows cost the database the same statements as one, read
      // live after a write to the attendances and asked again: the groups are
      // read once for the page, never once per row (warm against warm: the
      // session's first read of each page is burnt first)
      await statementsOf(page.request, '/agenda-next')
      await statementsOf(page.request, '/agenda')
      const hidden = attendees[3]!.id
      const one = await agendaStatementsLiveThenAgain(page.request, '/agenda-next', hidden)
      const two = await agendaStatementsLiveThenAgain(page.request, '/agenda', hidden)
      expect(two.live, `live: one row ${one.live} statements, two rows ${two.live}`).toBe(one.live)
      expect(two.again, `again: one row ${one.again}, two rows ${two.again}`).toBe(one.again)
      expect(two.again).toBeLessThanOrEqual(two.live)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AVATAR-REGRESSION: an author draws people, a group and a presence',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedMember }) => {
      await test.step('Setup: a page carrying every avatar shape at once', async () => {
        await startServerWithSchema(
          buildApp([
            { type: 'avatar', label: 'Ada Lovelace', props: { 'data-testid': 'derived' } },
            {
              type: 'avatar',
              label: 'Essential Services',
              initials: 'SV',
              props: { 'data-testid': 'declared' },
            },
            {
              type: 'avatar',
              src: '/assets/ada.avif',
              label: 'Ada Lovelace',
              props: { 'data-testid': 'pictured' },
            },
            {
              type: 'avatar',
              label: 'Reviewers',
              items: TEAM,
              max: 2,
              props: { 'data-testid': 'group' },
            },
            {
              type: 'avatar',
              label: 'Ada Lovelace',
              status: 'online',
              size: 'lg',
              props: { 'data-testid': 'present' },
            },
          ])
        )
        await page.goto('/kit')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-001: initials derived from the name', async () => {
        await expect(page.getByTestId('derived').locator('[data-avatar-initials]')).toHaveText('AL')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-002: declared initials win', async () => {
        await expect(page.getByTestId('declared').locator('[data-avatar-initials]')).toHaveText(
          'SV'
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-003: the picture takes its alt from the name', async () => {
        const image = page.getByTestId('pictured').locator('img[data-avatar-image]')
        await expect(image).toHaveAttribute('alt', 'Ada Lovelace')
        await expect(page.getByTestId('pictured').locator('[data-avatar-initials]')).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-004: the group overlaps', async () => {
        expect(await overlapOf(page.getByTestId('group'))).toBeGreaterThan(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-005: the overflow counts the hidden members', async () => {
        const group = page.getByTestId('group')
        await expect(group.locator('[data-avatar-item]')).toHaveCount(2)
        await expect(group.locator('[data-avatar-overflow]')).toHaveText('+3')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-006: the presence dot carries its value', async () => {
        await expect(page.getByTestId('present').locator('[data-avatar-status]')).toHaveAttribute(
          'data-avatar-status',
          'online'
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-007: `lg` measures 40px square', async () => {
        const rect = await page.getByTestId('present').boundingBox()
        expect(rect === null ? undefined : Math.round(rect.width)).toBe(40)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-008: the parts carry shadcn/ui names', async () => {
        const present = page.getByTestId('present')
        await expect(present).toHaveAttribute('data-slot', 'avatar')
        await expect(present).toHaveAttribute('data-size', 'lg')
        await expect(present.locator('[data-avatar-status]')).toHaveAttribute(
          'data-slot',
          'avatar-badge'
        )
        await expect(
          page.getByTestId('pictured').locator('img[data-avatar-image]')
        ).toHaveAttribute('data-slot', 'avatar-image')
        await expect(page.getByTestId('derived').locator('[data-avatar-initials]')).toHaveAttribute(
          'data-slot',
          'avatar-fallback'
        )
        const group = page.getByTestId('group')
        await expect(group).toHaveAttribute('data-slot', 'avatar-group')
        await expect(group.locator('[data-avatar-item][data-slot="avatar"]')).toHaveCount(2)
        await expect(group.locator('[data-slot="avatar-group-count"]')).toHaveText('+3')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-013: two sources of members are refused at boot', async () => {
        await expect(
          startServerWithSchema(
            eventAppWithGroup({
              dataSource: { table: 'attendances' },
              userField: 'attendee',
              items: [{ label: 'Ada Lovelace' }],
            })
          )
        ).rejects.toThrow(/items[\s\S]*dataSource|dataSource[\s\S]*items/)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-009: a group read from attendances draws five faces and +N', async () => {
        await startServerWithSchema(eventApp, { freshDatabase: true })
        const attendees = await signUpAttendees(signUp, ATTENDEES)
        await createAuthenticatedMember(ORGANISER)
        await seedEvents(page.request, {
          speakers: attendees.slice(0, 5).map((attendee) => attendee.id),
        })
        await recordAttendances(
          page.request,
          attendees.map((attendee, index) => ({
            attendee: attendee.id,
            visibility: index >= 14 ? 'private' : 'public',
          }))
        )
        await page.goto('/events/launch-evening')
        const attending = page.getByTestId('attendees')
        await expect(attending.locator('[data-avatar-item]')).toHaveCount(5)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-010: a private attendance is neither drawn nor counted', async () => {
        await expect(page.getByTestId('attendees').locator('[data-avatar-overflow]')).toHaveText(
          '+9'
        )
        expect(await page.content()).not.toContain(ATTENDEES[16]!.name)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-011: a disc names its person in a tooltip on hover', async () => {
        await page.getByTestId('attendees').locator('[data-avatar-item]').nth(1).hover()
        await expect(page.getByRole('tooltip')).toHaveText('Théo Garnier')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-012: users draws the speakers of the event', async () => {
        const speakers = page.getByTestId('speakers')
        await expect(speakers.locator('[data-avatar-item]')).toHaveCount(3)
        await expect(speakers.locator('[data-avatar-overflow]')).toHaveText('+2')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AVATAR-014: a group in each row of a list draws that row’s people, read once for the page', async () => {
        await startServerWithSchema(agendaApp, {
          freshDatabase: true,
          mode: 'spawn',
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        const attendees = await signUpAttendees(signUp, ATTENDEES.slice(0, 4))
        await createAuthenticatedMember(ORGANISER)
        await seedEvents(page.request)
        for (const [event, attendee] of [
          [1, attendees[0]!.id],
          [1, attendees[1]!.id],
          [1, attendees[2]!.id],
          [2, attendees[3]!.id],
        ] as const) {
          const response = await page.request.post('/api/tables/attendances/records', {
            data: { fields: { event, attendee, visibility: 'public' } },
          })
          expect(response.status(), await response.text()).toBe(201)
        }
        await page.goto('/agenda')
        const rowOf = (title: string) =>
          page.locator('#agenda .event-row').filter({ hasText: title }).getByTestId('row-attendees')
        const launch = rowOf('Launch evening')
        await expect(launch.locator('[data-avatar-item]')).toHaveCount(2)
        await expect(launch.locator('[data-avatar-item]').nth(0)).toHaveAccessibleName(
          'Mariam Benali'
        )
        await expect(launch.locator('[data-avatar-overflow]')).toHaveText('+1')
        await expect(rowOf('Spring workshop').locator('[data-avatar-item]')).toHaveAccessibleName(
          'Lucas Fontaine'
        )
        await statementsOf(page.request, '/agenda-next')
        await statementsOf(page.request, '/agenda')
        const hidden = attendees[3]!.id
        const one = await agendaStatementsLiveThenAgain(page.request, '/agenda-next', hidden)
        const two = await agendaStatementsLiveThenAgain(page.request, '/agenda', hidden)
        expect(two.live, `live: one row ${one.live}, two rows ${two.live}`).toBe(one.live)
        expect(two.again, `again: one row ${one.again}, two rows ${two.again}`).toBe(one.again)
        expect(two.again).toBeLessThanOrEqual(two.live)
      })
    }
  )
})
