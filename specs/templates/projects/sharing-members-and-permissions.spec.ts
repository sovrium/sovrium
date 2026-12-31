/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto'
import { request } from '@playwright/test'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  AMA,
  LEO,
  NOOR,
  SEED_PASSWORD,
  apiAs,
  internalLinks,
  listRecords,
  pageStatus,
  recordBy,
  signIn,
  signInNoor,
  tableFields,
  useSeededTemplate,
  useSession,
} from './larkspur'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the projects template: sharing, members and permissions (area ACC)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md (US-TEMPLATE-PROJECTS-009)
 * Rows: docs/user-stories/template-apps/projects/stories.md, ACC-01 to ACC-07
 *
 * Every criterion of this area asserts what the template ships, and the
 * regression folds each of them as one step.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-PROJECTS-078 — ACC-01 */
async function expectEachReadsTheirOwn(url: string): Promise<void> {
  // Everyone reads the projects; My tasks is each person's own
  const [ama, leo] = [await apiAs(url, AMA), await apiAs(url, LEO)]
  expect(await listRecords(leo, 'projects')).toHaveLength(4)
  const leoMine = (await listRecords(leo, 'tasks', '&view=tasks_mine')).map(
    (t) => t.fields['title']
  )
  const amaMine = (await listRecords(ama, 'tasks', '&view=tasks_mine')).map(
    (t) => t.fields['title']
  )
  expect(leoMine).toContain('Draft homepage copy')
  expect(amaMine).toContain('Rewrite the pricing table')
  expect(leoMine.some((title) => amaMine.includes(title))).toBe(false)
}

/** APP-TEMPLATE-PROJECTS-079 — ACC-02 */
async function expectAdminAndMember(url: string): Promise<void> {
  const response = await (await apiAs(url, AMA)).get('/api/admin/users')
  const body = (await response.json()) as { users: readonly { email: string; role: string }[] }
  // The admin and the member of the team, each with the role that is theirs: other
  // seeded accounts (a guest) may be listed beside them
  expect(body.users.map((u) => [u.email, u.role])).toEqual(
    expect.arrayContaining([
      [AMA, 'admin'],
      [LEO, 'member'],
    ])
  )
  // The console is the admin's: a member is answered 404
  expect(await pageStatus(url, '/api/admin/users', LEO)).toBe(404)
}

/** APP-TEMPLATE-PROJECTS-080 — ACC-05 */
async function expectDatabasePermissions(url: string): Promise<void> {
  const leo = await apiAs(url, LEO)
  const note = (await listRecords(leo, 'meeting_notes'))[0]
  if (note === undefined) throw new Error('no meeting note')
  // A member edits but does not delete, in every database
  for (const [table, row] of [
    ['meeting_notes', note],
    ['projects', await recordBy(leo, 'projects', ['name', 'Mobile app beta'])],
  ] as const) {
    expect((await leo.delete(`/api/tables/${table}/records/${row.id}`)).status(), table).toBe(404)
  }
  expect(await listRecords(leo, 'meeting_notes')).toHaveLength(6)
}

/** Put Leo in exactly these groups, as an admin does from the console. */
async function setLeoGroups(url: string, groups: readonly string[]): Promise<void> {
  const ama = await apiAs(url, AMA)
  const users = (await (await ama.get('/api/admin/users')).json()) as {
    users: readonly { id: string; email: string }[]
  }
  const leo = users.users.find((u) => u.email === LEO)
  if (leo === undefined) throw new Error('no Leo')
  const answer = await ama.put(`/api/admin/users/${leo.id}/groups`, { data: { groups } })
  expect(answer.status()).toBe(200)
}

/** APP-TEMPLATE-PROJECTS-081 — ACC-03 */
async function expectGroups(url: string): Promise<void> {
  // The groups the team works in, each with its own name in the console
  const groups = (await (await (await apiAs(url, AMA)).get('/api/admin/groups')).json()) as {
    groups?: readonly { name: string; label?: string }[]
  }
  expect(JSON.stringify(groups)).toContain('Design')
  expect(JSON.stringify(groups)).toContain('Engineering')
  // The design crit notes are the Design group's: Leo reads them once he is in it
  try {
    await setLeoGroups(url, [])
    expect(await pageStatus(url, '/design/crit', LEO)).toBe(404)
    await setLeoGroups(url, ['design'])
    expect(await pageStatus(url, '/design/crit', LEO)).toBe(200)
  } finally {
    await setLeoGroups(url, [])
  }
}

