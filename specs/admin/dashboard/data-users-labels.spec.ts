/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Users directory showing roles and groups by their names
 * made readable, and drawing one actions menu per row.
 *
 * Source story: docs/user-stories/as-business-admin/admin/dashboard/data-users-labels.md
 *   → US-ADMIN-DASHBOARD-DATA-USERS-LABELS
 * Wire:   src/domain/models/api/admin/users/{roles,groups,directory}.ts
 *
 * The criteria share their ID family with the directory story
 * (`specs/admin/dashboard/data-users.spec.ts`); they live here, beside it, as the Access
 * views do.
 */

import { itemTitled, openTargetOf } from '@/specs/admin/_items'
import { rowActionNames } from '@/specs/admin/_row-actions'
import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

/**
 * Open a design-system Select and read what its list offers — each option's
 * stored value and its name — leaving the list open for {@link takeOption}.
 */
async function openOptions(
  trigger: Locator
): Promise<ReadonlyArray<{ readonly value: string; readonly text: string }>> {
  await trigger.click()
  const options = trigger.page().getByRole('listbox').getByRole('option')
  await expect(options.first()).toBeVisible()
  return options.evaluateAll((nodes) =>
    nodes.map((node) => ({
      value: node.getAttribute('data-value') ?? '',
      text: (node.textContent ?? '').trim(),
    }))
  )
}

/** Take an option from the open list by its name. */
async function takeOption(page: Page, name: string): Promise<void> {
  await page.getByRole('listbox').getByRole('option', { name, exact: true }).click()
}

/** Choose an option of a design-system Select by its name: open it, then take it. */
async function pickOption(trigger: Locator, name: string): Promise<void> {
  await trigger.click()
  await takeOption(trigger.page(), name)
}

test.use({ serverMode: 'inprocess' })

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

/** The address of one account's own page: its id, never its email. */
const accountPageOf = async (page: Page, email: string): Promise<RegExp> =>
  new RegExp(`/_admin/users/${await accountIdOf(page, email)}$`)

/** One account's own page, as an address to open. */
const accountAddress = async (page: Page, email: string): Promise<string> =>
  `/_admin/users/${await accountIdOf(page, email)}`

/**
 * A person's row in the directory, by the email it is titled with: a table row
 * from the `sm` breakpoint up, an item below it (DEC-1689 point 6). The groups
 * and the status are read on the person's page, which draws them at any width.
 */
const accountItem = (page: Page, email: string): Locator => itemTitled(page, email)

/** The item's role, as it reads on its second line. */
const itemRole = (item: Locator): Locator => item.locator('[data-field="roleLabel"]')

/** Opens a person from their item: a press on the item's open target. */
async function openAccountItem(page: Page, email: string): Promise<void> {
  await openTargetOf(accountItem(page, email)).click()
}

/**
 * The person's page header: their name, their role and their status as
 * badges, and their email.
 */
const accountHeader = (page: Page): Locator => page.getByTestId('user-account-identity')

/** The person's page fact `term` (Email, Name, Role, Groups, Status), term and value. */
const accountFact = (page: Page, term: string): Locator =>
  page
    .getByRole('main')
    .getByRole('region', { name: 'Account details' })
    .getByTestId('user-account-facts')
    .locator('dl > div')
    .filter({ has: page.getByText(term, { exact: true }) })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }
const ENDUSER = { email: 'enduser@example.com', password: 'UserPass123!', name: 'App User' }

/** An auth-enabled app with no role or group of its own: the directory's baseline. */
const usersApp = {
  name: 'admin-dashboard-data-users-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

// -- ROLES AND GROUPS BY THEIR READABLE NAMES
//
// A role or a group identifier — `accounting-read`, `admin-viewer`, `equipe-a` — is the config's
// vocabulary, not the operator's. The console shows, in order: the `label` the app declares on
// `auth.roles[]` / `auth.groups[]` (a `$t:` key in the operator's language), else the console's own
// words for a built-in role ("Admin", "Member", "Viewer", and "Admin (read-only)" for the read-only
// console tier), else the NAME made readable, its hyphens as spaces (`accounting-read` reads
// "Accounting read"). The name stays the identity every write and every permission uses, so the
// option VALUES, the sort key and the stored role are unchanged.
//
// ONE ROW MENU
//
// The directory declares two action columns — the ungated Account column holding Open, and the
// `administer-accounts`-gated Actions column. In menu display every action column the caller can
// see contributes to one menu per row. --

/**
 * An app with hyphenated custom roles and groups, so the readable name differs
 * from the identifier in every case the console shows.
 */
const namedApp = {
  name: 'admin-dashboard-data-users-labels-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [
      {
        name: 'accounting-read',
        level: 15,
        description: 'Reads the invoices, writes nothing.',
      },
      { name: 'quote-reviewer', level: 20 },
    ],
    groups: [{ name: 'equipe-a' }, { name: 'finance-team' }],
  },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/**
 * A joinery declaring labels on a custom role, on the built-in viewer, on one
 * group, and — through a translation key — on another, while one role and one
 * group declare none.
 */
