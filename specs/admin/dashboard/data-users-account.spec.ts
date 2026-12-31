/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the account page's writes as labelled buttons at its head.
 *
 * Source story: docs/user-stories/as-business-admin/admin/dashboard/data-users-account.md
 *   → US-ADMIN-DASHBOARD-DATA-USERS-ACCOUNT
 * Platform capability: a `button` under a record binding takes `editSelect`
 *   (`specs/pages/interactivity/interactive-patterns/standalone-button-fetch-action.spec.ts`,
 *   APP-PAGES-INTERACTIVE-FETCH-BUTTON-010 .. -015)
 *
 * The account page is the one page that exists to act on ONE account, so its writes are
 * labelled buttons in a `group "Account actions"` drawn before the Account details, and Change
 * role / Change groups open pickers pre-filled from the account.
 *
 * The criteria share their ID family with the directory story
 * (`specs/admin/dashboard/data-users.spec.ts`); they live here, beside it, as the Access views
 * and the labels do. The ban pair, the confirms and the delete are in `data-users.spec.ts`
 * (`-036 .. -038`).
 */

import { accountItem, items, openTargetOf, usersDirectory } from '@/specs/admin/_items'
import { rowActionNames } from '@/specs/admin/_row-actions'
import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }
const ENDUSER = { email: 'enduser@example.com', password: 'UserPass123!', name: 'App User' }
const READER = { email: 'reader@example.com', password: 'ReaderPass123!', name: 'Console Reader' }

/** An auth-enabled app declaring two groups, so the group picker has a choice to make. */
const groupsApp = {
  name: 'admin-dashboard-data-users-account-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    groups: [
      { name: 'facilitation', description: 'Runs the workshops' },
      { name: 'coaching', description: 'Follows each participant' },
    ],
  },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/** Three colleagues whose names and e-mails share no substring, for the directory's filters. */
const DIRECTORY_ACCOUNTS = [
  { email: 'a.okonkwo@example.com', password: 'UserPass123!', name: 'Adaeze Okonkwo' },
  { email: 'b.lindqvist@example.com', password: 'UserPass123!', name: 'Bjorn Lindqvist' },
  { email: 'c.matsumoto@example.com', password: 'UserPass123!', name: 'Chiyo Matsumoto' },
] as const

/** The directory body, narrowed to what the filter criteria read. */
interface DirectoryBody {
  readonly users: readonly { readonly email: string }[]
}

/**
 * The alpha of a control's computed background: 1 for a solid fill, below 1 for
 * a tint. A weight read off the paint, so it does not depend on a class name.
 */
const backgroundAlpha = (control: Locator): Promise<number> =>
  control.evaluate((element) => {
    const { backgroundColor } = getComputedStyle(element)
    const slash = /\/\s*([\d.]+)(%?)\s*\)$/.exec(backgroundColor)
    if (slash !== null) return Number(slash[1]) / (slash[2] === '%' ? 100 : 1)
    const rgba = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/.exec(backgroundColor)
    return rgba === null ? 1 : Number(rgba[1])
  })

/**
 * The directory on `/_admin/users`: a table of accounts from the `sm`
 * breakpoint up and a list of items below it (DEC-1689 point 6), each person
 * titled by their email and ending with their Actions menu.
 */
const usersGrid = (page: Page) => usersDirectory(page)

/** The next directory read carrying `param=value`. */
const directoryReadWith = (page: Page, param: string, value: string) =>
  page.waitForResponse((response) => {
    const url = new URL(response.url())
    return url.pathname === '/api/admin/users' && url.searchParams.get(param) === value
  })

/** The directory accounts the grid shows, by e-mail, in no particular order. */
const shownDirectoryAccounts = async (page: Page): Promise<readonly string[]> => {
  const texts = await items(usersGrid(page)).allInnerTexts()
  return DIRECTORY_ACCOUNTS.map((account) => account.email)
    .filter((email) => texts.some((text) => text.includes(email)))
    .sort()
}

/**
 * Seeds `DIRECTORY_ACCOUNTS` as members, makes Bjorn a viewer and bans Chiyo,
 * signed in as the admin — the directory's filters have one account each to find.
 */
async function seedViewerAndBanned(
  page: Page,
  signUp: (input: { email: string; password: string; name: string }) => Promise<{
    readonly user: { readonly id: string }
  }>,
  signIn: (input: { email: string; password: string }) => Promise<unknown>
): Promise<void> {
  const ids: string[] = []
  for (const account of DIRECTORY_ACCOUNTS) ids.push((await signUp(account)).user.id)
  await signIn({ email: ADMIN.email, password: ADMIN.password })
  const demoted = await page.request.post('/api/auth/admin/set-role', {
    data: { userId: ids[1], role: 'viewer' },
  })
  expect(demoted.ok()).toBe(true)
  const banned = await page.request.post('/api/auth/admin/ban-user', { data: { userId: ids[2] } })
  expect(banned.ok()).toBe(true)
}

/**
 * The everyday gestures, in the order the page draws them at its head: the two
 * writes, then the download of the person's data (the operator export,
 * `data-users-export.spec.ts`). Lift ban joins them only while the account is
 * banned.
 */
const ACCOUNT_GESTURES = ['Change role', 'Change groups', 'Export data'] as const

/** The three writes that cut access, set apart in a card of their own (`-076`). */
const DANGER_GESTURES = ['End all sessions', 'Ban', 'Delete account'] as const

/** The card holding End all sessions, Ban and Delete account, apart from the everyday writes. */
const accountDanger = (page: Page) =>
  page.getByRole('main').getByRole('region', { name: 'End sessions, ban or delete' })

/**
 * `-070`: the note on your own account, in two parts: the fact, then who can
 * do what this page does not offer you.
 */
async function expectSelfNote(page: Page): Promise<void> {
  const note = page.getByTestId('user-account-self-note')
  await expect(note).toContainText('This is your account.')
  await expect(note).toContainText('To ban or delete it, ask another admin.')
}

/**
 * The account's header: the person's name as the page's `h1`, their role and
 * their status (Active or Banned) as badges, and their email.
 */
const accountHeader = (page: Page) => page.getByTestId('user-account-identity')

/**
 * The opaque id of the account holding `email`, read from the directory as
 * the signed-in operator reads it. An account page is addressed by this id, never by
 * the email.
 */
const accountIdOf = async (page: Page, email: string): Promise<string> => {
  const read = await page.request.get(`/api/admin/users?q=${encodeURIComponent(email)}`)
  expect(read.status(), `the directory reads ${email}`).toBe(200)
  const { users } = (await read.json()) as {
    readonly users: ReadonlyArray<{ readonly id: string; readonly email: string }>
  }
  const user = users.find((candidate) => candidate.email === email)
  expect(user, `${email} is in the directory`).toBeDefined()
  return user!.id
}

