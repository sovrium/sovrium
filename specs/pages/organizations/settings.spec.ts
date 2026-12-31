/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readZipEntries } from '@/application/use-cases/automations/action-handlers/file/zip-read'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { settleWidgetReads } from '@/specs/helpers/aggregate-reads'
import {
  blockOn,
  dialogOn,
  larkfield,
  openAs,
  person,
  recordAsked,
  setRow,
  workshop,
  type Desk,
} from './_larkfield'
import type { ScenePerson, SceneOrganization } from '@/specs/fixtures/organizations'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the `organization-settings` block: an owner renames the
 * organisation she works in, downloads what it holds and closes it.
 *
 * Source story: docs/user-stories/as-developer/pages/organizations/settings.md
 *   → US-PAGES-ORGANIZATIONS-SETTINGS
 * Decision: DEC-2065 (points 1 to 6, 13)
 *
 * What the export holds and what a closing ends are proved by
 * `specs/account/organization-lifecycle.spec.ts`; here an owner does it from
 * the page. The page she lands on after a closing is the app's own here, so
 * -009 proves where she is sent and with what; the words the engine writes
 * there are `APP-AUTH-ORGANIZATION-PAGES-008`.
 *
 * Each criterion casts its own people, so the regression runs them on one
 * server and boots again for an app in French (-012): two boots.
 *
 * Spawned servers: the regression runs on SQLite and on PostgreSQL, and one
 * worker keeps one engine in process.
 */

const SETTINGS = 'organization-settings'
const LARKFIELD = 'Larkfield Joinery'
const MOORSIDE = 'Moorside Cabinets'

// ─── What the criteria share ────────────────────────────────────────────────

const settingsOn = (page: Page): Locator => blockOn(page, SETTINGS)

const nameField = (page: Page): Locator =>
  settingsOn(page).getByRole('textbox', { name: 'Name', exact: true })

const press = (place: Locator, button: string): Promise<void> =>
  place.getByRole('button', { name: button, exact: true }).click()

const rename = async (page: Page, name: string): Promise<void> => {
  await nameField(page).fill(name)
  await press(settingsOn(page), 'Save')
}

/** The switcher of the same page. */
const switcherOn = (page: Page): Locator =>
  blockOn(page.getByTestId('sidebar'), 'organization-switcher')

interface Joinery {
  readonly priya: ScenePerson
  readonly theo: ScenePerson
  readonly larkfield: SceneOrganization
}

/** Larkfield, owned by Priya, with Theo beside her. */
const joinery = async (
  desk: Desk,
  label: string,
  theoRole: 'owner' | 'member' = 'member'
): Promise<Joinery> => {
  const priya = await person(desk, `priya-${label}`, 'Priya Nair')
  const theo = await person(desk, `theo-${label}`, 'Theo Marsh')
  const organization = await workshop(desk, LARKFIELD, [
    [priya, 'owner'],
    [theo, theoRole],
  ])
  return { priya, theo, larkfield: organization }
}

const nameOf = async ({ scene }: Desk, { id }: SceneOrganization): Promise<unknown> =>
  (await scene.rows('auth.organization', { id }))[0]?.['name']

/** Whether one of its people still opens it. */
const isOpenTo = async (reader: ScenePerson, { id }: SceneOrganization): Promise<boolean> => {
  const answer = await reader.request.get('/api/organizations')
  expect(answer.status(), await answer.text()).toBe(200)
  const { organizations } = (await answer.json()) as {
    readonly organizations: readonly { readonly id: string }[]
  }
  return organizations.some((organization) => organization.id === id)
}

/** Another owner makes Priya a member, behind her back. */
const demote = async (
  { scene }: Desk,
  { priya, theo, larkfield: organization }: Joinery
): Promise<void> => {
  const [seat] = await scene.rows('auth.member', {
    organization_id: organization.id,
    user_id: priya.userId,
  })
  const answer = await theo.request.patch(
    `/api/organizations/${organization.id}/members/${String(seat?.['id'])}`,
    { data: { role: 'member' } }
  )
  expect(answer.status(), await answer.text()).toBe(200)
}

/** Open the question that closes the organisation. */
const askToClose = async (page: Page): Promise<Locator> => {
  await press(settingsOn(page), 'Close the organisation')
  await expect(dialogOn(page)).toBeVisible()
  return dialogOn(page)
}

const typedName = (question: Locator, organization = LARKFIELD): Locator =>
  question.getByRole('textbox', { name: `Type ${organization} to confirm` })

