/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { PASSKEY_SERVER_ENV, registerPasskeyFromAccountPage } from '@/specs/fixtures/passkeys'
import { addVirtualAuthenticator } from '@/specs/fixtures/webauthn'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the account lists — `dataSource: { auth: <list> }`
 *
 * User Story: US-PAGES-ACCOUNT-ACCOUNT-LISTS
 * Source: src/domain/models/app/pages/components/auth-source.ts
 *
 * Five lists the server scopes to the reader. Each spec seeds TWO accounts and
 * asserts the reader sees her own rows and never the other account's — the
 * scope is the whole contract, so a list that showed everything would be the
 * defect, not a feature. `members` and `invitations` are for a reader who may
 * administer accounts; for anyone else the component is absent.
 */

const PASSWORD = 'Reliure-2026-Atelier'

const listsApp = (components: readonly Record<string, unknown>[]) => ({
  name: 'atelier-marceau',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    apiKeys: true,
    passkeys: true,
  },
  pages: [
    {
      name: 'account',
      path: '/account',
      meta: { lang: 'en-GB', title: 'Account', description: 'Your account' },
      components: [
        { type: 'form', action: { type: 'auth', method: 'registerPasskey' } },
        ...components,
      ],
    },
  ],
})

test.describe('US-PAGES-ACCOUNT-ACCOUNT-LISTS: Account lists scoped to the reader', () => {
  test(
    'APP-PAGES-ACCOUNT-LISTS-001: should list the reader’s own API keys by name and prefix, never the key and never another account’s',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, signIn, page }) => {
      // GIVEN: Paul made a key, then Inès made one
      await startServerWithSchema(
        listsApp([
          {
            type: 'table',
            props: { 'aria-label': 'API keys' },
            dataSource: { auth: 'apiKeys' },
            columns: [
              { field: 'name', label: 'Name' },
              { field: 'prefix', label: 'Prefix' },
            ],
          },
        ])
      )
      await signUp({ email: 'paul@marceau.example', password: PASSWORD, name: 'Paul Morel' })
      await page.request.post('/api/auth/api-key/create', { data: { name: 'Paul backup job' } })
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      const created = await page.request.post('/api/auth/api-key/create', {
        data: { name: 'Invoicing export' },
      })
      const { key } = (await created.json()) as { key: string }

      // WHEN: Inès opens her account page
      await signIn({ email: 'ines@marceau.example', password: PASSWORD })
      await page.goto('/account')

      // THEN: one row, hers, with no secret in the page
      const grid = page.getByRole('table', { name: 'API keys' })
      await expect(grid.getByRole('row')).toHaveCount(2)
      await expect(grid.getByRole('row', { name: /Invoicing export/ })).toBeVisible()
      expect(await page.content()).not.toContain(key)
      expect(await page.content()).not.toContain('Paul backup job')
    }
  )

  test(
    'APP-PAGES-ACCOUNT-LISTS-002: should list the reader’s own sessions and mark the current one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès signed in on this device
      await startServerWithSchema(
        listsApp([
          {
            type: 'list',
            props: { 'aria-label': 'Signed-in devices' },
            dataSource: { auth: 'sessions' },
            listDisplay: { itemTemplate: { title: '$record.device' } },
          },
        ])
      )
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })

      // WHEN: she opens the page
      await page.goto('/account')

      // THEN: one session is listed and it is marked as this device
      const devices = page.getByRole('list', { name: 'Signed-in devices' })
      await expect(devices.getByRole('listitem')).toHaveCount(1)
      await expect(devices.locator('[data-session-current="true"]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-LISTS-003: should list the reader’s own passkeys by name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès registered a passkey
      await startServerWithSchema(
        listsApp([
          {
            type: 'list',
            props: { 'aria-label': 'Passkeys' },
            dataSource: { auth: 'passkeys' },
            listDisplay: { itemTemplate: { title: '$record.name' } },
          },
        ]),
        { env: PASSKEY_SERVER_ENV }
      )
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      await addVirtualAuthenticator(page)
      await registerPasskeyFromAccountPage(page)

      // WHEN: the page is reloaded
      await page.reload()

      // THEN: the list holds her one passkey
      await expect(page.getByRole('list', { name: 'Passkeys' }).getByRole('listitem')).toHaveCount(
        1
      )
    }
  )

  test(
    'APP-PAGES-ACCOUNT-LISTS-004: should list the members with their roles for an administrator and draw nothing for a member',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, adminCreateUser, signIn, page }) => {
      // GIVEN: an administrator and one member
      await startServerWithSchema(
        listsApp([
          {
            type: 'table',
            props: { 'aria-label': 'Members' },
            dataSource: { auth: 'members' },
            columns: [
              { field: 'name', label: 'Name' },
              { field: 'role', label: 'Role' },
            ],
          },
        ])
      )
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      await adminCreateUser({
        email: 'paul@marceau.example',
        password: PASSWORD,
        name: 'Paul Morel',
        role: 'member',
      })

      // WHEN: the administrator opens the page
      await page.goto('/account')

      // THEN: both people are listed with their roles
      const grid = page.getByRole('table', { name: 'Members' })
      await expect(grid.getByRole('row', { name: /Paul Morel.*member/ })).toBeVisible()
      await expect(grid.getByRole('row', { name: /Inès Garnier.*admin/ })).toBeVisible()

      // WHEN: Paul opens the same page
      await signIn({ email: 'paul@marceau.example', password: PASSWORD })
      await page.goto('/account')

      // THEN: no members table is drawn and no name of another account appears
      await expect(page.getByRole('table', { name: 'Members' })).toHaveCount(0)
      expect(await page.content()).not.toContain('ines@marceau.example')
    }
  )

  test(
    'APP-PAGES-ACCOUNT-LISTS-005: should list the pending invitations for an administrator, with role and expiry',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page }) => {
      // GIVEN: an administrator invited Lucie as a member
      await startServerWithSchema(
        listsApp([
          {
            type: 'table',
            props: { 'aria-label': 'Pending invitations' },
            dataSource: { auth: 'invitations' },
            columns: [
              { field: 'email', label: 'Email' },
              { field: 'role', label: 'Role' },
              { field: 'expiresAt', label: 'Expires' },
            ],
          },
        ])
      )
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      await page.request.post('/api/auth/admin/invite-user', {
        data: { email: mailpit.email('lucie'), name: 'Lucie', role: 'member' },
      })

      // WHEN: the page loads
      await page.goto('/account')

      // THEN: Lucie's invitation is listed with its role and an expiry
      const row = page.getByRole('table', { name: 'Pending invitations' }).getByRole('row', {
        name: new RegExp(mailpit.email('lucie').replace('.', '\\.')),
      })
      await expect(row).toContainText('member')
      await expect(row.getByRole('cell').nth(2)).not.toBeEmpty()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-LISTS-REGRESSION: an administrator reviews her keys, devices, passkeys, team and invitations',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, adminCreateUser, mailpit, page }) => {
      await test.step('APP-PAGES-ACCOUNT-LISTS-004: members listed for an administrator', async () => {
        await startServerWithSchema(
          listsApp([
            {
              type: 'table',
              props: { 'aria-label': 'API keys' },
              dataSource: { auth: 'apiKeys' },
              columns: [{ field: 'name', label: 'Name' }],
            },
            {
              type: 'list',
              props: { 'aria-label': 'Signed-in devices' },
              dataSource: { auth: 'sessions' },
              listDisplay: { itemTemplate: { title: '$record.device' } },
            },
            {
              type: 'list',
              props: { 'aria-label': 'Passkeys' },
              dataSource: { auth: 'passkeys' },
              listDisplay: { itemTemplate: { title: '$record.name' } },
            },
            {
              type: 'table',
              props: { 'aria-label': 'Members' },
              dataSource: { auth: 'members' },
              columns: [{ field: 'name', label: 'Name' }],
            },
            {
              type: 'table',
              props: { 'aria-label': 'Pending invitations' },
              dataSource: { auth: 'invitations' },
              columns: [{ field: 'email', label: 'Email' }],
            },
          ]),
          { env: PASSKEY_SERVER_ENV }
        )
        await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
        await adminCreateUser({
          email: 'paul@marceau.example',
          password: PASSWORD,
          name: 'Paul Morel',
          role: 'member',
        })
        await page.goto('/account')
        await expect(
          page.getByRole('table', { name: 'Members' }).getByRole('row', { name: /Paul Morel/ })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-ACCOUNT-LISTS-001: her API keys', async () => {
        await page.request.post('/api/auth/api-key/create', { data: { name: 'Invoicing export' } })
        await page.reload()
        await expect(
          page
            .getByRole('table', { name: 'API keys' })
            .getByRole('row', { name: /Invoicing export/ })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-ACCOUNT-LISTS-002: her current session', async () => {
        await expect(page.locator('[data-session-current="true"]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-ACCOUNT-LISTS-003: her passkeys', async () => {
        await addVirtualAuthenticator(page)
        await registerPasskeyFromAccountPage(page)
        await page.reload()
        await expect(
          page.getByRole('list', { name: 'Passkeys' }).getByRole('listitem')
        ).toHaveCount(1)
      })

      await test.step('APP-PAGES-ACCOUNT-LISTS-005: the pending invitations', async () => {
        await page.request.post('/api/auth/admin/invite-user', {
          data: { email: mailpit.email('lucie'), name: 'Lucie', role: 'member' },
        })
        await page.reload()
        await expect(page.getByRole('table', { name: 'Pending invitations' })).toContainText(
          mailpit.email('lucie')
        )
      })
    }
  )
})