/** APP-TEMPLATE-PROJECTS-082 — ACC-04 */
async function expectTeams(page: Page, url: string): Promise<void> {
  const names = async (email: string): Promise<readonly unknown[]> =>
    (await listRecords(await apiAs(url, email), 'teams')).map((t) => t.fields['name'])
  // The teams table answers each reader the teams she belongs to:
  // Ama is in both, Leo in Design only
  expect([...(await names(AMA))].toSorted()).toEqual(['Design', 'Engineering'])
  expect(await names(LEO)).toEqual(['Design'])
  // Leo's sidebar lists Design under Teams, linking to its page, and not Engineering
  await signIn(page, url, LEO)
  await page.goto(`${url}/`)
  const nav = page.getByRole('navigation', { name: 'Workspace' })
  await expect(nav.getByRole('link', { name: 'Design', exact: true })).toHaveAttribute(
    'href',
    '/teams/design'
  )
  await expect(nav.getByRole('link', { name: 'Engineering', exact: true })).toHaveCount(0)
  // The team he is in opens; the one he is not in is answered as one that does not exist
  expect(await pageStatus(url, '/teams/design', LEO)).toBe(200)
  expect(await pageStatus(url, '/teams/engineering', LEO)).toBe(404)
  expect(await pageStatus(url, '/teams/engineering', AMA)).toBe(200)
}