// ─── The criteria ───────────────────────────────────────────────────────────

/** -001 */
const expectThreeSections = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await joinery(desk, 'sections')
  await openAs(desk, page, priya, '/settings')
  const block = settingsOn(page)

  await expect(block.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible()
  await expect(nameField(page)).toHaveValue(LARKFIELD)
  await expect(block).toContainText('Everyone in the organisation sees it.')
  await expect(block).toContainText('Your data')
  await expect(block).toContainText('One ZIP: the records, the files, the people.')
  await expect(block).toContainText(`Close ${LARKFIELD}`)
  await expect(block).toContainText('Download the data first. You cannot once it is closed.')
}

/** -002 */
const expectRenamed = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'rename')
  await openAs(desk, page, priya, '/settings')
  await expect(switcherOn(page)).toContainText(LARKFIELD)
  const asked = recordAsked(page)

  await rename(page, 'Larkfield & Daughters')

  await expect(page.getByText('The new name is saved.')).toBeVisible()
  await expect(switcherOn(page)).toContainText('Larkfield & Daughters')
  await expect(switcherOn(page)).not.toContainText(LARKFIELD)
  await expect(settingsOn(page)).toContainText('Close Larkfield & Daughters')
  asked.stop()
  expect(asked.documents()).toEqual([])
  expect(await nameOf(desk, organization)).toBe('Larkfield & Daughters')

  await openAs(desk, page, theo, '/jobs')
  await expect(switcherOn(page)).toContainText('Larkfield & Daughters')
}

/** -003 */
const expectNameRefused = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'names')
  await openAs(desk, page, priya, '/settings')

  for (const [name, sentence] of [
    ['', 'Give your organisation a name.'],
    ['Larkfield '.repeat(11).trim(), 'A name has at most 100 characters.'],
  ] as const) {
    await rename(page, name)
    await expect(settingsOn(page)).toContainText(sentence)
    await expect(nameField(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(nameField(page)).toHaveValue(name)
    expect(await nameOf(desk, organization)).toBe(LARKFIELD)
  }
}

/** -004 */
const expectEverythingDownloaded = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'download')
  const tom = await person(desk, 'tom-download', 'Tom Harrow')
  const other = await workshop(desk, 'Harrow Timber', [[tom, 'owner']])
  await desk.scene.seedRecord('jobs', { title: 'Oak staircase' }, organization)
  await desk.scene.seedRecord('jobs', { title: 'Pine cladding' }, other)
  await openAs(desk, page, priya, '/settings')

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    press(settingsOn(page), 'Download'),
  ])

  expect(download.suggestedFilename()).toMatch(/\.zip$/)
  const entries = readZipEntries(
    new Uint8Array(await Bun.file(await download.path()).arrayBuffer())
  )
  expect(entries, 'the download is a ZIP').toBeDefined()
  const told = (entries ?? [])
    .map(({ name, bytes }) => `${name}\n${Buffer.from(bytes).toString('utf8')}`)
    .join('\n')
  for (const words of ['Oak staircase', theo.email, priya.email]) expect(told).toContain(words)
  for (const words of ['Pine cladding', tom.email]) expect(told).not.toContain(words)
}

/** -005 */
const expectOneDownloadAtATime = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await joinery(desk, 'twice')
  await openAs(desk, page, priya, '/settings')
  // Held here, as a large organisation holds it: the ZIP is long to prepare.
  const held = Promise.withResolvers<void>()
  const started: string[] = []
  const broken = { now: false }
  await page.route(/\/api\/organizations\/[^/]+\/export/, async (route) => {
    if (broken.now) return route.abort()
    started.push(route.request().url())
    await held.promise
    return route.continue()
  })
  try {
    const button = settingsOn(page).getByRole('button', { name: /^Download/ })
    await button.click()
    await expect.poll(() => started.length).toBe(1)
    // Pressed again even where the button refuses it: what counts is that it starts nothing.
    await button.dispatchEvent('click')
    await expect(
      page.getByText('Your download is being prepared. Keep this page open.')
    ).toBeVisible()
    const [download] = await Promise.all([page.waitForEvent('download'), held.resolve()])
    expect(download.suggestedFilename()).toMatch(/\.zip$/)
    expect(started).toHaveLength(1)

    // One that does not finish says so in place, and is asked for again.
    const failed = settingsOn(page).getByText(
      'The download did not finish. Check your connection, then try again.'
    )
    broken.now = true
    await button.click()
    await expect(failed).toBeVisible()
    broken.now = false
    await Promise.all([page.waitForEvent('download'), button.click()])
    await expect(failed).toHaveCount(0)
  } finally {
    held.resolve()
    await page.unroute(/\/api\/organizations\/[^/]+\/export/)
  }
}