/** One account's page, addressed by its id. */
const accountAddress = async (page: Page, email: string): Promise<string> =>
  `/_admin/users/${await accountIdOf(page, email)}`

/** The account's writes: one group of labelled buttons in the main landmark. */
const accountActions = (page: Page) =>
  page.getByRole('main').getByRole('group', { name: 'Account actions' })

/** One labelled fact of the account — its term and the value beside it. */
const accountFact = (page: Page, term: string) =>
  page
    .getByRole('main')
    .getByRole('region', { name: 'Account details' })
    .getByTestId('user-account-facts')
    .locator('dl > div')
    .filter({ has: page.getByText(term, { exact: true }) })

/**
 * -082: the server answers a colleague's removal before the removal ends. The
 * administrator is told that it is not confirmed, and stays on the account.
 */
async function expectUnansweredDeletionToldAsNotConfirmed(page: Page): Promise<void> {
  // GIVEN: a colleague's page, on a server whose answer to a removal comes before the removal ends
  const address = await accountAddress(page, ENDUSER.email)
  await page.goto(address)
  await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)
  const removal = '**/api/auth/admin/remove-user'
  await page.route(removal, (route) =>
    route.fulfill({
      status: 504,
      json: { message: 'Gateway Timeout', code: 'GATEWAY_TIMEOUT' },
    })
  )

  // WHEN: the administrator deletes the account and confirms
  await page.getByRole('button', { name: 'Delete account', exact: true }).click()
  await page
    .getByRole('alertdialog', { name: `Delete ${ENDUSER.name}’s account?` })
    .getByRole('button', { name: 'Delete account' })
    .click()

  // THEN: the notice says that the deletion is not confirmed, and not that nothing changed
  const notice = page.locator('[data-toast]')
  await expect(notice).toContainText(/not confirmed/i)
  await expect(notice).not.toContainText(/nothing changed|account deleted/i)

  // AND: the page is still the colleague's
  expect(new URL(page.url()).pathname).toBe(address)
  await page.unroute(removal)
}

/**
 * ADMIN-DASHBOARD-DATA-USERS-080, shared by the @spec and the regression.
 *
 * The caller has signed an administrator in, and `ENDUSER` is not banned.
 */
async function expectBanShowsOnAccountPageInPlace(page: Page): Promise<void> {
  // GIVEN: a colleague's account page, which reads Active
  await page.goto(await accountAddress(page, ENDUSER.email))
  await expect(accountHeader(page)).toContainText('Active')
  // A mark on the document: a document loaded again would not carry it
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-kept-document', '')
  })

  // WHEN: the administrator bans the account from its own page
  const banned = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/auth/admin/ban-user'
  )
  await accountDanger(page).getByRole('button', { name: 'Ban', exact: true }).click()
  await page
    .getByRole('alertdialog', { name: `Ban ${ENDUSER.name}?` })
    .getByRole('button', { name: 'Ban', exact: true })
    .click()
  // THEN (control): the ban was accepted
  expect((await banned).status()).toBe(200)

  // AND: the header the server drew reads Banned, and the page offers to lift the ban
  await expect(accountHeader(page)).toContainText('Banned')
  await expect(accountHeader(page)).not.toContainText('Active')
  await expect(
    page.getByRole('main').getByRole('button', { name: 'Lift ban', exact: true })
  ).toBeVisible()
  // ... on the document she was reading: none was loaded
  await expect(page.locator('html[data-kept-document]')).toHaveCount(1)

  // WHEN: she lifts the ban, still on the page
  await page.getByRole('main').getByRole('button', { name: 'Lift ban', exact: true }).click()

  // THEN: the header reads Active again, on the same document
  await expect(accountHeader(page)).toContainText('Active')
  await expect(accountHeader(page)).not.toContainText('Banned')
  await expect(page.locator('html[data-kept-document]')).toHaveCount(1)
}

/**
 * ADMIN-DASHBOARD-DATA-USERS-063, shared by the @spec and the regression.
 *
 * The caller has signed an administrator in, and `ENDUSER` holds the member
 * role and the one group `held`.
 */
async function expectAccountGesturesAsLabelledButtons(
  page: Page,
  held: 'coaching' | 'facilitation'
): Promise<void> {
  const other = held === 'coaching' ? 'facilitation' : 'coaching'
  await page.goto(await accountAddress(page, ENDUSER.email))
  await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)

  // THEN: the writes are labelled buttons at the head of the page, before the
  // account's details — not a card whose one control is an unlabelled `…`
  const account = accountActions(page)
  await expect(account.getByRole('button')).toHaveText([...ACCOUNT_GESTURES])
  // AND: End all sessions, Ban and Delete account are set apart below, in a card of their own
  await expect(accountDanger(page).getByRole('button')).toHaveText([...DANGER_GESTURES])
  const actionsFirst = await account.evaluate((group) => {
    const details = document.querySelector('main [aria-label="Account details"]')
    return (
      details !== null &&
      (group.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    )
  })
  expect(actionsFirst, 'the account actions are drawn before the account details').toBe(true)

  // AND: there is no actions card — no grid, and no `…` menu trigger
  await expect(page.getByRole('main').getByRole('table', { name: 'Account actions' })).toHaveCount(
    0
  )
  await expect(page.getByRole('main').locator('[data-row-actions-trigger]')).toHaveCount(0)

  // WHEN: Change role is pressed
  await account.getByRole('button', { name: 'Change role', exact: true }).click()

  // THEN: the role picker opens on the account's own role, by its label
  const roles = page.getByRole('menu', { name: 'Role' })
  await expect(roles.getByRole('menuitemradio', { checked: true })).toHaveText([/^member$/i])
  await page.keyboard.press('Escape')
  await expect(roles).toHaveCount(0)

  // WHEN: Change groups is pressed
  await account.getByRole('button', { name: 'Change groups', exact: true }).click()

  // THEN: the group picker opens with the one group the account holds checked
  const groups = page.getByRole('menu', { name: 'Groups' })
  await expect(groups.getByRole('menuitemcheckbox', { checked: true })).toHaveText([
    new RegExp(`^${held}$`, 'i'),
  ])

  // WHEN: the operator adds the other group and saves
  const saved = page.waitForResponse(
    (res) =>
      /\/api\/admin\/users\/[^/]+\/groups$/.test(new URL(res.url()).pathname) &&
      res.request().method() === 'PUT'
  )
  await groups.getByRole('menuitemcheckbox', { name: new RegExp(`^${other}$`, 'i') }).click()
  await groups.getByRole('menuitem', { name: 'Save', exact: true }).click()

  // THEN: the whole set is written, and the Groups fact reads both
  expect((await saved).status()).toBe(200)
  await expect(page.locator('[data-toast]', { hasText: 'Groups updated' })).toBeVisible()
  await expect(accountFact(page, 'Groups')).toContainText(new RegExp(held, 'i'))
  await expect(accountFact(page, 'Groups')).toContainText(new RegExp(other, 'i'))

  // AND: the buttons, drawn again by that re-read, still answer
  await account.getByRole('button', { name: 'Change groups', exact: true }).click()
  await expect(
    page.getByRole('menu', { name: 'Groups' }).getByRole('menuitemcheckbox', { checked: true })
  ).toHaveCount(2)
  await page.keyboard.press('Escape')
}