/** APP-TEMPLATE-PROJECTS-083 — ACC-06 */
async function expectTwoStep(page: Page, url: string): Promise<void> {
  const api = await request.newContext({ baseURL: url })
  try {
    // Leo turns two-step sign-in on from his own Account page
    await api.post('/api/auth/sign-in/email', { data: { email: LEO, password: SEED_PASSWORD } })
    await page.context().clearCookies()
    await page.context().addCookies((await api.storageState()).cookies)
    await page.goto(`${url}/account`)
    const card = page.getByRole('region', { name: 'Two-step sign-in' })
    await card.getByLabel(/password/i).fill(SEED_PASSWORD)
    await card.getByRole('button', { name: 'Turn on two-step sign-in' }).click()
    // The app walks him through his authenticator: the code it asks for next
    await expect(page.locator('input[autocomplete="one-time-code"]').first()).toBeVisible()
  } finally {
    await api.post('/api/auth/two-factor/disable', { data: { password: SEED_PASSWORD } })
    await api.dispose()
  }
  // The code page a two-step sign-in leads to, which sends a stray visitor back
  await page.context().clearCookies()
  await page.goto(`${url}/two-step`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  // The expired notice and the page's own block each offer the way back; both lead to /sign-in
  await expect(page.getByRole('link', { name: 'Back to sign in' }).first()).toBeVisible()
}

/** APP-TEMPLATE-PROJECTS-124 — ACC-02 */
async function expectAdminMemberAndGuest(page: Page, url: string): Promise<void> {
  const body = (await (await (await apiAs(url, AMA)).get('/api/admin/users')).json()) as {
    users: readonly { email: string; role: string }[]
  }
  // Ama administers, Leo is a member, Noor a guest who reads
  expect(body.users.map((u) => [u.email, u.role])).toEqual(
    expect.arrayContaining([
      [AMA, 'admin'],
      [LEO, 'member'],
      [NOOR, 'viewer'],
    ])
  )
  // The People page says which is which, in the team's words
  await signIn(page, url, LEO)
  await page.goto(`${url}/people`)
  // Her row of the directory reads Guest, where Ama's reads Admin
  const row = (name: string) => page.locator('main tr').filter({ hasText: name }).first()
  await expect(row('Noor Haddad')).toContainText('Guest')
  await expect(row('Ama Owusu')).toContainText('Admin')
}

/**
 * The tables only the team reads: a guest is answered as if each did not exist.
 */
const TEAM_ONLY_TABLES = [
  'meeting_notes',
  'people',
  'reminders',
  'crits',
  'onboarding_steps',
  'step_ticks',
] as const

/** APP-TEMPLATE-PROJECTS-126 — ACC-05 */
async function expectWhatAGuestReads(url: string): Promise<void> {
  // The fields a guest never reads, present for a member (the controls)
  const leo = await apiAs(url, LEO)
  const website = await recordBy(leo, 'projects', ['name', 'Website refresh'])
  expect(Object.keys(website.fields)).toEqual(
    expect.arrayContaining(['budget', 'stakeholder_email'])
  )
  expect((await tableFields(url, 'tasks')).map((f) => f.name)).toContain('last_edited_by')
  // Noor signs in, in a session of her own, past her second step (turned on by the first
  // sign-in of the boot, and on for good: a guest may not turn it off)
  const noor = await signInNoor(url)
  try {
    // She reads the four projects, without their budget or their stakeholder's address
    const projects = await listRecords(noor, 'projects')
    expect(projects).toHaveLength(4)
    for (const project of projects) {
      expect(Object.keys(project.fields)).not.toContain('budget')
      expect(Object.keys(project.fields)).not.toContain('stakeholder_email')
    }
    // She reads the tasks, without who last edited them
    const tasks = await listRecords(noor, 'tasks')
    expect(tasks.length).toBeGreaterThan(0)
    for (const task of tasks) expect(Object.keys(task.fields)).not.toContain('last_edited_by')
    // She reads the sprints, so a task's sprint reads by its name
    expect((await listRecords(noor, 'sprints')).length).toBeGreaterThan(0)
    // She belongs to no team, so the teams answer her none
    expect(await listRecords(noor, 'teams')).toEqual([])
    // Every table only the team reads is answered as one that does not exist
    for (const table of TEAM_ONLY_TABLES) {
      expect((await noor.get(`/api/tables/${table}/records`)).status(), table).toBe(404)
    }
  } finally {
    await noor.dispose()
  }
}

/**
 * The pages Noor, the guest, is let into once her second step is on, where she starts
 * from: Home, the projects and their timeline, the tasks, her account. The wiki pages
 * are the ones her own sidebar lists.
 */
const GUEST_START_PAGES = ['/', '/projects', '/projects/timeline', '/tasks', '/account'] as const

/** Every internal link the page at `path` offers, opened for the page's own session. */
async function linksOffered(page: Page, url: string, path: string): Promise<readonly string[]> {
  const response = await page.goto(`${url}${path}`)
  expect(response?.status(), path).toBe(200)
  await expect(page.locator('main').first()).toBeVisible()
  return internalLinks(page)
}

/** APP-TEMPLATE-PROJECTS-130 — ACC-05 */
async function expectNoDeadLinksOffered(page: Page, url: string): Promise<void> {
  const noor = await signInNoor(url)
  try {
    await useSession(page, noor)
    // Where she starts from, plus every wiki page her sidebar lists
    await page.goto(`${url}/`)
    const wikiPages = (await internalLinks(page)).filter((href) => href.startsWith('/wiki'))
    expect(wikiPages.length).toBeGreaterThan(0)
    const offered = new Set<string>()
    for (const path of [...GUEST_START_PAGES, ...wikiPages]) {
      for (const href of await linksOffered(page, url, path)) offered.add(href)
    }
    // Every one of them opens for her: none answers 404, none sends her elsewhere
    for (const href of offered) {
      expect((await noor.get(href, { maxRedirects: 0 })).status(), `Noor: ${href}`).toBe(200)
    }
  } finally {
    await noor.dispose()
  }
  // The same holds for a member on Home
  await signIn(page, url, LEO)
  const leo = await apiAs(url, LEO)
  for (const href of await linksOffered(page, url, '/')) {
    expect((await leo.get(href, { maxRedirects: 0 })).status(), `Leo: ${href}`).toBe(200)
  }
}

/** Patch one person's directory row as `api`, and answer the status. */
async function patchPerson(
  api: APIRequestContext,
  id: string | number,
  fields: Record<string, unknown>
): Promise<number> {
  return (await api.patch(`/api/tables/people/records/${id}`, { data: { fields } })).status()
}

/** APP-TEMPLATE-PROJECTS-131 — ACC-05 */
async function expectOwnDirectoryEntry(url: string): Promise<void> {
  const [ama, leo] = [await apiAs(url, AMA), await apiAs(url, LEO)]
  const leoRow = await recordBy(ama, 'people', ['email', LEO])
  const amaRow = await recordBy(ama, 'people', ['email', AMA])
  const leoBefore = { ...leoRow.fields }
  const amaBefore = { ...amaRow.fields }
  try {
    // Leo keeps his own entry up to date
    expect(await patchPerson(leo, leoRow.id, { based_in: 'York' })).toBe(200)
    expect((await recordBy(ama, 'people', ['email', LEO])).fields['based_in']).toBe('York')
    // Another person's entry is answered as one that does not exist, and stays as it was
    expect(await patchPerson(leo, amaRow.id, { based_in: 'Leeds' })).toBe(404)
    expect(await patchPerson(leo, amaRow.id, { standing: 'Guest' })).toBe(404)
    // On his own entry, the facts the app relies on are the admin's: whether he is an admin,
    // a member or a guest, his address and his account
    expect(await patchPerson(leo, leoRow.id, { standing: 'Admin' })).toBe(404)
    expect(await patchPerson(leo, leoRow.id, { email: 'leo@elsewhere.example' })).toBe(404)
    expect(await patchPerson(leo, leoRow.id, { account: amaRow.fields['account'] })).toBe(404)
    const after = await recordBy(ama, 'people', ['name', 'Ama Owusu'])
    expect(after.fields['standing']).toBe(amaBefore['standing'])
    expect(after.fields['based_in']).toBe(amaBefore['based_in'])
    expect((await recordBy(ama, 'people', ['name', 'Leo Marchetti'])).fields['standing']).toBe(
      leoBefore['standing']
    )
    // Ama, the admin, writes every entry, those facts included
    expect(await patchPerson(ama, leoRow.id, { works_as: 'Lead product designer' })).toBe(200)
    expect(await patchPerson(ama, leoRow.id, { standing: leoBefore['standing'] })).toBe(200)
  } finally {
    await patchPerson(ama, leoRow.id, {
      based_in: leoBefore['based_in'],
      works_as: leoBefore['works_as'],
      standing: leoBefore['standing'],
      email: leoBefore['email'],
    })
  }
}

/** APP-TEMPLATE-PROJECTS-133 — ACC-06 */
async function expectForgottenPasswordReachable(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  // The sign-in page offers the way to a forgotten password
  await page.goto(`${url}/sign-in`)
  await page.getByRole('link', { name: 'Forgot your password?' }).click()
  await expect(page).toHaveURL(/\/forgot-password$/)
  // Which offers the way back, as the page where a new password is chosen does
  await page.getByRole('link', { name: 'Back to sign in' }).click()
  await expect(page).toHaveURL(/\/sign-in$/)
  await page.goto(`${url}/choose-password`)
  await expect(page.getByRole('link', { name: 'Back to sign in' }).first()).toHaveAttribute(
    'href',
    '/sign-in'
  )
}

/** APP-TEMPLATE-PROJECTS-110 — ACC-07 */
async function expectGuestInviteApproved(url: string): Promise<void> {
  const [ama, leo] = [await apiAs(url, AMA), await apiAs(url, LEO)]
  const guest = `noor.${randomUUID().slice(0, 8)}@freelance-studio.example`
  // Leo, a member, asks to invite a freelance designer as a guest who reads
  const asked = await leo.post('/api/auth/access-requests', {
    data: { kind: 'invite', role: 'viewer', email: guest, note: 'Noor reviews the brand pages' },
  })
  expect(asked.status()).toBe(202)
  const { id } = (await asked.json()) as { readonly id: string }
  // Ama, the admin, finds it pending and approves it
  const pending = (await (await ama.get('/api/auth/access-requests')).json()) as {
    readonly items: readonly { readonly id: string; readonly kind: string; readonly role: string }[]
  }
  expect(pending.items.find((item) => item.id === id)).toMatchObject({
    kind: 'invite',
    role: 'viewer',
  })
  expect((await ama.post(`/api/auth/access-requests/${id}/approve`)).status()).toBe(200)
  // A second decision finds the request already decided
  expect((await ama.post(`/api/auth/access-requests/${id}/decline`)).status()).toBe(409)
}

test.describe('US-TEMPLATE-PROJECTS-009: Sharing, members and permissions', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-PROJECTS-078: ACC-01 · everyone reads the projects, and My tasks gives each person their own and nobody else',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Ama and Leo
      // WHEN: each reads the projects and My tasks
      // THEN: four projects each, and no task in both lists
      await expectEachReadsTheirOwn(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-079: ACC-02 · the workspace has an admin and a member, and the console is the admin alone',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the seeded accounts
      // WHEN: Ama lists the people and Leo asks for them
      // THEN: Ama admin, Leo member, and Leo is answered 404
      await expectAdminAndMember(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-080: ACC-05 · a member edits every database but deletes from none, each delete answered 404',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Leo, a member
      // WHEN: he deletes a meeting note and a project
      // THEN: each delete answers 404 and the notes are all still there
      await expectDatabasePermissions(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-081: ACC-03 · the Design and Engineering groups are the console own, and the design crit notes open to a member once an admin puts him in Design',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where auth.yaml declares the design and engineering groups and /design/crit requires group:design
      // WHEN: Ama lists the groups, then puts Leo in Design
      // THEN: both groups are listed, and /design/crit answers Leo 404 before and 200 after
      await expectGroups(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-082: ACC-04 · each person sees in her sidebar only the teams she belongs to, and a team she is not in answers 404',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where a teams table read by its members only seeds Design (Ama, Leo) and Engineering (Ama), and the sidebar lists the reader's teams
      // WHEN: Ama and Leo list the teams, Leo opens Home, then each team's page
      // THEN: Ama reads both, Leo Design only; his sidebar links Design to /teams/design and shows no Engineering; /teams/engineering answers him 404 and Ama 200
      await expectTeams(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-083: ACC-06 · a person turns two-step sign-in on from her own Account page, and a two-step sign-in has its code page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /account holds the enableTwoFactor form and /two-step the code form named by the sign-in form
      // WHEN: Leo turns two-step sign-in on at /account, and a visitor opens /two-step
      // THEN: the app asks Leo for his first code, and /two-step offers the way back to sign in
      await expectTwoStep(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-124: ACC-02 · the team has an admin, a member and a guest who reads, and the People page says which',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the seed adds Noor Haddad as a guest
      // WHEN: Ama lists the accounts, and Leo opens /people
      // THEN: Ama is admin, Leo member, Noor viewer, and People names her a Guest
      await expectAdminMemberAndGuest(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-110: ACC-07 · the template lets Leo, a member, ask to invite a freelance designer as a guest who reads, and Ama, the admin, approves the request',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where auth.yaml declares access requests for an invitation as a viewer
      // WHEN: Leo asks to invite a guest, and Ama approves
      // THEN: the request is accepted, listed for Ama, approved, and a second decision answers 409
      await expectGuestInviteApproved(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-126: ACC-05 · a guest with two-step sign-in on reads the projects and the tasks without the team-only fields, no team, and no team-only table',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where Noor is a guest held until she enrols, projects hide budget and stakeholder_email and tasks hide last_edited_by from a guest, and the team-only tables are read by admin and member only
      // WHEN: Noor turns two-step sign-in on and reads every table through the records API (her second step stays on for the boot)
      // THEN: four projects without budget or stakeholder_email, tasks without last_edited_by, the sprints, no team, and 404 from meeting_notes, people, reminders, crits, onboarding_steps and step_ticks
      await expectWhatAGuestReads(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-130: ACC-05 · every link inside the app a guest is offered, once her second step is on, opens for her, and so does every link on a member Home',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the cards, sections and links that lead to team-only pages are shown to admin and member only
      // WHEN: Noor, past her second step, opens Home, the wiki pages her sidebar lists, the projects, their timeline, the tasks and her account, and Leo opens Home
      // THEN: every internal link each page offers answers her 200, never 404 nor a redirect, and every link on Leo's Home answers him 200
      await expectNoDeadLinksOffered(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-131: ACC-05 · a member edits only her own People entry, never whether she is an admin, member or guest, her address or her account, while the admin edits every entry',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the People table, where a row rule keeps each member to her own entry and standing, email and account are written by the admin alone
      // WHEN: Leo changes where he is based, then tries Ama's entry and his own standing, email and account, and Ama edits his entry
      // THEN: his own change is 200, every other attempt 404 with nothing changed, and Ama's edits 200
      await expectOwnDirectoryEntry(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-133: ACC-06 · the sign-in page leads to the forgotten-password page, which leads back, as the page where a new password is chosen does',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the sign-in, forgotten-password and choose-password pages, which link to each other
      // WHEN: a signed-out person follows Forgot your password? from /sign-in, then Back to sign in, and opens /choose-password
      // THEN: she reaches /forgot-password, comes back to /sign-in, and /choose-password offers Back to sign in
      await expectForgottenPasswordReachable(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-ACC-REGRESSION: sharing and permissions as the template declares them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-PROJECTS-131: each her own People entry', async () => {
        await expectOwnDirectoryEntry(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-083: two-step sign-in', async () => {
        await expectTwoStep(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-110: a guest invite approved', async () => {
        await expectGuestInviteApproved(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-081: groups', async () => {
        await expectGroups(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-082: teams', async () => {
        await expectTeams(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-124: an admin, a member and a guest', async () => {
        await expectAdminMemberAndGuest(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-078: each reads their own', async () => {
        await expectEachReadsTheirOwn(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-079: an admin and a member', async () => {
        await expectAdminAndMember(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-080: database permissions', async () => {
        await expectDatabasePermissions(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-133: the way to a forgotten password and back', async () => {
        await expectForgottenPasswordReachable(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-130: no link offered that does not open', async () => {
        await expectNoDeadLinksOffered(page, app.url())
      })

      // Noor's second step stays on for the rest of the boot once 130 or 126 turns it on
      await test.step('APP-TEMPLATE-PROJECTS-126: what a guest reads', async () => {
        await expectWhatAGuestReads(app.url())
      })
    }
  )
})