/** -006 */
const expectClosingExplained = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'explained')
  const otto = await person(desk, 'otto-explained', 'Otto Lind')
  await desk.scene.addMember(organization, otto, 'member')
  await openAs(desk, page, priya, '/settings')

  const question = await askToClose(page)

  await expect(question).toContainText(`Close ${LARKFIELD}?`)
  await expect(question).toContainText(
    'Its 3 people lose access at once. Its API keys, connected apps and waiting invitations stop working. Nobody can open it again.'
  )
  await expect(question).toContainText(
    'Its data is kept until larkfield-jobs erases it. Download it first: you cannot once it is closed.'
  )
}

/** -007 */
const expectNameTyped = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'typed')
  await openAs(desk, page, priya, '/settings')
  // Renamed twice from the page first: the question follows a later name all the same.
  for (const name of ['Larkfield', LARKFIELD]) {
    await rename(page, name)
    await expect(settingsOn(page).getByText(`Close ${name}`, { exact: true })).toBeVisible()
  }
  const question = await askToClose(page)
  const confirm = question.getByRole('button', { name: 'Close it', exact: true })

  await expect(confirm).toBeDisabled()
  for (const other of [MOORSIDE, 'larkfield joinery', 'Larkfield']) {
    await typedName(question).fill(other)
    await expect(confirm, other).toBeDisabled()
    await typedName(question).press('Enter')
    await expect(question, other).toBeVisible()
  }
  await typedName(question).fill(LARKFIELD)
  await expect(confirm).toBeEnabled()
  expect(await isOpenTo(priya, organization)).toBe(true)

  // From another tab it is renamed: the name she typed is no longer its own.
  const renamed = 'Larkfield & Daughters'
  const answer = await priya.request.patch(`/api/organizations/${organization.id}`, {
    data: { name: renamed },
  })
  expect(answer.status(), await answer.text()).toBe(200)
  await confirm.click()
  await expect(question).toContainText('Its name changed meanwhile')
  await expect(question).toContainText('Nothing was closed. Type its new name to close it.')
  await expect(typedName(question, renamed)).toBeFocused()
  await expect(confirm).toBeDisabled()
  await typedName(question, renamed).fill(renamed)
  await expect(confirm).toBeEnabled()
  expect(await isOpenTo(priya, organization), 'renamed, not closed').toBe(true)
}

/** -008 */
const expectClosingCancelled = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'cancelled')
  await openAs(desk, page, priya, '/settings')
  const question = await askToClose(page)
  await typedName(question).fill(LARKFIELD)

  await press(question, 'Cancel')

  await expect(dialogOn(page)).toHaveCount(0)
  await expect(settingsOn(page)).toBeVisible()
  expect(await isOpenTo(priya, organization)).toBe(true)
}

/** Close it as she is asked to, and land where she chooses. */
const closeFromPage = async (
  page: Page,
  owner: ScenePerson,
  organization: SceneOrganization
): Promise<void> => {
  const question = await askToClose(page)
  await typedName(question).fill(LARKFIELD)
  await press(question, 'Close it')
  await expect(page.getByRole('heading', { name: 'Pick a workshop' })).toBeVisible()
  expect(await isOpenTo(owner, organization)).toBe(false)
}

/** -009 */
const expectClosedAndTold = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'closed')
  await desk.scene.seedRecord('jobs', { title: 'Cherry sideboard' }, organization)
  await workshop(desk, MOORSIDE, [[priya, 'owner']])
  await desk.scene.workIn(priya, organization)
  await openAs(desk, page, priya, '/jobs')
  await expect(page.getByTestId('jobs')).toContainText('Cherry sideboard')
  await page.goto('/settings')

  await closeFromPage(page, priya, organization)

  // The address says which one, by its id: the page there names it.
  const { pathname, search } = new URL(page.url())
  expect(pathname).toBe('/choose-organization')
  expect(search).toContain(organization.id)
  expect(await page.content()).toContain(MOORSIDE)

  for (const page_ of ['the settings', 'the jobs']) {
    await page.goBack()
    const html = await page.content()
    expect(html, `back to ${page_}`).not.toContain(LARKFIELD)
    expect(html, `back to ${page_}`).not.toContain('Cherry sideboard')
  }
}