/**
 * ADMIN-DASHBOARD-DATA-USERS-064, shared by the @spec and the regression.
 *
 * The caller has signed in a console reader WITHOUT `administer-accounts` (the
 * `admin-viewer` tier), and `ENDUSER` exists.
 */
async function expectAccountGesturesAbsentForReader(page: Page): Promise<void> {
  await page.goto(await accountAddress(page, ENDUSER.email))

  // THEN (positive control): the reader is served the account — what follows
  // is the page withholding the writes, not a page that failed to load
  await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)

  // AND: no write is offered, labelled or behind a menu
  await expect(accountActions(page)).toHaveCount(0)
  await expect(accountDanger(page)).toHaveCount(0)
  for (const label of [...ACCOUNT_GESTURES, ...DANGER_GESTURES, 'Lift ban']) {
    await expect(
      page.getByRole('main').getByRole('button', { name: label, exact: true })
    ).toHaveCount(0)
  }
  await expect(page.getByRole('main').locator('[data-row-actions-trigger]')).toHaveCount(0)
}

/** Promote a signed-up account to the read-only console tier. */
const READER_TO_CONSOLE_TIER = `UPDATE auth."user" SET role = 'admin-viewer' WHERE email = '${READER.email}'`

/**
 * From the directory, pressing the end user's item opens their account at
 * `/_admin/users/<id>`: the address carries no `@` and no part of the email,
 * the breadcrumb's last crumb and the page heading still name the person, and
 * the page reads that one account.
 */
async function expectAccountOpensByItsId(page: Page, userId: string): Promise<void> {
  await page.goto('/_admin/users')
  await openTargetOf(accountItem(usersGrid(page), ENDUSER.email)).click()
  await expect(page).toHaveURL(new RegExp(`/_admin/users/${userId}$`))
  const address = decodeURIComponent(page.url())
  expect(address).not.toContain('@')
  expect(address).not.toContain(ENDUSER.email.split('@')[0]!)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(ENDUSER.name)
  const leaf = page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
  await expect(leaf).toHaveText(new RegExp(`${ENDUSER.name}|${ENDUSER.email}`))
  await expect(page.getByRole('main')).toContainText(ENDUSER.email)
}

