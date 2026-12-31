/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `visibility.data` — the gate on the records of another table.
 *
 * Source: src/domain/models/app/pages/components/visibility.ts (`VisibilitySchema.data`)
 * Source: src/domain/models/app/pages/components/visibility-data.ts (`DataVisibilitySchema`)
 * User Story: docs/user-stories/as-developer/pages/access/component-data-gate.md
 *
 * ─── EVERY GATE IS READ IN THE SERVED BYTES ────────────────────────────────
 *
 * A CSS hide passes every box assertion, so each criterion reads the HTML the
 * server sent and looks for the link's label AND its address: an excluded
 * component leaves neither in the source.
 *
 * ─── THE SECURITY CRITERIA COMPARE TWO READERS ON ONE PAGE ─────────────────
 *
 * `-006`, `-007` and `-008` each assert, for the reader who may not know, that
 * BOTH halves of a gate are absent, and, for an administrator on the same page
 * and the same data, that the matching half is drawn. Without the second
 * reader an absence proves nothing: a build that drew no gated component at
 * all would pass. Each page also carries one gate the restricted reader IS
 * allowed to answer, so her absences are the gate's and not a broken page.
 */

const ADMIN = { email: 'ines@seatdesk.example', password: 'InesRuns123!', name: 'Inès Morel' }
const ALICE = { email: 'alice@seatdesk.example', password: 'AliceJoins123!', name: 'Alice Martin' }
const BOB = { email: 'bob@seatdesk.example', password: 'BobJoins123!', name: 'Bob Girard' }

/** The UTC calendar day `$today` resolves to on the server. */
const utcDay = (offsetDays: number): string =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)

type Filter = { readonly field: string; readonly operator: string; readonly value?: unknown }

/** One gated link: its label and its address are the strings the bytes are searched for. */
const gatedLink = (
  label: string,
  href: string,
  data: { readonly table: string; readonly filter?: readonly Filter[]; readonly exists?: boolean }
) => ({
  type: 'link' as const,
  content: label,
  props: { href },
  visibility: { data },
})

const SEATS_LEFT = [{ field: 'seats_left', operator: 'gt', value: 0 }] as const

/**
 * The seat desk: one public page whose every gated link sits INSIDE a
 * container, so each criterion also holds the gate at depth.
 */
const seatDeskApp = (gates?: {
  readonly settingsTable?: string
  readonly settingsFilter?: readonly Filter[]
}) => ({
  name: 'seat-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'settings',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'seats_left', type: 'integer' as const },
      ],
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'profiles',
      fields: [
        { id: 1, name: 'bio', type: 'single-line-text' as const },
        { id: 2, name: 'owner', type: 'created-by' as const },
      ],
      permissions: { read: 'all' as const, create: 'authenticated' as const },
    },
    {
      id: 3,
      name: 'lives',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'starts_on', type: 'date' as const },
      ],
      permissions: { read: 'all' as const, create: ['admin'] },
    },
    {
      id: 4,
      name: 'ledgers',
      fields: [{ id: 1, name: 'period', type: 'single-line-text' as const }],
      permissions: { read: ['admin'], create: ['admin'] },
    },
    {
      id: 5,
      name: 'journal',
      fields: [
        { id: 1, name: 'entry', type: 'single-line-text' as const },
        { id: 2, name: 'created_by', type: 'created-by' as const },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'created_by', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
    {
      id: 6,
      name: 'cases',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'sealed', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin'],
        fields: [{ field: 'sealed', read: ['admin'], write: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Seat desk', description: 'Join the next cohort' },
      components: [
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'desk' },
          children: [
            { type: 'text' as const, element: 'h1' as const, content: 'Next cohort' },
            gatedLink('Ask for a seat', '/apply', {
              table: gates?.settingsTable ?? 'settings',
              filter: gates?.settingsFilter ?? SEATS_LEFT,
            }),
            gatedLink('Join (paid)', '/pay', {
              table: gates?.settingsTable ?? 'settings',
              filter: gates?.settingsFilter ?? SEATS_LEFT,
              exists: false,
            }),
            gatedLink('Finish your profile', '/profile/new', {
              table: 'profiles',
              filter: [{ field: 'owner', operator: 'eq', value: '$currentUser.id' }],
              exists: false,
            }),
            gatedLink('Edit your profile', '/profile/edit', {
              table: 'profiles',
              filter: [{ field: 'owner', operator: 'eq', value: '$currentUser.id' }],
            }),
            gatedLink('Live this week', '/live', {
              table: 'lives',
              filter: [
                { field: 'starts_on', operator: 'gte', value: '$today-1d' },
                { field: 'starts_on', operator: 'lte', value: '$today+7d' },
              ],
            }),
            gatedLink('Ledger open', '/ledger', { table: 'ledgers' }),
            gatedLink('No ledger yet', '/ledger/new', { table: 'ledgers', exists: false }),
            gatedLink('Your journal', '/journal', { table: 'journal' }),
            gatedLink('Start your journal', '/journal/new', { table: 'journal', exists: false }),
            gatedLink('Cases on file', '/cases', { table: 'cases' }),
            gatedLink('Sealed case on file', '/cases/sealed', {
              table: 'cases',
              filter: [{ field: 'sealed', operator: 'eq', value: 'Vermilion' }],
            }),
            gatedLink('No sealed case', '/cases/clear', {
              table: 'cases',
              filter: [{ field: 'sealed', operator: 'eq', value: 'Vermilion' }],
              exists: false,
            }),
          ],
        },
      ],
    },
  ],
})