/** -010 */
const expectNothingForAMember = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo } = await joinery(desk, 'member')
  const line = page.getByTestId('sidebar').getByRole('link', { name: 'Settings' })

  await openAs(desk, page, priya, '/desk')
  await expect(line).toBeVisible()
  await expect(nameField(page)).toHaveValue(LARKFIELD)

  await openAs(desk, page, theo, '/desk')
  await expect(page.getByRole('heading', { name: 'The front desk' })).toBeVisible()
  await expect(line).toHaveCount(0)
  await expect(settingsOn(page)).toHaveCount(0)
  expect((await theo.request.get('/settings')).status()).toBe(404)
}

/** -011 */
const expectADemotedOwnerRefused = async (desk: Desk, page: Page): Promise<void> => {
  const cast = await joinery(desk, 'demoted', 'owner')
  const { priya, larkfield: organization } = cast
  const [seat] = await desk.scene.rows('auth.member', {
    organization_id: organization.id,
    user_id: priya.userId,
  })

  // She renames it a moment too late.
  await openAs(desk, page, priya, '/settings')
  await nameField(page).fill('Larkfield & Daughters')
  await demote(desk, cast)
  await press(settingsOn(page), 'Save')
  await expect(settingsOn(page)).toHaveCount(0)
  expect(await nameOf(desk, organization)).toBe(LARKFIELD)

  // An owner again, she closes it a moment too late.
  await setRow(desk, 'auth.member', String(seat?.['id']), { role: 'owner' })
  await openAs(desk, page, priya, '/settings')
  const question = await askToClose(page)
  await typedName(question).fill(LARKFIELD)
  await demote(desk, cast)
  await press(question, 'Close it')
  await expect(settingsOn(page)).toHaveCount(0)
  expect(await isOpenTo(priya, organization)).toBe(true)
}

/** English of the block that no French sentence holds. */
const ENGLISH = [
  'Settings',
  'Name',
  'Everyone',
  'Save',
  'Your data',
  'Download',
  'Close',
  'organisation sees',
  'Nothing is deleted',
  'lose access',
  'Type ',
  'Cancel',
]

const expectNoEnglish = async (place: Locator, where: string): Promise<void> => {
  const text = await place.innerText()
  expect(text.length, `${where} says something`).toBeGreaterThan(10)
  for (const word of ENGLISH) expect(text, `${where} still says "${word}"`).not.toContain(word)
}

/** -012. The app is in French. */
const expectFrench = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await joinery(desk, 'french')
  await openAs(desk, page, priya, '/settings')
  const block = settingsOn(page)

  await expect(block).toContainText('Vos données')
  await expect(block.getByRole('button', { name: 'Enregistrer', exact: true })).toBeVisible()
  await expect(block.getByRole('button', { name: 'Télécharger', exact: true })).toBeVisible()
  await expectNoEnglish(block, 'the block')
  await press(block, 'Fermer l’organisation')
  await expect(dialogOn(page)).toContainText(LARKFIELD)
  await expectNoEnglish(dialogOn(page), 'the question')
}

/** -013 */
const expectNoLoadPerAct = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'budget')
  await workshop(desk, MOORSIDE, [[priya, 'owner']])
  await desk.scene.workIn(priya, organization)
  const asked = recordAsked(page)
  await openAs(desk, page, priya, '/settings')
  await expect(nameField(page)).toBeVisible()
  await settleWidgetReads(page)
  expect(asked.api()).toEqual([])

  await rename(page, 'Larkfield & Daughters')
  await expect(switcherOn(page)).toContainText('Larkfield & Daughters')
  await rename(page, LARKFIELD)
  await expect(switcherOn(page)).toContainText(LARKFIELD)
  expect(asked.documents()).toEqual(['/settings'])

  await closeFromPage(page, priya, organization)
  asked.stop()
  expect(asked.documents()).toEqual(['/settings', '/choose-organization'])
}

// ─── The specs ──────────────────────────────────────────────────────────────

const SQLITE = { databaseEngine: 'sqlite', people: [] } as const