const declaredLabelsApp = {
  name: 'admin-dashboard-data-users-declared-labels-app',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'groups.site': 'Site crew' },
      fr: { 'groups.site': 'Équipe chantier' },
    },
  },
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [
      { name: 'accounting-read', label: 'Accounting (read only)', level: 15 },
      { name: 'quote-reviewer', level: 20 },
      { name: 'viewer', label: 'Read only' },
    ],
    groups: [
      { name: 'comptabilite', label: 'Comptabilité' },
      { name: 'site-crew', label: '$t:groups.site' },
      { name: 'equipe-a' },
    ],
  },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/**
 * An account seeded for a person the data names who has not claimed it — the
 * row `sovrium seed` writes for `unclaimed: true`: no way to sign in, no invitation.
 */
const UNCLAIMED = { id: 'acct-marc-dubois', email: 'marc.dubois@example.com', name: 'Marc Dubois' }
const SEED_UNCLAIMED = `INSERT INTO auth.user (id, name, email, email_verified, role, created_at, updated_at)
  VALUES ('${UNCLAIMED.id}', '${UNCLAIMED.name}', '${UNCLAIMED.email}', false, 'member', NOW(), NOW())`

/** The directory row of `email`, read raw. */
const directoryRowOf = async (
  page: Page,
  email: string
): Promise<Readonly<Record<string, unknown>>> => {
  const read = await page.request.get(`/api/admin/users?q=${encodeURIComponent(email)}`)
  expect(read.status()).toBe(200)
  const { users } = (await read.json()) as {
    readonly users: ReadonlyArray<Readonly<Record<string, unknown>>>
  }
  const row = users.find((user) => user['email'] === email)
  expect(row, `${email} is in the directory`).toBeDefined()
  return row!
}

/** The unclaimed account reads "Not yet claimed" on Users; a signed-up one reads "Active". */
const expectUnclaimedStatus = async (page: Page): Promise<void> => {
  expect((await directoryRowOf(page, UNCLAIMED.email))['unclaimed']).toBe(true)
  expect((await directoryRowOf(page, ENDUSER.email))['unclaimed'] ?? false).toBe(false)
  // Both are in the directory, each as an item; an item draws no status, so
  // the status is read where the ban is read, on the person's page.
  await page.goto('/_admin/users')
  await expect(accountItem(page, UNCLAIMED.email)).toBeVisible()
  await expect(accountItem(page, ENDUSER.email)).toBeVisible()
  await page.goto(await accountAddress(page, UNCLAIMED.email))
  await expect(accountHeader(page)).toContainText('Not yet claimed')
  await expect(accountHeader(page)).not.toContainText('Active')
  await page.goto(await accountAddress(page, ENDUSER.email))
  await expect(accountHeader(page)).toContainText('Active')
  await expect(accountHeader(page)).not.toContainText('Not yet claimed')
}