/**
 * A list of cohorts whose row template carries a data gate on the waitlist,
 * comparing the entry's cohort to `cohortValue`.
 */
const cohortsApp = (cohortValue: string) => ({
  name: 'cohort-desk',
  tables: [
    {
      id: 1,
      name: 'cohorts',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'waitlist',
      fields: [{ id: 1, name: 'cohort', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'cohorts',
      path: '/',
      meta: { lang: 'en-US', title: 'Cohorts', description: 'Pick a cohort' },
      components: [
        {
          type: 'list' as const,
          dataSource: { table: 'cohorts' },
          children: [
            { type: 'text' as const, content: '$record.label' },
            gatedLink('Join the waitlist', '/waitlist', {
              table: 'waitlist',
              filter: [{ field: 'cohort', operator: 'eq', value: cohortValue }],
              exists: false,
            }),
          ],
        },
      ],
    },
  ],
})

/** The home page's bytes, as the current session receives them. */
const homeHtml = async (page: Page): Promise<string> => {
  const response = await page.request.get('/')
  expect(response.status()).toBe(200)
  return response.text()
}

/** Whether the served bytes carry the link: its label AND its address, never one without the other. */
const expectDrawn = (html: string, label: string, href: string): void => {
  expect(html).toContain(label)
  expect(html).toContain(`href="${href}"`)
}

/** An excluded link leaves neither its label nor its address in the source. */
const expectExcluded = (html: string, label: string, href: string): void => {
  expect(html).not.toContain(label)
  expect(html).not.toContain(`href="${href}"`)
}

test.describe('US-PAGES-ACCESS-COMPONENT-DATA-GATE: Component data gate', () => {
  test(
    'APP-PAGES-DATA-GATE-001: should render a component while a record matches, and leave it out of the HTML once none does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The settings row holds seven seats, and the seat request is gated
      // on `seats_left gt 0` with `exists` left to its default
      await startServerWithSchema(seatDeskApp())
      await executeQuery("INSERT INTO settings (label, seats_left) VALUES ('main', 7)")

      // WHEN: A visitor opens the page
      const open = await homeHtml(page)

      // THEN: The seat request is in the bytes, label and address, inside the
      // section that frames it
      expectDrawn(open, 'Ask for a seat', '/apply')
      await page.goto('/')
      await expect(
        page.getByTestId('desk').getByRole('link', { name: 'Ask for a seat' })
      ).toBeVisible()

      // WHEN: The last seat is taken
      await executeQuery("UPDATE settings SET seats_left = 0 WHERE label = 'main'")

      // THEN: The seat request is gone from the source, not hidden. A CSS hide
      // would leave the label and the link to /apply for anyone reading HTML.
      const full = await homeHtml(page)
      expectExcluded(full, 'Ask for a seat', '/apply')

      // AND: the frame is still drawn: the gate removed one child, not the
      // section it sits in
      expect(full).toContain('Next cohort')
    }
  )

  test(
    'APP-PAGES-DATA-GATE-002: should render an exists: false component while no record matches, and leave it out once one does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The same page: the paid alternative carries the same filter with
      // `exists: false`
      await startServerWithSchema(seatDeskApp())
      await executeQuery("INSERT INTO settings (label, seats_left) VALUES ('main', 0)")

      // WHEN: A visitor opens the page while no seat is left
      const full = await homeHtml(page)

      // THEN: The paid alternative is drawn and the seat request is not: the two
      // halves of one question, each answered once
      expectDrawn(full, 'Join (paid)', '/pay')
      expectExcluded(full, 'Ask for a seat', '/apply')

      // WHEN: Seats are released again
      await executeQuery("UPDATE settings SET seats_left = 3 WHERE label = 'main'")

      // THEN: The halves swap. A gate that ignored `exists` would draw the same
      // half both times, or both halves at once.
      const open = await homeHtml(page)
      expectDrawn(open, 'Ask for a seat', '/apply')
      expectExcluded(open, 'Join (paid)', '/pay')
    }
  )

  test(
    'APP-PAGES-DATA-GATE-003: should move a signed-in reader’s answer after a write between two of her page loads',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Seven seats, an administrator who manages them, and a member who
      // reads the page signed in. A signed-in reader's page reads may be kept and
      // served again; this criterion holds the gate to the same promise as any
      // kept read: a write to its table moves the answer.
      await startServerWithSchema(seatDeskApp())
      await createAuthenticatedAdmin(ADMIN)
      const created = await page.request.post('/api/tables/settings/records', {
        data: { label: 'main', seats_left: 7 },
      })
      expect(created.ok()).toBe(true)
      const { id } = (await created.json()) as { id: string | number }
      await createAuthenticatedMember(ALICE)

      // WHEN: The member opens the page twice, nothing written in between
      expectDrawn(await homeHtml(page), 'Ask for a seat', '/apply')
      expectDrawn(await homeHtml(page), 'Ask for a seat', '/apply')

      // AND: the administrator takes the last seat through the records API
      await signIn(ADMIN)
      const patched = await page.request.patch(`/api/tables/settings/records/${id}`, {
        data: { seats_left: 0 },
      })
      expect(patched.ok()).toBe(true)

      // THEN: The member's next load answers the new state: the paid alternative,
      // and no seat request. An answer kept from her earlier loads would still
      // offer a seat that no longer exists.
      await signIn(ALICE)
      const after = await homeHtml(page)
      expectDrawn(after, 'Join (paid)', '/pay')
      expectExcluded(after, 'Ask for a seat', '/apply')
    }
  )

  test(
    'APP-PAGES-DATA-GATE-004: should answer a filter naming the reader for each reader, and leave the gate out for a visitor',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, signIn, signOut }) => {
      // GIVEN: Alice has written her profile and Bob has not. Both gates filter
      // `owner eq $currentUser.id`; the prompt is `exists: false`.
      await startServerWithSchema(seatDeskApp())
      await createAuthenticatedMember(BOB)
      await createAuthenticatedMember(ALICE)
      const written = await page.request.post('/api/tables/profiles/records', {
        data: { bio: 'Product designer in Lyon' },
      })
      expect(written.ok()).toBe(true)

      // WHEN: Alice opens the page
      const alice = await homeHtml(page)

      // THEN: She is offered to edit her profile, never to finish it
      expectDrawn(alice, 'Edit your profile', '/profile/edit')
      expectExcluded(alice, 'Finish your profile', '/profile/new')

      // WHEN: Bob opens the same page
      await signIn(BOB)
      const bob = await homeHtml(page)

      // THEN: The answer is his own. A gate answered once for the page, or kept
      // from Alice's load, would show him hers.
      expectDrawn(bob, 'Finish your profile', '/profile/new')
      expectExcluded(bob, 'Edit your profile', '/profile/edit')

      // WHEN: A visitor opens it: a filter naming the reader has no reader to name
      await signOut()
      const visitor = await homeHtml(page)

      // THEN: Both halves fail closed, and the page itself answers 200 (checked
      // by `homeHtml`), not 401: a gate decides a component, never the page
      expectExcluded(visitor, 'Finish your profile', '/profile/new')
      expectExcluded(visitor, 'Edit your profile', '/profile/edit')
      expect(visitor).toContain('Next cohort')
    }
  )

  test(
    'APP-PAGES-DATA-GATE-005: should answer a filter naming a relative date against the day of the request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: One live session, held a month ago. The banner's filter keeps the
      // sessions from yesterday to a week ahead (`$today-1d` … `$today+7d`), so
      // a request near midnight still counts a session dated today.
      await startServerWithSchema(seatDeskApp())
      await executeQuery(
        `INSERT INTO lives (title, starts_on) VALUES ('October kickoff', '${utcDay(-30)}')`
      )

      // WHEN: A visitor opens the page
      // THEN: No session falls in the window, so the banner is left out. A token
      // left unresolved compares as text and matches nothing too, which is why
      // the next half is the criterion's other leg.
      expectExcluded(await homeHtml(page), 'Live this week', '/live')

      // WHEN: A session dated today is added
      await executeQuery(
        `INSERT INTO lives (title, starts_on) VALUES ('Cohort Q&A', '${utcDay(0)}')`
      )

      // THEN: The banner is drawn: the tokens were resolved to the request's day
      expectDrawn(await homeHtml(page), 'Live this week', '/live')
    }
  )

  test(
    'APP-PAGES-DATA-GATE-006: should leave a gate on a table the reader may not read out in both polarities',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: A ledger only administrators may read holds one row. The page
      // offers "Ledger open" while one exists and "No ledger yet" while none does.
      await startServerWithSchema(seatDeskApp())
      await executeQuery("INSERT INTO settings (label, seats_left) VALUES ('main', 7)")
      await executeQuery("INSERT INTO ledgers (period) VALUES ('2026-Q4')")
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedMember(ALICE)

      // WHEN: The member opens the page
      const member = await homeHtml(page)

      // THEN: Neither half is drawn. "No ledger yet" would read "you may not
      // know" as "there is none", and "Ledger open" would tell her a row exists
      // in a table she may not read.
      expectExcluded(member, 'Ledger open', '/ledger')
      expectExcluded(member, 'No ledger yet', '/ledger/new')

      // AND: her page still works and her other gates still answer, so the
      // absences above are this gate's, not a broken page
      expectDrawn(member, 'Ask for a seat', '/apply')

      // WHEN: The administrator opens the same page on the same data
      await signIn(ADMIN)
      const admin = await homeHtml(page)

      // THEN: The control: the gate does answer for a reader allowed to ask
      expectDrawn(admin, 'Ledger open', '/ledger')
      expectExcluded(admin, 'No ledger yet', '/ledger/new')
    }
  )

  test(
    'APP-PAGES-DATA-GATE-007: should count only the records the reader’s row rules let her read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, signIn }) => {
      // GIVEN: Each person reads only the journal entries she wrote. Alice has
      // written one; Bob has written none.
      await startServerWithSchema(seatDeskApp())
      await createAuthenticatedMember(BOB)
      await createAuthenticatedMember(ALICE)
      const entry = await page.request.post('/api/tables/journal/records', {
        data: { entry: 'Week one: met the cohort' },
      })
      expect(entry.ok()).toBe(true)

      // WHEN: Alice opens the page
      const alice = await homeHtml(page)

      // THEN: Her own entry counts
      expectDrawn(alice, 'Your journal', '/journal')
      expectExcluded(alice, 'Start your journal', '/journal/new')

      // WHEN: Bob opens it. A row exists in the table, but not one he may read.
      await signIn(BOB)
      const bob = await homeHtml(page)

      // THEN: He is invited to start his own, and never told that someone else's
      // entry exists. A gate asked with the server's rights would draw "Your
      // journal" for him.
      expectDrawn(bob, 'Start your journal', '/journal/new')
      expectExcluded(bob, 'Your journal', '/journal')
    }
  )

  test(
    'APP-PAGES-DATA-GATE-008: should leave a gate filtering on a field the reader may not read out in both polarities',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Members read the cases table, but its `sealed` field is for
      // administrators only. One case is sealed "Vermilion".
      await startServerWithSchema(seatDeskApp())
      await executeQuery(
        "INSERT INTO cases (title, sealed) VALUES ('Morel v. Girard', 'Vermilion')"
      )
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedMember(ALICE)

      // WHEN: The member opens the page
      const member = await homeHtml(page)

      // THEN: Neither half of the sealed gate is drawn. Either one would answer
      // "is some case sealed Vermilion?" for a reader who may not read `sealed`,
      // and a page of such gates would read the hidden field value by value.
      expectExcluded(member, 'Sealed case on file', '/cases/sealed')
      expectExcluded(member, 'No sealed case', '/cases/clear')
      expect(member).not.toContain('Vermilion')

      // AND: a gate on the same table that names no hidden field still answers
      // for her, so the absences are the field's, not the table's
      expectDrawn(member, 'Cases on file', '/cases')

      // WHEN: The administrator opens the same page
      await signIn(ADMIN)
      const admin = await homeHtml(page)

      // THEN: The control: the sealed gate answers for a reader allowed to read it
      expectDrawn(admin, 'Sealed case on file', '/cases/sealed')
      expectExcluded(admin, 'No sealed case', '/cases/clear')
    }
  )

  test(
    'APP-PAGES-DATA-GATE-009: should refuse at boot a gate on an undeclared table or a field the table lacks, naming it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The seat desk, with its seat gates spoiled one way at a time.
      // Either spoil is silent at runtime: the gate matches nothing, so the
      // `exists: false` half shows forever and the page looks complete.

      // WHEN: The gate names a table the app does not declare
      // THEN: The boot is refused, naming the table
      await expect(
        startServerWithSchema(seatDeskApp({ settingsTable: 'setings' }))
      ).rejects.toThrow(/setings/)

      // WHEN: The filter names a field the table lacks
      // THEN: The boot is refused, naming the field
      await expect(
        startServerWithSchema(
          seatDeskApp({ settingsFilter: [{ field: 'seat_left', operator: 'gt', value: 0 }] })
        )
      ).rejects.toThrow(/seat_left/)

      // AND — THE POSITIVE CONTROL: the same config with the gates as written
      // boots, so both refusals are the gate's and not a config that never booted
      await startServerWithSchema(seatDeskApp())
      expect((await page.request.get('/api/health')).status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-DATA-GATE-010: should refuse at boot a gate filter comparing to a $record value, naming it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A list of cohorts whose row template offers "Join the waitlist"
      // only while that cohort has no waitlist entry, written as if the gate
      // could read the row's own label. The gate is asked once per request,
      // not per row: the token would stay a literal string, match no entry,
      // and the link would show on every row however long the waitlist grew.

      // WHEN: The app boots with that gate
      // THEN: The boot is refused, naming the token
      await expect(startServerWithSchema(cohortsApp('$record.label'))).rejects.toThrow(
        /\$record\.label/
      )

      // AND — THE POSITIVE CONTROL: the same row template comparing to a
      // literal label boots, so the refusal is the token's and not the list,
      // the field or the operator
      await startServerWithSchema(cohortsApp('Autumn cohort'))
      expect((await page.request.get('/api/health')).status()).toBe(200)
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
// ONE test walking the seat desk: seats run out, per reader, and the gates that
// must not answer stay silent.
// ============================================================================

test(
  'APP-PAGES-DATA-GATE-REGRESSION: one page offers the seat request or the paid alternative as seats run out, per reader',
  { tag: ['@regression', '@domain:pages'] },
  async ({
    page,
    startServerWithSchema,
    executeQuery,
    createAuthenticatedAdmin,
    createAuthenticatedMember,
    signIn,
    signOut,
  }) => {
    await test.step('APP-PAGES-DATA-GATE-009: a gate on an undeclared table or field is refused at boot', async () => {
      await expect(
        startServerWithSchema(seatDeskApp({ settingsTable: 'setings' }))
      ).rejects.toThrow(/setings/)
      await expect(
        startServerWithSchema(
          seatDeskApp({ settingsFilter: [{ field: 'seat_left', operator: 'gt', value: 0 }] })
        )
      ).rejects.toThrow(/seat_left/)
    })

    await test.step('APP-PAGES-DATA-GATE-010: a gate filter comparing to a $record value is refused at boot', async () => {
      await expect(startServerWithSchema(cohortsApp('$record.label'))).rejects.toThrow(
        /\$record\.label/
      )
    })

    await test.step('Setup: the seat desk with seven seats, one ledger, one sealed case, an old live session', async () => {
      await startServerWithSchema(seatDeskApp())
      await executeQuery("INSERT INTO ledgers (period) VALUES ('2026-Q4')")
      await executeQuery(
        "INSERT INTO cases (title, sealed) VALUES ('Morel v. Girard', 'Vermilion')"
      )
      await executeQuery(
        `INSERT INTO lives (title, starts_on) VALUES ('October kickoff', '${utcDay(-30)}')`
      )
    })

    await test.step('APP-PAGES-DATA-GATE-005: the live banner answers against the day of the request', async () => {
      expectExcluded(await homeHtml(page), 'Live this week', '/live')
      await executeQuery(
        `INSERT INTO lives (title, starts_on) VALUES ('Cohort Q&A', '${utcDay(0)}')`
      )
      expectDrawn(await homeHtml(page), 'Live this week', '/live')
    })

    let settingsId: string | number = ''

    await test.step('APP-PAGES-DATA-GATE-001: the seat request is drawn while seats remain', async () => {
      await createAuthenticatedAdmin(ADMIN)
      const created = await page.request.post('/api/tables/settings/records', {
        data: { label: 'main', seats_left: 7 },
      })
      expect(created.ok()).toBe(true)
      settingsId = ((await created.json()) as { id: string | number }).id
      await signOut()
      const open = await homeHtml(page)
      expectDrawn(open, 'Ask for a seat', '/apply')
      expectExcluded(open, 'Join (paid)', '/pay')
    })

    await test.step('APP-PAGES-DATA-GATE-006: a table the member may not read answers nothing either way', async () => {
      await createAuthenticatedMember(BOB)
      await createAuthenticatedMember(ALICE)
      const member = await homeHtml(page)
      expectExcluded(member, 'Ledger open', '/ledger')
      expectExcluded(member, 'No ledger yet', '/ledger/new')
      expectDrawn(member, 'Ask for a seat', '/apply')
    })

    await test.step('APP-PAGES-DATA-GATE-008: a filter on a hidden field answers nothing either way', async () => {
      const member = await homeHtml(page)
      expectExcluded(member, 'Sealed case on file', '/cases/sealed')
      expectExcluded(member, 'No sealed case', '/cases/clear')
      expectDrawn(member, 'Cases on file', '/cases')
    })

    await test.step('APP-PAGES-DATA-GATE-004: a filter naming the reader is answered for each reader', async () => {
      expect(
        (
          await page.request.post('/api/tables/profiles/records', { data: { bio: 'Designer' } })
        ).ok()
      ).toBe(true)
      const alice = await homeHtml(page)
      expectDrawn(alice, 'Edit your profile', '/profile/edit')
      expectExcluded(alice, 'Finish your profile', '/profile/new')
      await signIn(BOB)
      const bob = await homeHtml(page)
      expectDrawn(bob, 'Finish your profile', '/profile/new')
      expectExcluded(bob, 'Edit your profile', '/profile/edit')
    })

    await test.step('APP-PAGES-DATA-GATE-007: only the rows the reader may read are counted', async () => {
      await signIn(ALICE)
      expect(
        (
          await page.request.post('/api/tables/journal/records', { data: { entry: 'Week one' } })
        ).ok()
      ).toBe(true)
      expectDrawn(await homeHtml(page), 'Your journal', '/journal')
      await signIn(BOB)
      const bob = await homeHtml(page)
      expectDrawn(bob, 'Start your journal', '/journal/new')
      expectExcluded(bob, 'Your journal', '/journal')
    })

    await test.step('APP-PAGES-DATA-GATE-003: a write moves a signed-in reader’s answer to the paid alternative', async () => {
      await signIn(ALICE)
      expectDrawn(await homeHtml(page), 'Ask for a seat', '/apply')
      await signIn(ADMIN)
      expectDrawn(await homeHtml(page), 'Ledger open', '/ledger')
      expectDrawn(await homeHtml(page), 'Sealed case on file', '/cases/sealed')
      expect(
        (
          await page.request.patch(`/api/tables/settings/records/${settingsId}`, {
            data: { seats_left: 0 },
          })
        ).ok()
      ).toBe(true)
      await signIn(ALICE)
      const after = await homeHtml(page)
      expectDrawn(after, 'Join (paid)', '/pay')
      expectExcluded(after, 'Ask for a seat', '/apply')
    })

    await test.step('APP-PAGES-DATA-GATE-002: the paid alternative leaves once seats are released', async () => {
      await signIn(ADMIN)
      expect(
        (
          await page.request.patch(`/api/tables/settings/records/${settingsId}`, {
            data: { seats_left: 3 },
          })
        ).ok()
      ).toBe(true)
      await signIn(ALICE)
      const open = await homeHtml(page)
      expectDrawn(open, 'Ask for a seat', '/apply')
      expectExcluded(open, 'Join (paid)', '/pay')
    })

    await test.step('APP-PAGES-DATA-GATE-004: a visitor gets the page without the reader-named gates', async () => {
      await signOut()
      const visitor = await homeHtml(page)
      expectExcluded(visitor, 'Finish your profile', '/profile/new')
      expectExcluded(visitor, 'Edit your profile', '/profile/edit')
      expect(visitor).toContain('Next cohort')
    })
  }
)