test.describe('US-PAGES-ORGANIZATIONS-SETTINGS: The settings of an organisation, on a page', () => {
  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-001: an owner sees the name, her data and the closing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: the owner of a workshop
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she opens its settings
      // THEN: she reads its name, what she may download, and how it is closed
      await expectThreeSections({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-002: a new name is read at once on the page, and by the others next',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: the settings on a page that carries the switcher
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she renames the workshop
      // THEN: the page says it is saved, the switcher names it anew without a load, and so does a member's next page
      await expectRenamed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-003: an empty name and one too long are refused under the field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: the settings of a workshop
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she saves no name, then one of 109 characters
      // THEN: each is refused under the field in a sentence of its own, and the name is unchanged
      await expectNameRefused({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-004: "Download" gives one ZIP of this organisation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a job filed in each of two workshops
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: the owner of the first presses "Download"
      // THEN: the ZIP holds her job and her people, and nothing of the second
      await expectEverythingDownloaded({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-005: a download on its way is not started twice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a download being prepared
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she presses again, then asks for another that is cut off
      // THEN: the page says it is being prepared and one was asked for; the second says it did not finish, and can be asked for again
      await expectOneDownloadAtATime({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-006: closing says who loses what',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a workshop of three people
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: its owner presses "Close the organisation"
      // THEN: she reads that three people lose access, what stops, and to download first
      await expectClosingExplained({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-007: it closes on its own name alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: the question open
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she types another name, the name in small letters, a part of it, then the name
      // THEN: the button is on for the last alone, and nothing is closed
      // WHEN: she confirms, the workshop renamed since she opened the question
      // THEN: it is not closed, and the dialog asks for the new name
      await expectNameTyped({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-008: cancelled, it stays open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: the question open and the name typed
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she presses "Cancel"
      // THEN: the question is gone and the workshop is open
      await expectClosingCancelled({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-009: closed, she is where she chooses, and nothing of it is left behind',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an owner of two workshops who has just read the jobs of the first
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she closes the first, then goes back twice
      // THEN: she is sent to choose with its id in the address, and no page shows anything of it
      await expectClosedAndTold({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-010: a member finds no settings',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a page open to everyone that carries the block, and one for owners
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: an owner, then a member, open the first, and he asks for the second
      // THEN: he has no line for it and no block, and the page for owners is missing
      await expectNothingForAMember({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-011: an owner made a member meanwhile changes nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an owner whom another makes a member while her page is open
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she saves a name, then, another time, closes the workshop
      // THEN: each is refused, the block is gone, and the name and the workshop are as they were
      await expectADemotedOwnerRefused({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-012: the block speaks French in a French app',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an app in French
      const scene = await startTenantApp(larkfield({ french: {} }), SQLITE)
      // WHEN: an owner opens the settings and the question that closes
      // THEN: every word of both is French
      await expectFrench({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-013: a rename loads nothing, a closing one page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an owner of two workshops on the settings of one
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: it has loaded, and she renames it twice, then closes it
      // THEN: loading asked nothing more, the renames loaded no page and the closing one
      await expectNoLoadPerAct({ scene, executeQuery }, page)
    }
  )
})

// ─── The regression ─────────────────────────────────────────────────────────

eachDialect('Regression', (dialect) => {
  test(
    'APP-PAGES-ORGANIZATION-SETTINGS-REGRESSION: an owner renames, downloads and closes her organisation',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      test.setTimeout(480_000)
      const scene = await startTenantApp(larkfield(), {
        databaseEngine: dialect,
        people: [],
        env: { RATE_LIMIT_WINDOW_SECONDS: '1' },
      })
      const desk = { scene, executeQuery }

      await test.step('APP-PAGES-ORGANIZATION-SETTINGS-001: the three sections', async () => {
        await expectThreeSections(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SETTINGS-002: a new name', async () => {
        await expectRenamed(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SETTINGS-003: names refused', async () => {
        await expectNameRefused(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SETTINGS-004: the download', async () => {
        await expectEverythingDownloaded(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SETTINGS-005: pressed twice', async () => {
        await expectOneDownloadAtATime(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SETTINGS-006: the question', async () => {
        await expectClosingExplained(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SETTINGS-007: its own name alone', async () => {
        await expectNameTyped(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SETTINGS-008: cancelled', async () => {
        await expectClosingCancelled(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SETTINGS-009: closed', async () => {
        await expectClosedAndTold(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SETTINGS-010: as a member', async () => {
        await expectNothingForAMember(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SETTINGS-011: a member meanwhile', async () => {
        await expectADemotedOwnerRefused(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SETTINGS-013: what it loads', async () => {
        await expectNoLoadPerAct(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SETTINGS-012: in French', async () => {
        await scene.restart({ app: larkfield({ french: {} }) })
        await expectFrench(desk, page)
      })
    }
  )
})