test.describe('US-ADMIN-DASHBOARD-DATA-USERS-ACCOUNT: the account page carries its writes as labelled buttons', () => {
  test(
    'ADMIN-DASHBOARD-DATA-USERS-063: the account page carries its everyday gestures as labelled buttons at its head — Change role, Change groups, Export data — End all sessions, Ban and Delete account apart in a card of their own, and the role and group pickers open pre-filled from the account',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app declaring two groups, a colleague holding the member
      // role and the coaching group, and an administrator signed in
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      const { user } = await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const joined = await page.request.put(`/api/admin/users/${user.id}/groups`, {
        data: { groups: ['coaching'] },
      })
      expect(joined.status()).toBe(200)

      // WHEN: the administrator opens the colleague's page and its two pickers
      // THEN: five labelled buttons, no card, pickers pre-filled, and a saved group set
      await expectAccountGesturesAsLabelledButtons(page, 'coaching')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-064: an operator who may read the console but not administer accounts sees the account and none of its writes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: a colleague, and a console reader on the admin-viewer tier
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signUp(READER)
      await executeQuery(READER_TO_CONSOLE_TIER)
      await signIn({ email: READER.email, password: READER.password })

      // WHEN: the reader opens the colleague's page
      // THEN: the account is shown, and no write is offered
      await expectAccountGesturesAbsentForReader(page)

      // AND (control): an administrator on the same page is offered every
      // write, so the absence above is the gate and not a page drawing none
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(await accountAddress(page, ENDUSER.email))
      await expect(accountActions(page).getByRole('button')).toHaveText([...ACCOUNT_GESTURES])
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-065: each directory row carries when the account was created, when it last signed in, how many sessions it holds, whether it has two-factor on and how it signs in, and never a session secret',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: a colleague who joined a moment ago and signed in, and an
      // administrator signed in
      const before = Date.now()
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ENDUSER.email, password: ENDUSER.password })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the administrator reads the colleague's directory row, the read
      // the account page draws its facts from
      const readRow = async () => {
        const response = await page.request.get(
          `/api/admin/users?q=${encodeURIComponent(ENDUSER.email)}`
        )
        expect(response.status()).toBe(200)
        const body = (await response.json()) as {
          readonly users: ReadonlyArray<Readonly<Record<string, unknown>>>
        }
        const row = body.users.find((user) => user['email'] === ENDUSER.email)
        expect(row, 'the colleague is in the directory').toBeDefined()
        return row!
      }
      const row = await readRow()

      // THEN: the account says when it was created, an instant since the boot
      expect(typeof row['createdAt']).toBe('string')
      const created = Date.parse(row['createdAt'] as string)
      expect(created).toBeGreaterThanOrEqual(before - 1000)
      expect(created).toBeLessThanOrEqual(Date.now())

      // AND: when it last signed in, no earlier than it was created
      expect(typeof row['lastSignInAt']).toBe('string')
      const lastSignIn = Date.parse(row['lastSignInAt'] as string)
      expect(lastSignIn).toBeGreaterThanOrEqual(created)

      // AND: how many unexpired sessions it holds, how it signs in, and that it
      // has no second factor
      expect(Number.isInteger(row['activeSessionCount'])).toBe(true)
      expect(row['activeSessionCount'] as number).toBeGreaterThanOrEqual(1)
      expect(row['twoFactorEnabled']).toBe(false)
      expect(row['signInMethods']).toEqual(['credential'])

      // WHEN: the colleague signs in once more, from another browser
      await signIn({ email: ENDUSER.email, password: ENDUSER.password })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const after = await readRow()

      // THEN: the count rises by one and the last sign-in moves forward
      expect(after['activeSessionCount']).toBe((row['activeSessionCount'] as number) + 1)
      expect(Date.parse(after['lastSignInAt'] as string)).toBeGreaterThanOrEqual(lastSignIn)

      // AND: a fact about a session is never the session: no token, no address
      const serialised = JSON.stringify(after)
      expect(serialised).not.toMatch(/token|ipAddress|userAgent/i)

      // AND: a member still gets the anonymous 404 for the same read
      await signIn({ email: ENDUSER.email, password: ENDUSER.password })
      const refused = await page.request.get('/api/admin/users')
      expect(refused.status()).toBe(404)
    }
  )

  // ==========================================================================
  /**
   * Your own page never offers Ban or Delete account.
   *
   * The page gates those two gestures on `visibility.condition` (`$user.email neq
   * $param.email`), and this holds the outcome on the mounted console.
   */
  test(
    'ADMIN-DASHBOARD-DATA-USERS-067: an administrator on their own account page is offered neither Ban nor Delete account, while the same administrator on a colleague’s page is offered both',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: a colleague, and the administrator signed in
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the administrator opens a colleague's page
      await page.goto(await accountAddress(page, ENDUSER.email))
      await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)

      // THEN (control): both gestures are offered there, so their absence
      // below is the self-protection and not a page drawing none
      const colleague = page.getByRole('main')
      await expect(colleague.getByRole('button', { name: 'Ban', exact: true })).toBeVisible()
      await expect(
        colleague.getByRole('button', { name: 'Delete account', exact: true })
      ).toBeVisible()

      // WHEN: the administrator opens their own page
      await page.goto(await accountAddress(page, ADMIN.email))
      await expect(accountFact(page, 'Email')).toContainText(ADMIN.email)

      // THEN: neither Ban nor Delete account is drawn — not hidden, absent
      await expect(page.getByRole('button', { name: 'Ban', exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Delete account', exact: true })).toHaveCount(0)
      const html = await (await page.request.get(await accountAddress(page, ADMIN.email))).text()
      expect(html).not.toContain('/api/auth/admin/remove-user')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-082: a deletion answered before its end is told as not confirmed, never as nothing changed nor as done, and the page stays on the account',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an administrator and a colleague, the administrator signed in
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they delete the colleague's account, and the answer comes before the removal ends
      // THEN: the notice says it is not confirmed, and the page is still the colleague's
      await expectUnansweredDeletionToldAsNotConfirmed(page)
    }
  )

  /**
   * ADMIN-DASHBOARD-DATA-USERS-068 / -069.
   *
   * Story US-ADMIN-DASHBOARD-DATA-USERS holds the directory's wire criteria beside `-065`. A Role
   * or Status facet applied to the rows the page already holds would answer for the page, not for
   * the instance, so the two filters are applied on the server, exactly as `q` is, and combine with
   * it.
   */
  test(
    'ADMIN-DASHBOARD-DATA-USERS-068: ?role= answers only the accounts holding that role, combined with ?q=, and a role nobody holds answers an empty directory',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: three members, one of them made a viewer, and the admin signed in
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      const ids: string[] = []
      for (const account of DIRECTORY_ACCOUNTS) ids.push((await signUp(account)).user.id)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const demoted = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: ids[1], role: 'viewer' },
      })
      expect(demoted.ok()).toBe(true)

      // WHEN: the operator asks for the members only
      const members = await page.request.get('/api/admin/users?role=member')

      // THEN: exactly the two members — not the viewer, not the admin
      expect(members.status()).toBe(200)
      const memberEmails = ((await members.json()) as DirectoryBody).users.map((u) => u.email)
      expect([...memberEmails].sort()).toEqual(['a.okonkwo@example.com', 'c.matsumoto@example.com'])

      // AND: the role combines with the search — a member named Okonkwo
      const both = await page.request.get('/api/admin/users?role=member&q=Okonkwo')
      expect(both.status()).toBe(200)
      expect(((await both.json()) as DirectoryBody).users.map((u) => u.email)).toEqual([
        'a.okonkwo@example.com',
      ])

      // AND: a role nobody holds is an empty directory, never the whole one
      const nobody = await page.request.get('/api/admin/users?role=auditor')
      expect(nobody.status()).toBe(200)
      expect(((await nobody.json()) as DirectoryBody).users).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-069: ?status=banned answers only banned accounts and ?status=active only the others, and a member asking with either still gets the 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: three members, one of them banned, and the admin signed in
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      const ids: string[] = []
      for (const account of DIRECTORY_ACCOUNTS) ids.push((await signUp(account)).user.id)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const banned = await page.request.post('/api/auth/admin/ban-user', {
        data: { userId: ids[2] },
      })
      expect(banned.ok()).toBe(true)

      // WHEN: the operator asks for the banned accounts
      const bannedRes = await page.request.get('/api/admin/users?status=banned')

      // THEN: only the banned one
      expect(bannedRes.status()).toBe(200)
      expect(((await bannedRes.json()) as DirectoryBody).users.map((u) => u.email)).toEqual([
        'c.matsumoto@example.com',
      ])

      // AND: active is every other account, the admin's own included
      const activeRes = await page.request.get('/api/admin/users?status=active')
      expect(activeRes.status()).toBe(200)
      const active = ((await activeRes.json()) as DirectoryBody).users.map((u) => u.email)
      expect([...active].sort()).toEqual(
        [ADMIN.email, 'a.okonkwo@example.com', 'b.lindqvist@example.com'].sort()
      )

      // AND: a member asking the filtered directory gets the 404
      await page.request.post('/api/auth/sign-out')
      await signIn({ email: DIRECTORY_ACCOUNTS[0].email, password: DIRECTORY_ACCOUNTS[0].password })
      expect((await page.request.get('/api/admin/users?status=banned')).status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-071: the directory’s console-access and status filters each ask the server for that choice alone, and the list holds only the accounts it answers',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: three colleagues — Adaeze a member, Bjorn a viewer, Chiyo banned
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await seedViewerAndBanned(page, signUp, signIn)
      await page.goto('/_admin/users')
      await expect(usersGrid(page)).toContainText(DIRECTORY_ACCOUNTS[2].email)
      expect(await shownDirectoryAccounts(page)).toHaveLength(3)

      // AND: the role filter asks who can open the console, under Everyone
      const access = page.getByRole('combobox', { name: 'Filter by console access' })
      await expect(access.locator('option').first()).toHaveText('Everyone')

      // WHEN: the operator keeps those who can open the console
      const openers = directoryReadWith(page, 'consoleAccess', 'yes')
      await access.selectOption({ label: 'Can open the console' })

      // THEN: the filter travels to the server, and none of the three
      // colleagues — a member, a viewer and a banned member — is listed
      expect((await openers).status()).toBe(200)
      await expect.poll(() => shownDirectoryAccounts(page)).toEqual([])
      await expect(usersGrid(page)).toContainText(ADMIN.email)

      // WHEN: the operator clears it and chooses Banned
      await access.selectOption({ label: 'Everyone' })
      const status = page.getByRole('combobox', { name: 'Filter by status' })
      await expect(status.locator('option')).toHaveText(['All statuses', 'Active', 'Banned'])
      const bannedRead = directoryReadWith(page, 'status', 'banned')
      await status.selectOption('banned')

      // THEN: the status travels to the server, and the list holds Chiyo alone
      expect((await bannedRead).status()).toBe(200)
      await expect.poll(() => shownDirectoryAccounts(page)).toEqual([DIRECTORY_ACCOUNTS[2].email])

      // WHEN: the operator chooses Active instead
      const activeRead = directoryReadWith(page, 'status', 'active')
      await status.selectOption('active')

      // THEN: the two colleagues who are not banned are back, and Chiyo is not
      expect((await activeRead).status()).toBe(200)
      await expect
        .poll(() => shownDirectoryAccounts(page))
        .toEqual([DIRECTORY_ACCOUNTS[0].email, DIRECTORY_ACCOUNTS[1].email])
    }
  )

  // `-072`: an email in an address lands in browser history, access logs and referrers.
  // The account page is addressed by the account's opaque id; the person is still named
  // in the breadcrumb and the header.
  test(
    'ADMIN-DASHBOARD-DATA-USERS-072: pressing a directory row opens the account at an address carrying its opaque id and no email, while the breadcrumb and the header still name the person',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      // GIVEN: an admin on the directory, which lists an end user
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      const { user } = await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator presses the end user's row
      // THEN: the account opens at its id, with no email in the address, and
      // the breadcrumb and the heading still name the person
      await expectAccountOpensByItsId(page, user.id)
    }
  )

  // ==========================================================================
  // The row menu follows the reader, the confirm names
  // what it does, and the role filter asks who can open the console. The
  // self-protection on the account page itself already holds (-067, -070); a
  // self-ban that reaches the server anyway stays refused, covered by
  // specs/user-management/admin-user-management/ban-and-unban-a-user.spec.ts.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-DATA-USERS-074: the menu on your own directory row offers neither End all sessions, Ban nor Delete account, your name carries a "You" caption beneath it, and a colleague’s row offers all three',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an administrator and a colleague, the administrator signed in
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the administrator opens the directory
      await page.goto('/_admin/users')
      const ownRow = accountItem(usersGrid(page), ADMIN.email)
      const colleagueRow = accountItem(usersGrid(page), ENDUSER.email)
      await expect(colleagueRow).toBeVisible()

      // THEN: their own row keeps the everyday writes and none that can only fail
      const ownActions = await rowActionNames(ownRow)
      expect(ownActions).toContain('Change role')
      expect(ownActions).toContain('Change groups')
      for (const refused of ['End all sessions', 'Ban', 'Delete account']) {
        expect(ownActions).not.toContain(refused)
      }

      // AND: the row says whose it is, as a caption under the name, and only
      // that row does: the name itself is left as the account holds it. The
      // Name column draws the directory's `selfLabel` as its `secondaryField`,
      // which the server sends on the reader's own row only
      const ownName = ownRow.locator('[data-field="name"]')
      await expect(ownName).toContainText(ADMIN.name)
      await expect(ownName).not.toContainText('(you)')
      const caption = ownName.getByText('You', { exact: true })
      await expect(caption).toBeVisible()
      const [nameBox, captionBox] = [
        await ownName.getByText(ADMIN.name, { exact: true }).boundingBox(),
        await caption.boundingBox(),
      ]
      expect(captionBox?.y ?? 0).toBeGreaterThan(nameBox?.y ?? Number.POSITIVE_INFINITY)
      await expect(colleagueRow.locator('[data-field="name"]')).toHaveText(ENDUSER.name)

      // AND (control): the colleague's row offers the same set as the account page
      const colleagueActions = await rowActionNames(colleagueRow)
      for (const offered of ['End all sessions', 'Ban', 'Delete account']) {
        expect(colleagueActions).toContain(offered)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-075: every account confirm names the person and sets Cancel left of the verb; the verb is tinted on a reversible Ban and a solid fill on an irreversible Delete account',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: a colleague's account page, an administrator signed in
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(await accountAddress(page, ENDUSER.email))
      const danger = page.getByTestId('user-account-danger')

      // WHEN: the administrator presses Ban
      await danger.getByRole('button', { name: 'Ban', exact: true }).click()

      // THEN: the confirm names the person, Cancel comes first, and the verb,
      // which Lift ban undoes, is a tint rather than a fill
      const ban = page.getByRole('alertdialog', { name: `Ban ${ENDUSER.name}?` })
      await expect(ban.getByRole('button')).toHaveText(['Cancel', 'Ban'])
      expect(await backgroundAlpha(ban.getByRole('button', { name: 'Ban' }))).toBeLessThan(1)
      await ban.getByRole('button', { name: 'Cancel' }).click()

      // WHEN: the administrator presses Delete account
      await danger.getByRole('button', { name: 'Delete account', exact: true }).click()

      // THEN: the same order, and the verb nothing undoes is a solid fill
      const remove = page.getByRole('alertdialog', { name: `Delete ${ENDUSER.name}’s account?` })
      await expect(remove.getByRole('button')).toHaveText(['Cancel', 'Delete account'])
      expect(await backgroundAlpha(remove.getByRole('button', { name: 'Delete account' }))).toBe(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-076: End all sessions leaves the everyday writes and joins Ban and Delete account in one card named End sessions, ban or delete, each verb beside its consequence',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: a colleague's account page, an administrator signed in
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the administrator opens the account
      await page.goto(await accountAddress(page, ENDUSER.email))

      // THEN: the three verbs that cut access sit together, in reading order
      const card = page.getByRole('main').getByRole('region', {
        name: 'End sessions, ban or delete',
      })
      await expect(card.getByRole('button')).toHaveText([
        'End all sessions',
        'Ban',
        'Delete account',
      ])

      // AND: each row states what its verb does, one line per verb, not one
      // paragraph for the card
      await expect(card.getByTestId('user-account-danger-consequence')).toHaveCount(3)

      // AND: the everyday writes no longer hold End all sessions
      await expect(
        page.getByRole('group', { name: 'Account actions' }).getByRole('button')
      ).toHaveText([...ACCOUNT_GESTURES])
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-077: the role filter asks who can open the console in three plain choices, while the Role column keeps the app’s own role names',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an administrator, two members and a viewer, none of the three
      // able to open the console
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await seedViewerAndBanned(page, signUp, signIn)
      await page.goto('/_admin/users')
      await expect(usersGrid(page)).toContainText(DIRECTORY_ACCOUNTS[0].email)

      // WHEN: the operator reads the filter
      const access = page.getByRole('combobox', { name: 'Filter by console access' })

      // THEN: it offers the three plain choices, not the list of roles
      await expect(access.locator('option')).toHaveText([
        'Everyone',
        'Can open the console',
        'Cannot open the console',
      ])

      // WHEN: the operator keeps those who cannot open the console
      const narrowed = directoryReadWith(page, 'consoleAccess', 'no')
      await access.selectOption({ label: 'Cannot open the console' })

      // THEN: the filter travels to the server, and the administrator is gone
      expect((await narrowed).status()).toBe(200)
      await expect
        .poll(() => shownDirectoryAccounts(page))
        .toEqual(DIRECTORY_ACCOUNTS.map((account) => account.email))
      await expect(usersGrid(page)).not.toContainText(ADMIN.email)

      // AND: the Role column still prints the role, not the console access
      await expect(
        accountItem(usersGrid(page), DIRECTORY_ACCOUNTS[1].email).locator(
          '[data-field="roleLabel"]'
        )
      ).toHaveText('Viewer')
    }
  )

  test.fixme(
    'ADMIN-DASHBOARD-DATA-USERS-078: choosing a role that cannot open the console in the Invite dialog says where that person lands, and choosing Admin takes the note away',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the Users page, an administrator signed in
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      // WHEN: the administrator opens Invite, which starts on Viewer
      await page.getByRole('button', { name: 'Invite', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Invite a teammate' })
      const chooseRole = async (role: string) => {
        await dialog.getByLabel('Role').click()
        await page.getByRole('option', { name: role, exact: true }).click()
      }
      const note = dialog.getByText(
        'They won’t see this console: it is for admins. After joining, they land in your app.'
      )

      // THEN: the note is there before anyone sends the invitation
      await expect(note).toBeVisible()

      // WHEN: the administrator chooses Admin instead
      await chooseRole('Admin')

      // THEN: the note goes, because an admin does see the console
      await expect(note).toHaveCount(0)

      // WHEN: the administrator goes back to Member
      await chooseRole('Member')

      // THEN: the note returns
      await expect(note).toBeVisible()
    }
  )

  test.fixme(
    'ADMIN-DASHBOARD-DATA-USERS-079: an empty Invitations list and an account with no access each say what to do next under the fact that they are empty',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app with no invitation sent and a colleague holding no access
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the administrator opens the Invitations half
      await page.goto('/_admin/users?tab=invitations')

      // THEN: the fact comes with its next step
      const main = page.getByRole('main')
      await expect(main.getByText('No invitations outstanding.')).toBeVisible()
      await expect(main.getByText('Invite someone from the button above.')).toBeVisible()

      // WHEN: the administrator opens the colleague's account
      await page.goto(await accountAddress(page, ENDUSER.email))

      // THEN: the access grid says how a grant comes to exist, not only that
      // none does: its empty description, under the fact that it is empty
      await expect(main.getByRole('table').locator('[data-slot="empty-description"]')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-081: Delete account on a colleague’s page erases the account as fully as the person’s own erasure, so the records she wrote go with it and the administrator’s stay',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, request, signIn, signUp, executeQuery }) => {
      // GIVEN: a client book where the administrator and a colleague each filed a client
      await startServerWithSchema(
        {
          name: 'admin-dashboard-data-users-erasure-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'clients',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'filed_by', type: 'created-by' },
              ],
              permissions: { read: 'authenticated', create: 'authenticated' },
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      const { user: colleague } = await signUp(ENDUSER)
      expect(
        (
          await request.post('/api/tables/1/records', {
            data: { fields: { name: 'Fromagerie Vasseur' } },
          })
        ).status()
      ).toBe(201)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(
        (
          await request.post('/api/tables/1/records', {
            data: { fields: { name: 'Librairie du Quai' } },
          })
        ).status()
      ).toBe(201)
      const clientsFiledBy = async (userId: string) =>
        (await executeQuery('SELECT name FROM clients WHERE filed_by = $1', [userId])).rows

      // WHEN: the administrator presses Delete account on the colleague's page and confirms
      await page.goto(await accountAddress(page, ENDUSER.email))
      await page
        .getByTestId('user-account-danger')
        .getByRole('button', { name: 'Delete account', exact: true })
        .click()
      await page
        .getByRole('alertdialog', { name: `Delete ${ENDUSER.name}’s account?` })
        .getByRole('button', { name: 'Delete account' })
        .click()

      // THEN: the account is gone, and the client the colleague filed went with it
      await expect
        .poll(
          async () =>
            (await executeQuery('SELECT id FROM auth.user WHERE id = $1', [colleague.id])).rows
              .length
        )
        .toBe(0)
      expect(await clientsFiledBy(colleague.id)).toEqual([])

      // AND: the administrator's client stays
      const admin = await executeQuery('SELECT id FROM auth.user WHERE email = $1', [ADMIN.email])
      expect(await clientsFiledBy((admin.rows[0] as { id: string }).id)).toEqual([
        { name: 'Librairie du Quai' },
      ])
    }
  )

  // REGRESSION (@regression) — one boot serves both criteria: the reader's
  // view first (it changes nothing), then the administrator's writes.
  // ==========================================================================
  /**
   * ADMIN-DASHBOARD-DATA-USERS-080: what the account page shows after one of its
   * own writes, with no document load. A write to the user directory refreshes what the
   * server drew of the page by itself.
   */
  test(
    'ADMIN-DASHBOARD-DATA-USERS-080: banning an account from its own page, then lifting the ban, shows Banned then Active in the page’s header and swaps Ban for Lift ban, with no document load',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an administrator and a colleague, the administrator signed in
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the administrator bans the colleague from the account page, then lifts the ban
      // THEN: the page shows each state in place
      await expectBanShowsOnAccountPageInPlace(page)
    }
  )

  /**
   * ADMIN-DASHBOARD-DATA-USERS-070 — the card is gated on `$user.email neq $param.email`,
   * and the self note on its `eq` twin. A mounted console page renders without
   * a session, and resolves the viewer's id and email (DEC-799) so the gate holds
   * under the `/_admin` mount as it does on a standalone app.
   */
  test(
    'ADMIN-DASHBOARD-DATA-USERS-070: on your own account the End sessions, ban or delete card is not offered, and a note says another admin must do it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an administrator and a colleague, the administrator signed in
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the administrator opens their OWN account
      await page.goto(await accountAddress(page, ADMIN.email))
      await expect(accountHeader(page)).toContainText(ADMIN.email)

      // THEN: neither write that removes access is offered on it …
      await expect(page.getByTestId('user-account-danger')).toHaveCount(0)
      for (const label of DANGER_GESTURES) {
        await expect(
          page.getByRole('main').getByRole('button', { name: label, exact: true })
        ).toHaveCount(0)
      }

      // … and a note says why, and who can
      await expectSelfNote(page)

      // AND (control): the colleague's account offers both, and no note
      await page.goto(await accountAddress(page, ENDUSER.email))
      await expect(accountDanger(page).getByRole('button')).toHaveText([...DANGER_GESTURES])
      await expect(page.getByTestId('user-account-self-note')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-REGRESSION-12: a console reader finds an account with no writes, and an administrator finds its writes as labelled buttons with pickers pre-filled from the account',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery, request }) => {
      await test.step('Setup: a colleague in the facilitation group, and a console reader', async () => {
        await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
        const { user } = await signUp(ENDUSER)
        await signUp(READER)
        await executeQuery(READER_TO_CONSOLE_TIER)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const joined = await page.request.put(`/api/admin/users/${user.id}/groups`, {
          data: { groups: ['facilitation'] },
        })
        expect(joined.status()).toBe(200)
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-064: the console reader sees the account and none of its writes', async () => {
        await signIn({ email: READER.email, password: READER.password })
        await expectAccountGesturesAbsentForReader(page)
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-063: the administrator finds labelled buttons and pre-filled pickers', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await expectAccountGesturesAsLabelledButtons(page, 'facilitation')
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-067: an administrator on their own account page is offered neither Ban nor Delete account, while on a colleague’s page both are offered', async () => {
        await page.goto(await accountAddress(page, ENDUSER.email))
        await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)
        const colleague = page.getByRole('main')
        await expect(colleague.getByRole('button', { name: 'Ban', exact: true })).toBeVisible()
        await expect(
          colleague.getByRole('button', { name: 'Delete account', exact: true })
        ).toBeVisible()
        await page.goto(await accountAddress(page, ADMIN.email))
        await expect(accountFact(page, 'Email')).toContainText(ADMIN.email)
        await expect(page.getByRole('button', { name: 'Ban', exact: true })).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Delete account', exact: true })).toHaveCount(
          0
        )
        const html = await (await page.request.get(await accountAddress(page, ADMIN.email))).text()
        expect(html).not.toContain('/api/auth/admin/remove-user')
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-070: on your own account the End sessions, ban or delete card is not offered, and a note says another admin must do it', async () => {
        await page.goto(await accountAddress(page, ADMIN.email))
        await expect(accountHeader(page)).toContainText(ADMIN.email)
        await expect(page.getByTestId('user-account-danger')).toHaveCount(0)
        await expectSelfNote(page)
        await page.goto(await accountAddress(page, ENDUSER.email))
        await expect(accountDanger(page).getByRole('button')).toHaveText([...DANGER_GESTURES])
        await expect(page.getByTestId('user-account-self-note')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-065: each directory row carries when the account was created, when it last signed in, how many sessions it holds, whether it has two-factor on and how it signs in, and never a session secret', async () => {
        const readRow = async () => {
          const response = await page.request.get(
            `/api/admin/users?q=${encodeURIComponent(ENDUSER.email)}`
          )
          expect(response.status()).toBe(200)
          const { users } = (await response.json()) as {
            readonly users: ReadonlyArray<Readonly<Record<string, unknown>>>
          }
          return users.find((user) => user['email'] === ENDUSER.email)!
        }
        const row = await readRow()
        const created = Date.parse(row['createdAt'] as string)
        expect(Number.isNaN(created)).toBe(false)
        expect(Date.parse(row['lastSignInAt'] as string)).toBeGreaterThanOrEqual(created)
        expect(row['activeSessionCount'] as number).toBeGreaterThanOrEqual(1)
        expect(row['twoFactorEnabled']).toBe(false)
        expect(row['signInMethods']).toEqual(['credential'])
        await signIn({ email: ENDUSER.email, password: ENDUSER.password })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const after = await readRow()
        expect(after['activeSessionCount']).toBe((row['activeSessionCount'] as number) + 1)
        expect(JSON.stringify(after)).not.toMatch(/token|ipAddress|userAgent/i)
        await signIn({ email: ENDUSER.email, password: ENDUSER.password })
        expect((await page.request.get('/api/admin/users')).status()).toBe(404)
      })

      const directoryIds: string[] = []
      const emailsOf = async (query: string) => {
        const response = await page.request.get(`/api/admin/users${query}`)
        expect(response.status()).toBe(200)
        return ((await response.json()) as DirectoryBody).users.map((u) => u.email)
      }

      await test.step('ADMIN-DASHBOARD-DATA-USERS-068: ?role= answers only the accounts holding that role, combined with ?q=, and a role nobody holds answers an empty directory', async () => {
        for (const account of DIRECTORY_ACCOUNTS) directoryIds.push((await signUp(account)).user.id)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const demoted = await page.request.post('/api/auth/admin/set-role', {
          data: { userId: directoryIds[1], role: 'viewer' },
        })
        expect(demoted.ok()).toBe(true)
        const members = await emailsOf('?role=member&limit=200')
        expect(members).toEqual(
          expect.arrayContaining(['a.okonkwo@example.com', 'c.matsumoto@example.com'])
        )
        expect(members).not.toContain('b.lindqvist@example.com')
        expect(members).not.toContain(ADMIN.email)
        expect(await emailsOf('?role=member&q=Okonkwo')).toEqual(['a.okonkwo@example.com'])
        expect(await emailsOf('?role=auditor')).toEqual([])
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-069: ?status=banned answers only banned accounts and ?status=active only the others, and a member asking with either still gets the 404', async () => {
        const banned = await page.request.post('/api/auth/admin/ban-user', {
          data: { userId: directoryIds[2] },
        })
        expect(banned.ok()).toBe(true)
        expect(await emailsOf('?status=banned')).toEqual(['c.matsumoto@example.com'])
        const active = await emailsOf('?status=active&limit=200')
        expect(active).toEqual(
          expect.arrayContaining([ADMIN.email, 'a.okonkwo@example.com', 'b.lindqvist@example.com'])
        )
        expect(active).not.toContain('c.matsumoto@example.com')
        await page.request.post('/api/auth/sign-out')
        await signIn({
          email: DIRECTORY_ACCOUNTS[0].email,
          password: DIRECTORY_ACCOUNTS[0].password,
        })
        expect((await page.request.get('/api/admin/users?status=banned')).status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-071: the directory’s console-access and status filters each ask the server for that choice alone, and the list holds only the accounts it answers', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/users')
        await expect(usersGrid(page)).toContainText(DIRECTORY_ACCOUNTS[2].email)
        const access = page.getByRole('combobox', { name: 'Filter by console access' })
        const openers = directoryReadWith(page, 'consoleAccess', 'yes')
        await access.selectOption({ label: 'Can open the console' })
        expect((await openers).status()).toBe(200)
        await expect.poll(() => shownDirectoryAccounts(page)).toEqual([])
        await expect(usersGrid(page)).toContainText(ADMIN.email)
        await access.selectOption({ label: 'Everyone' })
        const bannedRead = directoryReadWith(page, 'status', 'banned')
        await page.getByRole('combobox', { name: 'Filter by status' }).selectOption('banned')
        expect((await bannedRead).status()).toBe(200)
        await expect.poll(() => shownDirectoryAccounts(page)).toEqual([DIRECTORY_ACCOUNTS[2].email])
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-077: the role filter asks who can open the console in three plain choices, while the Role column keeps the app’s own role names', async () => {
        await page.goto('/_admin/users')
        await expect(usersGrid(page)).toContainText(DIRECTORY_ACCOUNTS[0].email)
        const access = page.getByRole('combobox', { name: 'Filter by console access' })
        await expect(access.locator('option')).toHaveText([
          'Everyone',
          'Can open the console',
          'Cannot open the console',
        ])
        const narrowed = directoryReadWith(page, 'consoleAccess', 'no')
        await access.selectOption({ label: 'Cannot open the console' })
        expect((await narrowed).status()).toBe(200)
        await expect
          .poll(() => shownDirectoryAccounts(page))
          .toEqual(DIRECTORY_ACCOUNTS.map((account) => account.email))
        await expect(usersGrid(page)).not.toContainText(ADMIN.email)
        await expect(
          accountItem(usersGrid(page), DIRECTORY_ACCOUNTS[1].email).locator(
            '[data-field="roleLabel"]'
          )
        ).toHaveText('Viewer')
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-072: pressing a directory row opens the account at its opaque id, never its email, still naming the person', async () => {
        await expectAccountOpensByItsId(page, await accountIdOf(page, ENDUSER.email))
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-074: the menu on your own directory row offers neither End all sessions, Ban nor Delete account, your name carries a "You" caption beneath it, and a colleague’s row offers all three', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/users')
        const ownRow = accountItem(usersGrid(page), ADMIN.email)
        const colleagueRow = accountItem(usersGrid(page), ENDUSER.email)
        await expect(colleagueRow).toBeVisible()
        const ownActions = await rowActionNames(ownRow)
        expect(ownActions).toContain('Change role')
        expect(ownActions).toContain('Change groups')
        for (const refused of ['End all sessions', 'Ban', 'Delete account']) {
          expect(ownActions).not.toContain(refused)
        }
        const ownName = ownRow.locator('[data-field="name"]')
        await expect(ownName).toContainText(ADMIN.name)
        await expect(ownName.getByText('You', { exact: true })).toBeVisible()
        await expect(colleagueRow.locator('[data-field="name"]')).toHaveText(ENDUSER.name)
        const colleagueActions = await rowActionNames(colleagueRow)
        for (const offered of ['End all sessions', 'Ban', 'Delete account']) {
          expect(colleagueActions).toContain(offered)
        }
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-076: End all sessions leaves the everyday writes and joins Ban and Delete account in one card named End sessions, ban or delete, each verb beside its consequence', async () => {
        await page.goto(await accountAddress(page, ENDUSER.email))
        const card = page.getByRole('main').getByRole('region', {
          name: 'End sessions, ban or delete',
        })
        await expect(card.getByRole('button')).toHaveText([
          'End all sessions',
          'Ban',
          'Delete account',
        ])
        await expect(card.getByTestId('user-account-danger-consequence')).toHaveCount(3)
        await expect(
          page.getByRole('group', { name: 'Account actions' }).getByRole('button')
        ).toHaveText([...ACCOUNT_GESTURES])
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-075: every account confirm names the person and sets Cancel left of the verb; the verb is tinted on a reversible Ban and a solid fill on an irreversible Delete account', async () => {
        const danger = page.getByTestId('user-account-danger')
        await danger.getByRole('button', { name: 'Ban', exact: true }).click()
        const ban = page.getByRole('alertdialog', { name: `Ban ${ENDUSER.name}?` })
        await expect(ban.getByRole('button')).toHaveText(['Cancel', 'Ban'])
        expect(await backgroundAlpha(ban.getByRole('button', { name: 'Ban' }))).toBeLessThan(1)
        await ban.getByRole('button', { name: 'Cancel' }).click()
        await danger.getByRole('button', { name: 'Delete account', exact: true }).click()
        const remove = page.getByRole('alertdialog', { name: `Delete ${ENDUSER.name}’s account?` })
        await expect(remove.getByRole('button')).toHaveText(['Cancel', 'Delete account'])
        expect(await backgroundAlpha(remove.getByRole('button', { name: 'Delete account' }))).toBe(
          1
        )
        await remove.getByRole('button', { name: 'Cancel' }).click()
      })

      // Last: a ban ends the colleague's sessions, which the steps above count
      await test.step('ADMIN-DASHBOARD-DATA-USERS-080: a ban and its lifting show on the account page with no document load', async () => {
        await expectBanShowsOnAccountPageInPlace(page)
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-082: a deletion answered before its end is told as not confirmed, never as nothing changed nor as done, and the page stays on the account', async () => {
        await expectUnansweredDeletionToldAsNotConfirmed(page)
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-081: Delete account on a colleague’s page erases the account as fully as the person’s own erasure, so the records she wrote go with it and the administrator’s stay', async () => {
        // GIVEN: a client book where the administrator and a colleague each filed a client
        await startServerWithSchema(
          {
            name: 'admin-dashboard-data-users-erasure-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'clients',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  { id: 2, name: 'filed_by', type: 'created-by' },
                ],
                permissions: { read: 'authenticated', create: 'authenticated' },
              },
            ],
          },
          { adminBootstrap: ADMIN, freshDatabase: true }
        )
        const { user: colleague } = await signUp(ENDUSER)
        expect(
          (
            await request.post('/api/tables/1/records', {
              data: { fields: { name: 'Fromagerie Vasseur' } },
            })
          ).status()
        ).toBe(201)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect(
          (
            await request.post('/api/tables/1/records', {
              data: { fields: { name: 'Librairie du Quai' } },
            })
          ).status()
        ).toBe(201)
        const clientsFiledBy = async (userId: string) =>
          (await executeQuery('SELECT name FROM clients WHERE filed_by = $1', [userId])).rows

        // WHEN: the administrator presses Delete account on the colleague's page and confirms
        await page.goto(await accountAddress(page, ENDUSER.email))
        await page
          .getByTestId('user-account-danger')
          .getByRole('button', { name: 'Delete account', exact: true })
          .click()
        await page
          .getByRole('alertdialog', { name: `Delete ${ENDUSER.name}’s account?` })
          .getByRole('button', { name: 'Delete account' })
          .click()

        // THEN: the account is gone, and the client the colleague filed went with it
        await expect
          .poll(
            async () =>
              (await executeQuery('SELECT id FROM auth.user WHERE id = $1', [colleague.id])).rows
                .length
          )
          .toBe(0)
        expect(await clientsFiledBy(colleague.id)).toEqual([])

        // AND: the administrator's client stays
        const admin = await executeQuery('SELECT id FROM auth.user WHERE email = $1', [ADMIN.email])
        expect(await clientsFiledBy((admin.rows[0] as { id: string }).id)).toEqual([
          { name: 'Librairie du Quai' },
        ])
      })
    }
  )
})