test.describe('US-ADMIN-DASHBOARD-DATA-USERS-LABELS: roles and groups by their readable names, and one row menu', () => {
  test(
    'ADMIN-DASHBOARD-DATA-USERS-057: the invite dialog offers each role by its name made readable, while the value it sends is still the role name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the members of an app with hyphenated custom roles
      await startServerWithSchema(namedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      // WHEN: the admin opens Invite
      await page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'Invite' }).click()
      const dialog = page.getByRole('dialog', { name: 'Invite a teammate' })
      const role = dialog.getByLabel('Role')
      await expect(role).toBeVisible()
      const options = await openOptions(role)
      const textOf = (value: string) => options.find((option) => option.value === value)?.text

      // THEN: every role reads as its name made readable — the custom roles,
      // the console tier and the built-ins alike
      expect(textOf('accounting-read')).toBe('Accounting read')
      expect(textOf('quote-reviewer')).toBe('Quote reviewer')
      expect(textOf('admin-viewer')).toBe('Admin (read-only)')
      expect(textOf('admin')).toBe('Admin')
      expect(textOf('member')).toBe('Member')
      expect(textOf('viewer')).toBe('Viewer')

      // AND: no option shows an identifier as its text
      for (const { text } of options) expect(text).not.toMatch(/^[a-z]+(-[a-z]+)*$/)

      // WHEN: the admin invites a colleague as "Accounting read"
      await takeOption(page, 'Accounting read')
      await dialog.getByLabel('Email address').fill('camille.durand@example.com')
      await dialog.getByRole('button', { name: 'Send invitation' }).click()
      await expect(dialog).toHaveCount(0)

      // THEN: the invitation was written under the role NAME — the readable
      // name is display only
      await expect(async () => {
        const listed = await page.request.get('/api/admin/invitations')
        const { items } = (await listed.json()) as {
          readonly items: readonly { readonly email: string; readonly role: string }[]
        }
        expect(items.map(({ email, role: granted }) => [email, granted])).toEqual([
          ['camille.durand@example.com', 'accounting-read'],
        ])
      }).toPass({ timeout: 10_000 })
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-058: the directory shows an account’s role and its groups by their names made readable, never by their identifiers',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole }) => {
      // GIVEN: an accountant in both groups, and the admin in none
      await startServerWithSchema(namedApp, { adminBootstrap: ADMIN })
      const { user } = await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(user.id, 'accounting-read')
      const joined = await page.request.put(`/api/admin/users/${user.id}/groups`, {
        data: { groups: ['finance-team', 'equipe-a'] },
      })
      expect(joined.status()).toBe(200)

      // WHEN: the admin reads the directory
      await page.goto('/_admin/users')
      const row = accountItem(page, ENDUSER.email)
      await expect(row).toBeVisible()

      // THEN: the accountant's item reads her role by its name made readable
      await expect(itemRole(row)).toHaveText('Accounting read')

      // AND: no identifier is left on the item
      for (const identifier of ['accounting-read', 'finance-team', 'equipe-a']) {
        await expect(row).not.toContainText(identifier)
      }

      // AND: the admin's own item reads the built-in's readable name
      await expect(itemRole(accountItem(page, ADMIN.email))).toHaveText('Admin')

      // AND: her groups, which an item does not draw, read on her page as one
      // chip per group, each its readable name, in the order of the group names
      await openAccountItem(page, ENDUSER.email)
      const groups = accountFact(page, 'Groups')
      await expect(groups).toContainText(/Equipe a[\s\S]*Finance team/)
      for (const identifier of ['finance-team', 'equipe-a']) {
        await expect(groups).not.toContainText(identifier)
      }

      // AND (control): the stored role is still the name — only what is shown
      // changed, not what is held
      const directory = (await (await page.request.get('/api/admin/users')).json()) as {
        readonly users: readonly { readonly email: string; readonly role: string }[]
      }
      expect(directory.users.find((account) => account.email === ENDUSER.email)?.role).toBe(
        'accounting-read'
      )
    }
  )

  // `-059`: the read-only console tier reads the console's own words, "Admin
  // (read-only)".
  test(
    'ADMIN-DASHBOARD-DATA-USERS-059: the roles, groups and directory reads carry the readable name the console shows beside the name it writes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole }) => {
      // GIVEN: an accountant in one group
      await startServerWithSchema(namedApp, { adminBootstrap: ADMIN })
      const { user } = await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(user.id, 'accounting-read')
      const joined = await page.request.put(`/api/admin/users/${user.id}/groups`, {
        data: { groups: ['equipe-a'] },
      })
      expect(joined.status()).toBe(200)

      // WHEN: the admin reads the assignable roles
      const rolesRes = await page.request.get('/api/admin/roles')
      expect(rolesRes.status()).toBe(200)
      const { roles } = (await rolesRes.json()) as {
        readonly roles: readonly { readonly name: string; readonly label?: unknown }[]
      }
      const roleLabel = (name: string) => roles.find((row) => row.name === name)?.label

      // THEN: every row carries its name made readable
      expect(roleLabel('accounting-read')).toBe('Accounting read')
      expect(roleLabel('quote-reviewer')).toBe('Quote reviewer')
      expect(roleLabel('admin-viewer')).toBe('Admin (read-only)')
      expect(roleLabel('admin')).toBe('Admin')
      expect(roleLabel('member')).toBe('Member')
      expect(roleLabel('viewer')).toBe('Viewer')

      // WHEN: the admin reads the declared groups
      const { groups } = (await (await page.request.get('/api/admin/groups')).json()) as {
        readonly groups: readonly { readonly name: string; readonly label?: unknown }[]
      }

      // THEN: each group carries its readable name beside its name
      expect(groups.map(({ name, label }) => [name, label])).toEqual([
        ['equipe-a', 'Equipe a'],
        ['finance-team', 'Finance team'],
      ])

      // WHEN: the admin reads the directory
      const { users } = (await (await page.request.get('/api/admin/users')).json()) as {
        readonly users: readonly {
          readonly email: string
          readonly role: string
          readonly roleLabel?: unknown
          readonly groups?: readonly string[]
          readonly groupLabels?: unknown
        }[]
      }
      const accountant = users.find((account) => account.email === ENDUSER.email)

      // THEN: the row keeps the names it is written with, and adds the readable
      // names it is shown with, one per group in the same order
      expect(accountant?.role).toBe('accounting-read')
      expect(accountant?.roleLabel).toBe('Accounting read')
      expect(accountant?.groups).toEqual(['equipe-a'])
      expect(accountant?.groupLabels).toEqual(['Equipe a'])
      expect(users.find((account) => account.email === ADMIN.email)?.roleLabel).toBe('Admin')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-060: each directory row opens its account when pressed and carries ONE actions menu holding the account gestures, and a console viewer’s row carries none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole }) => {
      // GIVEN: an admin and an end user, and an operator on the read-only
      // console tier
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      const operator = { email: 'operator@example.com', password: 'OperatorPass123!' }
      const { user: operatorUser } = await signUp({ ...operator, name: 'Console Operator' })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(operatorUser.id, 'admin-viewer')

      // WHEN: the admin reads the directory
      await page.goto('/_admin/users')
      const row = accountItem(page, ENDUSER.email)
      await expect(row).toBeVisible()

      // THEN: the item carries exactly one menu trigger, and no Open action
      // stands in for the item itself
      await expect(row.locator('[data-row-actions-trigger]')).toHaveCount(1)
      await expect(row.getByRole('link', { name: 'Open', exact: true })).toHaveCount(0)

      // AND: that one menu holds the account gestures, in the order the column
      // declares them — on a colleague's row, the three that cut access too
      expect(await rowActionNames(row)).toEqual([
        'Change role',
        'Change groups',
        'End all sessions',
        'Ban',
        'Delete account',
      ])

      // WHEN: the admin presses the item itself
      await page.keyboard.press('Escape')
      await openAccountItem(page, ENDUSER.email)

      // THEN: the account opens on its own page
      await expect(page).toHaveURL(await accountPageOf(page, ENDUSER.email))

      // WHEN: the console viewer — who may read the directory and may not
      // administer accounts — reads the same item
      await signIn(operator)
      await page.goto('/_admin/users')
      const viewerRow = accountItem(page, ENDUSER.email)
      await expect(viewerRow).toBeVisible()

      // THEN: no menu at all — the gated column adds nothing — and the item
      // still opens the account
      await expect(viewerRow.locator('[data-row-actions-trigger]')).toHaveCount(0)
      await openAccountItem(page, ENDUSER.email)
      await expect(page).toHaveURL(await accountPageOf(page, ENDUSER.email))
    }
  )

  // ==========================================================================
  // DECLARED LABELS
  // A role or a group may declare its own `label`. It wins over the console's words and
  // the readable name, a `$t:` key is read in the operator's language, and the name
  // stays what every write takes.
  test(
    'ADMIN-DASHBOARD-DATA-USERS-061: a label an app declares on a role or a group is what the reads, the directory and the invite dialog show, a $t: label in the operator’s language, while every write still takes the name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole }) => {
      // GIVEN: a joinery declaring labels on a custom role, on the built-in
      // viewer, on one group, and — through a translation key — on another,
      // while one role and one group declare none
      await startServerWithSchema(declaredLabelsApp, { adminBootstrap: ADMIN })
      const { user } = await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(user.id, 'accounting-read')
      const joined = await page.request.put(`/api/admin/users/${user.id}/groups`, {
        data: { groups: ['comptabilite', 'site-crew', 'equipe-a'] },
      })
      expect(joined.status()).toBe(200)

      // WHEN: the admin reads the roles and the groups
      const { roles } = (await (await page.request.get('/api/admin/roles')).json()) as {
        readonly roles: readonly { readonly name: string; readonly label?: unknown }[]
      }
      const roleLabel = (name: string) => roles.find((row) => row.name === name)?.label
      const { groups } = (await (await page.request.get('/api/admin/groups')).json()) as {
        readonly groups: readonly { readonly name: string; readonly label?: unknown }[]
      }

      // THEN: a declared label wins; a built-in without one reads the
      // console's words; any other name reads made readable
      expect(roleLabel('accounting-read')).toBe('Accounting (read only)')
      expect(roleLabel('viewer')).toBe('Read only')
      expect(roleLabel('member')).toBe('Member')
      expect(roleLabel('admin-viewer')).toBe('Admin (read-only)')
      expect(roleLabel('quote-reviewer')).toBe('Quote reviewer')
      expect(groups.map(({ name, label }) => [name, label])).toEqual([
        ['comptabilite', 'Comptabilité'],
        ['equipe-a', 'Equipe a'],
        ['site-crew', 'Site crew'],
      ])

      // AND: the directory row carries the same words, the names unchanged
      const { users } = (await (await page.request.get('/api/admin/users')).json()) as {
        readonly users: readonly {
          readonly email: string
          readonly role: string
          readonly roleLabel?: unknown
          readonly groups?: readonly string[]
          readonly groupLabels?: unknown
        }[]
      }
      const accountant = users.find((account) => account.email === ENDUSER.email)
      expect(accountant?.role).toBe('accounting-read')
      expect(accountant?.roleLabel).toBe('Accounting (read only)')
      expect(accountant?.groupLabels).toEqual(
        (accountant?.groups ?? []).map(
          (name) =>
            ({ comptabilite: 'Comptabilité', 'site-crew': 'Site crew', 'equipe-a': 'Equipe a' })[
              name
            ]
        )
      )

      // AND: the directory shows the declared words, not the identifiers: the
      // role on her item, the groups on her page
      await page.goto('/_admin/users')
      const row = accountItem(page, ENDUSER.email)
      await expect(itemRole(row)).toHaveText('Accounting (read only)')
      await expect(row).not.toContainText('accounting-read')
      await openAccountItem(page, ENDUSER.email)
      await expect(accountFact(page, 'Groups')).toContainText('Comptabilité')
      await expect(accountFact(page, 'Groups')).toContainText('Site crew')
      await expect(accountFact(page, 'Groups')).not.toContainText('comptabilite')

      // AND: the invite dialog offers the declared label, and sends the name
      await page.goto('/_admin/users')
      await page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'Invite' }).click()
      const dialog = page.getByRole('dialog', { name: 'Invite a teammate' })
      const role = dialog.getByLabel('Role')
      await pickOption(role, 'Read only')
      await dialog.getByLabel('Email address').fill('lea.martin@example.com')
      await dialog.getByRole('button', { name: 'Send invitation' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(async () => {
        const { items } = (await (await page.request.get('/api/admin/invitations')).json()) as {
          readonly items: readonly { readonly email: string; readonly role: string }[]
        }
        expect(items.find((item) => item.email === 'lea.martin@example.com')?.role).toBe('viewer')
      }).toPass({ timeout: 10_000 })

      // WHEN: the admin saves French on her profile and reads the groups again
      const french = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(french.status()).toBe(200)
      const { groups: groupsFr } = (await (await page.request.get('/api/admin/groups')).json()) as {
        readonly groups: readonly { readonly name: string; readonly label?: unknown }[]
      }

      // THEN: the `$t:` label reads in her language; a plain label is unchanged
      expect(groupsFr.find((group) => group.name === 'site-crew')?.label).toBe('Équipe chantier')
      expect(groupsFr.find((group) => group.name === 'comptabilite')?.label).toBe('Comptabilité')
    }
  )

  // The pending invitations list and the account page's assignable roles read
  // the same words as the directory.
  test(
    'ADMIN-DASHBOARD-DATA-USERS-062: the invitations read carries the role label, and the pending invitations list shows it rather than the role name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the joinery whose built-in viewer is labelled
      // "Read only" and whose accountants are "Accounting (read only)"
      await startServerWithSchema(declaredLabelsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (const [email, name, role] of [
        ['lea.martin@example.com', 'Léa Martin', 'viewer'],
        ['hugo.renard@example.com', 'Hugo Renard', 'accounting-read'],
        ['ines.moreau@example.com', 'Inès Moreau', 'quote-reviewer'],
      ] as const) {
        const sent = await page.request.post('/api/auth/admin/invite-user', {
          data: { email, name, role },
        })
        expect(sent.status(), `${email} invited`).toBe(200)
      }

      // WHEN: the admin reads the pending invitations
      const { items } = (await (await page.request.get('/api/admin/invitations')).json()) as {
        readonly items: readonly {
          readonly email: string
          readonly role: string
          readonly roleLabel?: unknown
        }[]
      }
      const row = (email: string) => items.find((item) => item.email === email)

      // THEN: each carries the words the console shows beside the role it holds
      expect(row('lea.martin@example.com')).toMatchObject({
        role: 'viewer',
        roleLabel: 'Read only',
      })
      expect(row('hugo.renard@example.com')).toMatchObject({
        role: 'accounting-read',
        roleLabel: 'Accounting (read only)',
      })
      expect(row('ines.moreau@example.com')).toMatchObject({
        role: 'quote-reviewer',
        roleLabel: 'Quote reviewer',
      })

      // WHEN: the admin opens the Invitations half of the Users page
      await page.goto('/_admin/users?tab=invitations')
      const pending = page.getByRole('table', { name: 'Pending invitations' })
      await expect(pending).toBeVisible()

      // THEN: each row's role reads its label, never the identifier
      const invitee = pending.getByRole('row', { name: /hugo\.renard@example\.com/ })
      await expect(invitee).toContainText('Accounting (read only)')
      await expect(invitee).not.toContainText('accounting-read')
      await expect(pending.getByRole('row', { name: /lea\.martin@example\.com/ })).toContainText(
        'Read only'
      )
    }
  )

  // `-073`: an account nobody has claimed is not active — its person cannot sign in yet
  // — so Users must not print the word. The status is read on the person's page, as the
  // ban is, which draws it at any width.
  test(
    'ADMIN-DASHBOARD-DATA-USERS-073: an account nobody has claimed yet reads Not yet claimed on Users and unclaimed in the directory read, while an account someone signs in with reads Active',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: Marc Dubois, seeded unclaimed, and an end user who signed up
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await executeQuery(SEED_UNCLAIMED)

      // WHEN: the admin opens Users
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THEN: Marc reads Not yet claimed, the end user Active
      await expectUnclaimedStatus(page)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one workflow over every criterion above: the
  // named app serves the readable names and the menu; a reboot onto the
  // declared-labels app serves the declared labels.
  test(
    'ADMIN-DASHBOARD-DATA-USERS-REGRESSION-11: an admin reads roles and groups by their labels in the reads, the directory and the invite dialog, and each row carries one menu',
    { tag: '@regression' },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole, executeQuery }) => {
      // GIVEN: an accountant in both groups, a console viewer, and the admin
      await startServerWithSchema(namedApp, { adminBootstrap: ADMIN })
      const { user } = await signUp(ENDUSER)
      const operator = { email: 'operator@example.com', password: 'OperatorPass123!' }
      const { user: operatorUser } = await signUp({ ...operator, name: 'Console Operator' })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(user.id, 'accounting-read')
      await adminSetRole(operatorUser.id, 'admin-viewer')
      await page.request.put(`/api/admin/users/${user.id}/groups`, {
        data: { groups: ['finance-team', 'equipe-a'] },
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-059: the roles, groups and directory reads carry the readable name beside the name', async () => {
        const { roles } = (await (await page.request.get('/api/admin/roles')).json()) as {
          readonly roles: readonly { readonly name: string; readonly label?: unknown }[]
        }
        expect(roles.find((row) => row.name === 'accounting-read')?.label).toBe('Accounting read')
        expect(roles.find((row) => row.name === 'admin-viewer')?.label).toBe('Admin (read-only)')
        const { groups } = (await (await page.request.get('/api/admin/groups')).json()) as {
          readonly groups: readonly { readonly name: string; readonly label?: unknown }[]
        }
        expect(groups.map(({ name, label }) => [name, label])).toEqual([
          ['equipe-a', 'Equipe a'],
          ['finance-team', 'Finance team'],
        ])
        const { users } = (await (await page.request.get('/api/admin/users')).json()) as {
          readonly users: readonly {
            readonly email: string
            readonly role: string
            readonly roleLabel?: unknown
            readonly groupLabels?: unknown
          }[]
        }
        const accountant = users.find((account) => account.email === ENDUSER.email)
        expect(accountant?.role).toBe('accounting-read')
        expect(accountant?.roleLabel).toBe('Accounting read')
        expect(accountant?.groupLabels).toEqual(['Equipe a', 'Finance team'])
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-058: the directory shows the role and the groups by their readable names, never their identifiers', async () => {
        await page.goto('/_admin/users')
        const row = accountItem(page, ENDUSER.email)
        await expect(itemRole(row)).toHaveText('Accounting read')
        for (const identifier of ['accounting-read', 'finance-team', 'equipe-a']) {
          await expect(row).not.toContainText(identifier)
        }
        await expect(itemRole(accountItem(page, ADMIN.email))).toHaveText('Admin')
        await openAccountItem(page, ENDUSER.email)
        await expect(accountFact(page, 'Groups')).toContainText(/Equipe a[\s\S]*Finance team/)
        await expect(accountFact(page, 'Groups')).not.toContainText('finance-team')
        await page.goto('/_admin/users')
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-057: the invite dialog offers each role by its readable name and sends the role name', async () => {
        await page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'Invite' }).click()
        const dialog = page.getByRole('dialog', { name: 'Invite a teammate' })
        const role = dialog.getByLabel('Role')
        const offered = await openOptions(role)
        expect(offered.find((option) => option.value === 'admin-viewer')?.text).toBe(
          'Admin (read-only)'
        )
        expect(offered.find((option) => option.value === 'quote-reviewer')?.text).toBe(
          'Quote reviewer'
        )
        await takeOption(page, 'Accounting read')
        await dialog.getByLabel('Email address').fill('camille.durand@example.com')
        await dialog.getByRole('button', { name: 'Send invitation' }).click()
        await expect(dialog).toHaveCount(0)
        await expect(async () => {
          const { items } = (await (await page.request.get('/api/admin/invitations')).json()) as {
            readonly items: readonly { readonly email: string; readonly role: string }[]
          }
          expect(items.find((item) => item.email === 'camille.durand@example.com')?.role).toBe(
            'accounting-read'
          )
        }).toPass({ timeout: 10_000 })
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-060: each item carries one menu of account gestures, and the item opens the account', async () => {
        await page.goto('/_admin/users')
        const row = accountItem(page, ENDUSER.email)
        await expect(row.locator('[data-row-actions-trigger]')).toHaveCount(1)
        expect(await rowActionNames(row)).toEqual([
          'Change role',
          'Change groups',
          'End all sessions',
          'Ban',
          'Delete account',
        ])
        await page.keyboard.press('Escape')
        await openAccountItem(page, ENDUSER.email)
        await expect(page).toHaveURL(await accountPageOf(page, ENDUSER.email))
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-060: a console viewer’s item carries no menu and still opens the account', async () => {
        await signIn(operator)
        await page.goto('/_admin/users')
        const viewerRow = accountItem(page, ENDUSER.email)
        await expect(viewerRow.locator('[data-row-actions-trigger]')).toHaveCount(0)
        await openAccountItem(page, ENDUSER.email)
        await expect(page).toHaveURL(await accountPageOf(page, ENDUSER.email))
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-061: a declared label wins in the reads, the directory and the invite dialog, a $t: label reads in the operator’s language, and writes take the name', async () => {
        await startServerWithSchema(declaredLabelsApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        const { user: accountant } = await signUp(ENDUSER)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(accountant.id, 'accounting-read')
        const joined = await page.request.put(`/api/admin/users/${accountant.id}/groups`, {
          data: { groups: ['comptabilite', 'site-crew', 'equipe-a'] },
        })
        expect(joined.status()).toBe(200)

        const { roles } = (await (await page.request.get('/api/admin/roles')).json()) as {
          readonly roles: readonly { readonly name: string; readonly label?: unknown }[]
        }
        const roleLabel = (name: string) => roles.find((row) => row.name === name)?.label
        expect(roleLabel('accounting-read')).toBe('Accounting (read only)')
        expect(roleLabel('viewer')).toBe('Read only')
        expect(roleLabel('member')).toBe('Member')
        expect(roleLabel('quote-reviewer')).toBe('Quote reviewer')
        const { groups } = (await (await page.request.get('/api/admin/groups')).json()) as {
          readonly groups: readonly { readonly name: string; readonly label?: unknown }[]
        }
        expect(groups.map(({ name, label }) => [name, label])).toEqual([
          ['comptabilite', 'Comptabilité'],
          ['equipe-a', 'Equipe a'],
          ['site-crew', 'Site crew'],
        ])

        await page.goto('/_admin/users')
        await expect(itemRole(accountItem(page, ENDUSER.email))).toHaveText(
          'Accounting (read only)'
        )
        await openAccountItem(page, ENDUSER.email)
        await expect(accountFact(page, 'Groups')).toContainText('Comptabilité')
        await expect(accountFact(page, 'Groups')).toContainText('Site crew')

        await page.goto('/_admin/users')
        await page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'Invite' }).click()
        const dialog = page.getByRole('dialog', { name: 'Invite a teammate' })
        await pickOption(dialog.getByLabel('Role'), 'Read only')
        await dialog.getByLabel('Email address').fill('lea.martin@example.com')
        await dialog.getByRole('button', { name: 'Send invitation' }).click()
        await expect(dialog).toHaveCount(0)
        await expect(async () => {
          const { items } = (await (await page.request.get('/api/admin/invitations')).json()) as {
            readonly items: readonly { readonly email: string; readonly role: string }[]
          }
          expect(items.find((item) => item.email === 'lea.martin@example.com')?.role).toBe('viewer')
        }).toPass({ timeout: 10_000 })

        const french = await page.request.post('/api/auth/update-user', {
          data: { language: 'fr-FR' },
        })
        expect(french.status()).toBe(200)
        const { groups: groupsFr } = (await (
          await page.request.get('/api/admin/groups')
        ).json()) as {
          readonly groups: readonly { readonly name: string; readonly label?: unknown }[]
        }
        expect(groupsFr.find((group) => group.name === 'site-crew')?.label).toBe('Équipe chantier')
        expect(groupsFr.find((group) => group.name === 'comptabilite')?.label).toBe('Comptabilité')
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-062: the invitations read carries the role label, and the pending invitations list shows it', async () => {
        const english = await page.request.post('/api/auth/update-user', {
          data: { language: 'en-US' },
        })
        expect(english.status()).toBe(200)
        for (const [email, name, role] of [
          ['hugo.renard@example.com', 'Hugo Renard', 'accounting-read'],
          ['ines.moreau@example.com', 'Inès Moreau', 'quote-reviewer'],
        ] as const) {
          const sent = await page.request.post('/api/auth/admin/invite-user', {
            data: { email, name, role },
          })
          expect(sent.status(), `${email} invited`).toBe(200)
        }
        const { items } = (await (await page.request.get('/api/admin/invitations')).json()) as {
          readonly items: readonly {
            readonly email: string
            readonly role: string
            readonly roleLabel?: unknown
          }[]
        }
        const invited = (email: string) => items.find((item) => item.email === email)
        expect(invited('lea.martin@example.com')).toMatchObject({
          role: 'viewer',
          roleLabel: 'Read only',
        })
        expect(invited('hugo.renard@example.com')).toMatchObject({
          role: 'accounting-read',
          roleLabel: 'Accounting (read only)',
        })
        expect(invited('ines.moreau@example.com')).toMatchObject({
          role: 'quote-reviewer',
          roleLabel: 'Quote reviewer',
        })

        await page.goto('/_admin/users?tab=invitations')
        const pending = page.getByRole('table', { name: 'Pending invitations' })
        await expect(pending).toBeVisible()
        const invitee = pending.getByRole('row', { name: /hugo\.renard@example\.com/ })
        await expect(invitee).toContainText('Accounting (read only)')
        await expect(invitee).not.toContainText('accounting-read')
        await expect(pending.getByRole('row', { name: /lea\.martin@example\.com/ })).toContainText(
          'Read only'
        )
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-073: an account nobody has claimed yet reads Not yet claimed, a signed-up one Active', async () => {
        await startServerWithSchema(usersApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await signUp(ENDUSER)
        await executeQuery(SEED_UNCLAIMED)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await expectUnclaimedStatus(page)
      })
    }
  )
})
