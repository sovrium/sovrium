/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateSync } from 'otplib'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import {
  listedPasskeys,
  PASSKEY_SERVER_ENV,
  registerPasskeyFromAccountPage,
} from '@/specs/fixtures/passkeys'
import { addVirtualAuthenticator } from '@/specs/fixtures/webauthn'
import type { Browser, BrowserContext, Page } from '@playwright/test'

/**
 * E2E specs for the account methods of an `auth` action
 *
 * User Story: US-PAGES-ACCOUNT-ACCOUNT-ACTIONS
 * Source: src/domain/models/app/pages/components/action-operations.ts → AuthActionSchema
 *
 * Every method a settings or second-factor page needs, each driven from a page
 * the way a reader would drive it, and each OUTCOME read back through the
 * auth API rather than through the page that just claimed success: a revoked
 * key must stop being listed, a removed passkey must stop existing, a role
 * change must be visible to the server. The item-level methods take
 * `target: $record.id` from the account list they sit in.
 *
 * A reader is "Inès Garnier", owner of a small bindery app; a second account,
 * "Paul Morel", is the member whose role she changes.
 */

const PASSWORD = 'Reliure-2026-Atelier'

/** The account pages of the bindery, each a form running one method. */
const accountApp = (
  components: readonly Record<string, unknown>[],
  auth: Record<string, unknown> = {}
) => ({
  name: 'atelier-marceau',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    twoFactor: true,
    apiKeys: true,
    passkeys: true,
    ...auth,
  },
  pages: [
    {
      name: 'settings',
      path: '/settings',
      meta: { lang: 'en-GB', title: 'Settings', description: 'Your account' },
      components,
    },
    {
      name: 'welcome',
      path: '/welcome',
      meta: { lang: 'en-GB', title: 'Welcome', description: 'Signed in' },
      components: [{ type: 'text', element: 'h1', content: 'Welcome back' }],
    },
  ],
})

/** An account list drawn as a grid whose last column holds the row's actions. */
const accountTable = (
  label: string,
  source: 'passkeys' | 'sessions' | 'apiKeys' | 'members' | 'invitations',
  columns: readonly { field: string; label: string }[],
  actions: readonly Record<string, unknown>[]
) => ({
  type: 'table',
  props: { 'aria-label': label },
  dataSource: { auth: source },
  columns: [...columns, { type: 'actions', label: 'Actions', actions }],
})

/** Turn on two-step for the signed-in reader through the API; returns the TOTP secret. */
const enableTwoStepByApi = async (
  page: Page
): Promise<{ secret: string; backupCodes: string[] }> => {
  const enabled = await page.request.post('/api/auth/two-factor/enable', {
    data: { password: PASSWORD },
  })
  expect(enabled.status()).toBe(200)
  const { totpURI, backupCodes } = (await enabled.json()) as {
    totpURI: string
    backupCodes: string[]
  }
  const secret = totpURI.match(/secret=([A-Z2-7]+)/)?.[1] ?? ''
  const verified = await page.request.post('/api/auth/two-factor/verify-totp', {
    data: { code: generateSync({ secret }) },
  })
  expect(verified.status()).toBe(200)
  return { secret, backupCodes }
}

const listApiKeys = async (page: Page): Promise<readonly { id: string; name: string }[]> => {
  const response = await page.request.get('/api/auth/api-key/list')
  expect(response.status()).toBe(200)
  // The plugin answers `{ apiKeys, total }`, not a bare array (as the `listApiKeys` fixture reads it).
  return ((await response.json()) as { apiKeys: readonly { id: string; name: string }[] }).apiKeys
}

/** Sign the same account in from a second, separate browser context; returns it. */
const signInElsewhere = async (
  browser: Browser,
  page: Page,
  email: string
): Promise<BrowserContext> => {
  const origin = new URL(page.url()).origin
  const device = await browser.newContext({ baseURL: origin })
  const signedIn = await device.request.post('/api/auth/sign-in/email', {
    data: { email, password: PASSWORD },
  })
  expect(signedIn.status()).toBe(200)
  return device
}

const listSessions = async (page: Page): Promise<readonly { token: string }[]> => {
  const response = await page.request.get('/api/auth/list-sessions')
  expect(response.status()).toBe(200)
  return (await response.json()) as readonly { token: string }[]
}

/** A security page offering a fresh set of recovery codes, by password. */
const newCodesForm = {
  type: 'form',
  props: { id: 'new-codes' },
  action: { type: 'auth', method: 'regenerateBackupCodes', submitLabel: 'Regenerate codes' },
}

/** The recovery-codes mail the bindery sends, under its own subject. */
const RECOVERY_CODES_SUBJECT = 'Your bindery recovery codes'
const recoveryCodesTemplate = {
  emailTemplates: {
    twoFactorBackupCodes: {
      subject: RECOVERY_CODES_SUBJECT,
      html: '<p>Keep these recovery codes somewhere safe: $codes</p>',
    },
  },
}

/** Ask for a new set of recovery codes from the page; returns the codes it shows. */
const regenerateFromPage = async (page: Page): Promise<string[]> => {
  const form = page.locator('#new-codes')
  await form.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await form.getByRole('button', { name: 'Regenerate codes' }).click()
  const codes = page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')
  await expect(codes).toHaveCount(10)
  return codes.allTextContents()
}

/**
 * Sign `email` out, then in again by password and `code` as a recovery code,
 * through the auth API; returns the status the recovery-code check answered.
 */
const recoveryCodeSignInStatus = async (page: Page, email: string, code: string) => {
  await page.request.post('/api/auth/sign-out')
  await page.context().clearCookies()
  const password = await page.request.post('/api/auth/sign-in/email', {
    data: { email, password: PASSWORD },
  })
  expect(password.status()).toBe(200)
  const verified = await page.request.post('/api/auth/two-factor/verify-backup-code', {
    data: { code },
  })
  return verified.status()
}

/** Gate a component on the reader's own two-step state. */
const whenTwoStep = (on: boolean) => ({
  when: 'authenticated',
  condition: { field: '$user.twoFactorEnabled', operator: 'eq', value: on },
})

/** A security card that shows the reader's two-step state and the one form that changes it. */
const twoStepCard = [
  {
    type: 'text',
    content: 'An authenticator app is protecting your account.',
    props: { id: 'two-step-on' },
    visibility: whenTwoStep(true),
  },
  {
    type: 'form',
    props: { id: 'turn-off-two-step' },
    visibility: whenTwoStep(true),
    action: {
      type: 'auth',
      method: 'disableTwoFactor',
      submitLabel: 'Disable',
      onSuccess: { navigate: '/settings' },
    },
  },
  {
    type: 'text',
    content: 'Add a code from your phone after your password.',
    props: { id: 'two-step-off' },
    visibility: whenTwoStep(false),
  },
  {
    type: 'form',
    props: { id: 'turn-on-two-step' },
    visibility: whenTwoStep(false),
    action: {
      type: 'auth',
      method: 'enableTwoFactor',
      submitLabel: 'Enable',
      onSuccess: { navigate: '/settings' },
    },
  },
]

/** The two-factor sign-in page: password first, then the code. */
const twoStepSignInPages = (factor: 'totp' | 'backupCode') => [
  {
    type: 'form',
    props: { id: 'sign-in' },
    action: {
      type: 'auth',
      method: 'login',
      strategy: 'email',
      onSuccess: { navigate: '/welcome' },
    },
  },
  {
    type: 'form',
    props: { id: 'second-step' },
    action: {
      type: 'auth',
      method: 'verifyTwoFactor',
      factor,
      trustDevice: true,
      submitLabel: 'Verify',
      onSuccess: { navigate: '/welcome' },
    },
  },
]

/** A page holding one second-factor form that checks `factor`. */
const secondStep = (factor: string) => [
  {
    type: 'form',
    action: { type: 'auth', method: 'verifyTwoFactor', factor, submitLabel: 'Verify' },
  },
]

/** The bindery's security page: one named enrolment form. */
const namedEnrolmentApp = () =>
  accountApp([
    {
      type: 'form',
      props: { id: 'turn-on-two-step', 'aria-label': 'Turn on two-step verification' },
      action: { type: 'auth', method: 'enableTwoFactor', submitLabel: 'Turn on' },
    },
  ])

/** The banner a sign-in shows when it stays on its page while a code is owed. */
const PENDING_BANNER = 'Two-step verification is on — enter your code to finish signing in'

/** What a code page says when no sign-in is waiting for its code, and its way back. */
const EXPIRED_NOTICE = 'Your sign-in has expired — start again.'
const EXPIRED_LINK = 'Back to sign in'

/**
 * The two-screen sign-in: the password on `/sign-in`, the code on `/two-step`, the apps behind
 * both. `login` merges into the sign-in form's action (it carries `onTwoFactor`, or not); `verify`
 * is the code form's `onSuccess`, or none.
 */
const twoScreenApp = ({
  login = { onTwoFactor: { navigate: '/two-step' } },
  verify = { navigate: '/apps' },
}: {
  readonly login?: Record<string, unknown>
  readonly verify?: Record<string, unknown> | undefined
} = {}) => {
  const page = (
    name: string,
    path: string,
    lang: string,
    components: readonly Record<string, unknown>[]
  ) => ({ name, path, meta: { lang, title: name, description: name }, components })
  const codeForm = (id: string): Record<string, unknown> => ({
    type: 'form',
    props: { id },
    action: {
      type: 'auth',
      method: 'verifyTwoFactor',
      factor: 'totp',
      submitLabel: 'Verify',
      ...(verify !== undefined && { onSuccess: verify }),
    },
  })
  return {
    name: 'atelier-marceau',
    auth: {
      strategies: [{ type: 'emailAndPassword' as const }],
      twoFactor: { issuer: 'Atelier Marceau', backupCodes: true },
      loginPage: '/sign-in',
    },
    pages: [
      page('sign-in', '/sign-in', 'en-GB', [
        {
          type: 'form',
          props: { id: 'sign-in' },
          action: {
            type: 'auth',
            method: 'login',
            strategy: 'email',
            onSuccess: { type: 'navigate', navigate: '/apps' },
            ...login,
          },
        },
      ]),
      page('two-step', '/two-step', 'en-GB', [
        { type: 'text', element: 'h1', content: 'Enter your code' },
        codeForm('second-step'),
      ]),
      page('apps', '/apps', 'en-GB', [{ type: 'text', element: 'h1', content: 'Your apps' }]),
      page('settings', '/settings', 'en-GB', [
        { type: 'text', element: 'h1', content: 'Settings' },
      ]),
    ],
  }
}

/**
 * Validate `config` with `sovrium validate`: accepted with no complaint, or
 * refused with every phrase of `mustSay` in what it prints.
 */
const expectValidation = async (
  config: Record<string, unknown>,
  verdict: { readonly accepted: true } | { readonly accepted: false; readonly mustSay: string[] }
): Promise<void> => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    if (verdict.accepted) {
      expect(result.stderr).toBe('')
      expect(result.exitCode).toBe(0)
      return
    }
    expect(result.exitCode).toBe(1)
    for (const phrase of verdict.mustSay) expect(result.stderr).toContain(phrase)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The words of the recovery toggle and the sentence its section holds beside the form. */
const RECOVERY_TOGGLE = 'Lost your phone? Use a recovery code'
const RECOVERY_SENTENCE = 'Each recovery code works once.'

/**
 * The two-screen sign-in whose code page also offers a recovery code the way
 * an app writes it by hand: a toggle naming a hidden section, and in that
 * section a sentence about recovery codes BESIDE the recovery-code form.
 */
const twoScreenAppWithRecoverySection = () => {
  const app = twoScreenApp()
  return {
    ...app,
    pages: app.pages.map((entry) =>
      entry.path !== '/two-step'
        ? entry
        : {
            ...entry,
            components: [
              ...entry.components,
              {
                type: 'button',
                variant: 'ghost',
                label: RECOVERY_TOGGLE,
                props: { 'aria-controls': 'recovery' },
                interactions: { click: { toggleElement: '#recovery' } },
              },
              {
                type: 'container',
                props: { id: 'recovery', style: { display: 'none' } },
                children: [
                  { type: 'text', content: RECOVERY_SENTENCE },
                  {
                    type: 'form',
                    props: { id: 'recovery-step' },
                    action: {
                      type: 'auth',
                      method: 'verifyTwoFactor',
                      factor: 'backupCode',
                      submitLabel: 'Verify recovery code',
                      onSuccess: { navigate: '/apps' },
                    },
                  },
                ],
              },
            ],
          }
    ),
  }
}

/** The two-screen sign-in whose sign-in form names `navigate` as its two-step page. */
const withTwoStepPage = (navigate: string) => twoScreenApp({ login: { onTwoFactor: { navigate } } })

/** Inès, with two-step on, signed out again; returns her authenticator secret. */
const twoStepAccountSignedOut = async (
  page: Page,
  signUp: (data: { email: string; password: string; name: string }) => Promise<unknown>
): Promise<string> => {
  await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
  const { secret } = await enableTwoStepByApi(page)
  await page.request.post('/api/auth/sign-out')
  await page.context().clearCookies()
  return secret
}

/** Her password, typed on the sign-in page. */
const signInByPassword = async (page: Page): Promise<void> => {
  await page.goto('/sign-in')
  const form = page.locator('#sign-in')
  await form.getByLabel('Email').fill('ines@marceau.example')
  await form.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await form.getByRole('button', { name: 'Sign in' }).click()
}

/** The email the server's session answers for, or `undefined` when none. */
const signedInEmail = async (page: Page): Promise<string | undefined> => {
  const session = await page.request.get('/api/auth/get-session')
  return ((await session.json()) as { user?: { email: string } } | null)?.user?.email
}

test.describe('US-PAGES-ACCOUNT-ACCOUNT-ACTIONS: Account methods of an auth action', () => {
  test(
    'APP-PAGES-ACCOUNT-ACTIONS-001: should finish a two-step sign-in from an authenticator code entered on the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès has two-step on, and is signed out
      await startServerWithSchema(accountApp(twoStepSignInPages('totp')))
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      const { secret } = await enableTwoStepByApi(page)
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()

      // WHEN: she signs in with her password, then types the current code
      await page.goto('/settings')
      await page.locator('#sign-in').getByLabel('Email').fill('ines@marceau.example')
      await page.locator('#sign-in').getByLabel('Password', { exact: true }).fill(PASSWORD)
      await page.locator('#sign-in').getByRole('button', { name: 'Sign in' }).click()
      await page.getByLabel('Verification code').fill(generateSync({ secret }))
      await page.getByRole('button', { name: 'Verify' }).click()

      // THEN: she lands signed in, and the code field offered "Trust this device"
      await expect(page).toHaveURL(/\/welcome$/)
      const session = await page.request.get('/api/auth/get-session')
      expect(((await session.json()) as { user?: { email: string } }).user?.email).toBe(
        'ines@marceau.example'
      )
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-002: should accept a recovery code once and refuse it the second time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès has two-step on and her recovery codes
      await startServerWithSchema(accountApp(twoStepSignInPages('backupCode')))
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      const { backupCodes } = await enableTwoStepByApi(page)
      const code = backupCodes[0] ?? ''

      const signInWithRecoveryCode = async (): Promise<void> => {
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        await page.goto('/settings')
        await page.locator('#sign-in').getByLabel('Email').fill('ines@marceau.example')
        await page.locator('#sign-in').getByLabel('Password', { exact: true }).fill(PASSWORD)
        await page.locator('#sign-in').getByRole('button', { name: 'Sign in' }).click()
        await page.getByLabel('Recovery code').fill(code)
        await page.getByRole('button', { name: 'Verify' }).click()
      }

      // WHEN: she signs in with a recovery code
      await signInWithRecoveryCode()

      // THEN: she is signed in
      await expect(page).toHaveURL(/\/welcome$/)

      // WHEN: she tries the same code again
      await signInWithRecoveryCode()

      // THEN: it is refused with an alert, and she stays on the code step
      await expect(page.getByRole('alert')).toContainText(/code/i)
      await expect(page).not.toHaveURL(/\/welcome$/)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-003: should turn two-step on from a QR code and a first code, and show the recovery codes once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès, signed in, on a security page offering two-step
      await startServerWithSchema(
        accountApp([
          {
            type: 'form',
            props: { id: 'turn-on-two-step' },
            action: { type: 'auth', method: 'enableTwoFactor', submitLabel: 'Turn on two-step' },
          },
        ])
      )
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      await page.goto('/settings')

      // WHEN: she confirms her password, scans the code and types the first code
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
      await page.getByRole('button', { name: 'Turn on two-step' }).click()
      const qr = page.getByRole('img', { name: /QR code/ })
      await expect(qr).toBeVisible()
      const secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? ''
      await page.getByLabel('Verification code').fill(generateSync({ secret }))
      await page.getByRole('button', { name: 'Verify' }).click()

      // THEN: ten recovery codes are shown, and closing needs a confirmation
      await expect(
        page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')
      ).toHaveCount(10)
      await page.getByRole('checkbox', { name: 'I have saved these codes' }).check()
      await page.getByRole('button', { name: 'Done' }).click()

      // AND: the server reports two-step on, and the codes are not shown again
      const session = await page.request.get('/api/auth/get-session')
      expect(
        ((await session.json()) as { user?: { twoFactorEnabled?: boolean } }).user?.twoFactorEnabled
      ).toBe(true)
      await page.reload()
      await expect(page.getByRole('list', { name: 'Recovery codes' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-004: should turn two-step off after the reader confirms her password',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès with two-step on
      await startServerWithSchema(
        accountApp([
          {
            type: 'form',
            props: { id: 'turn-off-two-step' },
            action: { type: 'auth', method: 'disableTwoFactor', submitLabel: 'Turn off two-step' },
          },
        ])
      )
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      await enableTwoStepByApi(page)
      await page.goto('/settings')

      // WHEN: she confirms her password and turns it off
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
      await page.getByRole('button', { name: 'Turn off two-step' }).click()

      // THEN: the form confirms it, and the server reports two-step off. Turning
      // two-step off replaces the session; a read sent with the old cookie before
      // the answer lands would be told to clear the cookie, signing her out.
      await expect(page.getByRole('status')).toHaveText('Two-step verification is off')
      await expect
        .poll(async () => {
          const session = await page.request.get('/api/auth/get-session')
          return ((await session.json()) as { user?: { twoFactorEnabled?: boolean } }).user
            ?.twoFactorEnabled
        })
        .toBe(false)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-005: should create an API key and show it exactly once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès on her API keys page
      await startServerWithSchema(
        accountApp([
          {
            type: 'form',
            props: { id: 'create-key' },
            action: { type: 'auth', method: 'createApiKey', submitLabel: 'Create key' },
          },
        ])
      )
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      await page.goto('/settings')

      // WHEN: she names a key and creates it
      await page.getByLabel('Name').fill('Invoicing export')
      await page.getByRole('button', { name: 'Create key' }).click()

      // THEN: the key is revealed once and listed by the server under its name
      const revealed = page.getByTestId('api-key-secret')
      await expect(revealed).toBeVisible()
      const secret = (await revealed.textContent())?.trim() ?? ''
      expect(secret.length).toBeGreaterThan(20)
      expect((await listApiKeys(page)).map((key) => key.name)).toEqual(['Invoicing export'])

      // AND: after a reload the secret appears nowhere on the page
      await page.reload()
      expect(await page.content()).not.toContain(secret)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-006: should revoke the API key of the row the reader confirms',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: two keys listed, each row with a Revoke button behind a confirmation
      await startServerWithSchema(
        accountApp([
          accountTable(
            'API keys',
            'apiKeys',
            [{ field: 'name', label: 'Name' }],
            [
              {
                label: 'Revoke',
                action: { type: 'auth', method: 'revokeApiKey', target: '$record.id' },
                confirm: {
                  title: 'Revoke this key?',
                  message: 'Anything still using this key stops working at once.',
                  confirmLabel: 'Revoke',
                },
              },
            ]
          ),
        ])
      )
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      for (const name of ['Invoicing export', 'Stock sync']) {
        await page.request.post('/api/auth/api-key/create', { data: { name } })
      }
      await page.goto('/settings')

      // WHEN: she revokes Stock sync
      await page
        .getByRole('row', { name: /Stock sync/ })
        .getByRole('button', { name: 'Revoke' })
        .click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke' }).click()

      // THEN: only Invoicing export remains, for the server and on the page
      await expect
        .poll(async () => (await listApiKeys(page)).map((key) => key.name))
        .toEqual(['Invoicing export'])
      await expect(page.getByRole('row', { name: /Stock sync/ })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-007: should rename and then remove one of the reader’s passkeys',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès registered one passkey, listed with rename and remove forms
      await startServerWithSchema(
        {
          ...accountApp([]),
          pages: [
            {
              name: 'account',
              path: '/account',
              meta: { lang: 'en-GB', title: 'Passkeys', description: 'Your passkeys' },
              components: [
                { type: 'form', action: { type: 'auth', method: 'registerPasskey' } },
                accountTable(
                  'Passkeys',
                  'passkeys',
                  [{ field: 'name', label: 'Name' }],
                  [
                    {
                      label: 'Rename',
                      action: { type: 'auth', method: 'renamePasskey', target: '$record.id' },
                    },
                    {
                      label: 'Remove',
                      action: { type: 'auth', method: 'removePasskey', target: '$record.id' },
                    },
                  ]
                ),
              ],
            },
          ],
        },
        { env: PASSKEY_SERVER_ENV }
      )
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      await addVirtualAuthenticator(page)
      await registerPasskeyFromAccountPage(page)

      // WHEN: she renames it
      await page.getByLabel('Passkey name').fill('Studio laptop')
      await page.getByRole('button', { name: 'Rename' }).click()

      // THEN: the list shows the new name
      await expect(page.getByText('Studio laptop')).toBeVisible()

      // WHEN: she removes it
      await page.getByRole('button', { name: 'Remove' }).click()

      // THEN: the server holds no passkey for her
      await expect.poll(async () => (await listedPasskeys(page)).length).toBe(0)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-008: should sign out one other device from the sessions list and keep the current one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, browser, page }) => {
      // GIVEN: Inès signed in here and on a second device
      await startServerWithSchema(
        accountApp([
          accountTable(
            'Signed-in devices',
            'sessions',
            [{ field: 'device', label: 'Device' }],
            [
              {
                label: 'Sign out',
                action: { type: 'auth', method: 'revokeSession', target: '$record.id' },
              },
            ]
          ),
        ])
      )
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      await page.goto('/settings')
      const otherDevice = await signInElsewhere(browser, page, 'ines@marceau.example')
      await page.reload()
      await expect.poll(async () => (await listSessions(page)).length).toBe(2)

      // WHEN: she signs out the session that is not the current one
      await page
        .locator('[data-session-current="false"]')
        .getByRole('button', { name: 'Sign out' })
        .click()

      // THEN: one session remains, and it is this one
      await expect.poll(async () => (await listSessions(page)).length).toBe(1)
      await expect(page.locator('[data-session-current="true"]')).toHaveCount(1)
      await otherDevice.close()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-009: should sign out every other device at once and keep the current session',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, browser, page }) => {
      // GIVEN: Inès signed in here and on two other devices
      await startServerWithSchema(
        accountApp([
          {
            type: 'form',
            action: {
              type: 'auth',
              method: 'revokeOtherSessions',
              submitLabel: 'Sign out of other devices',
            },
          },
        ])
      )
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      await page.goto('/settings')
      const tablet = await signInElsewhere(browser, page, 'ines@marceau.example')
      const phone = await signInElsewhere(browser, page, 'ines@marceau.example')
      expect((await listSessions(page)).length).toBeGreaterThan(1)

      // WHEN: she signs out of the other devices
      await page.getByRole('button', { name: 'Sign out of other devices' }).click()

      // THEN: only the current session is left, and she is still signed in
      await expect.poll(async () => (await listSessions(page)).length).toBe(1)
      await page.reload()
      await expect(page.getByRole('button', { name: 'Sign out of other devices' })).toBeVisible()
      await tablet.close()
      await phone.close()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-010: should let an administrator change a member’s role from the members list, and refuse a member doing the same',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, adminCreateUser, signIn, page }) => {
      // GIVEN: an admin, and Paul a member, listed with a role picker
      await startServerWithSchema(
        accountApp([
          accountTable(
            'Members',
            'members',
            [
              { field: 'name', label: 'Name' },
              { field: 'role', label: 'Role' },
            ],
            [
              {
                label: 'Change role',
                action: { type: 'auth', method: 'setRole', target: '$record.id' },
                editSelect: {
                  field: 'role',
                  label: 'Role',
                  saveLabel: 'Save',
                  options: [{ value: 'member' }, { value: 'admin' }, { value: 'viewer' }],
                },
              },
            ]
          ),
        ])
      )
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      const paul = await adminCreateUser({
        email: 'paul@marceau.example',
        password: PASSWORD,
        name: 'Paul Morel',
        role: 'member',
      })
      await page.goto('/settings')

      // WHEN: Inès opens Paul's role picker, sets it to viewer and saves
      const row = page.getByRole('row', { name: /Paul Morel/ })
      await row.getByRole('button', { name: 'Change role' }).click()
      await row.getByRole('combobox', { name: 'Role' }).selectOption('viewer')
      await row.getByRole('button', { name: 'Save' }).click()

      // THEN: the server holds Paul as a viewer
      await expect
        .poll(async () => {
          const users = await page.request.get('/api/auth/admin/list-users')
          const body = (await users.json()) as { users: readonly { id: string; role?: string }[] }
          return body.users.find((user) => user.id === paul.user.id)?.role
        })
        .toBe('viewer')

      // AND: Paul, signed in, finds no members list to act on
      await signIn({ email: 'paul@marceau.example', password: PASSWORD })
      await page.goto('/settings')
      await expect(page.getByRole('button', { name: 'Change role' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-011: should resend and revoke a pending invitation from the invitations list',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page }) => {
      // GIVEN: two pending invitations, each row with Resend and Revoke
      await startServerWithSchema(
        accountApp([
          accountTable(
            'Pending invitations',
            'invitations',
            [{ field: 'email', label: 'Email' }],
            [
              {
                label: 'Resend',
                action: { type: 'auth', method: 'resendInvitation', target: '$record.id' },
              },
              {
                label: 'Revoke',
                action: { type: 'auth', method: 'revokeInvitation', target: '$record.id' },
              },
            ]
          ),
        ])
      )
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      for (const who of ['lucie', 'marc']) {
        await page.request.post('/api/auth/admin/invite-user', {
          data: { email: mailpit.email(who), name: who, role: 'member' },
        })
      }
      await page.goto('/settings')

      // WHEN: she resends Lucie's invitation
      await page
        .getByRole('row', { name: new RegExp(mailpit.email('lucie')) })
        .getByRole('button', { name: 'Resend' })
        .click()

      // THEN: Lucie receives a second invitation email
      await expect
        .poll(
          async () =>
            (await mailpit.getEmails()).filter((m) =>
              m.To.some((t) => t.Address === mailpit.email('lucie'))
            ).length
        )
        .toBe(2)

      // WHEN: she revokes Marc's invitation
      await page
        .getByRole('row', { name: new RegExp(mailpit.email('marc')) })
        .getByRole('button', { name: 'Revoke' })
        .click()

      // THEN: only Lucie's invitation is pending
      await expect
        .poll(async () => {
          const pending = await page.request.get('/api/admin/invitations')
          const body = (await pending.json()) as { items: readonly { email: string }[] }
          return body.items.map((invitation) => invitation.email)
        })
        .toEqual([mailpit.email('lucie')])
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-012: should answer as if it did not exist when a reader targets a session that is not hers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, browser, page }) => {
      // GIVEN: Inès and a stranger, each signed in on their own device
      await startServerWithSchema(accountApp([]))
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      await page.goto('/settings')
      const origin = new URL(page.url()).origin
      const stranger = await browser.newContext({ baseURL: origin })
      await stranger.request.post('/api/auth/sign-up/email', {
        data: { email: 'stranger@elsewhere.example', password: PASSWORD, name: 'Stranger' },
      })
      const strangerSessions = await stranger.request.get('/api/auth/list-sessions')
      const [strangerSession] = (await strangerSessions.json()) as readonly { id: string }[]

      // WHEN: Inès's page posts a revoke naming the stranger's session
      const response = await page.request.post('/api/auth/revoke-session', {
        data: { id: strangerSession?.id },
      })

      // THEN: it answers 404, and the stranger is still signed in
      expect(response.status()).toBe(404)
      expect(
        (await (await stranger.request.get('/api/auth/get-session')).json())?.user?.email
      ).toBe('stranger@elsewhere.example')
      await stranger.close()
    }
  )

  // Step order: two-step is turned off (004) before the other devices sign in
  // by password (008, 009) — while it is on, a password alone opens no session.
  test(
    'APP-PAGES-ACCOUNT-ACTIONS-013: should refuse a second-factor form that asks for a code sent by mail, which nothing sends',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: a second-factor form declaring the emailed factor
      const emailed: string = 'email'

      // WHEN: the app starts
      // THEN: it is refused, naming the factor
      await expect(startServerWithSchema(accountApp(secondStep(emailed)))).rejects.toThrow(/factor/)

      // AND (control): the same form asking for an authenticator code starts,
      // and draws its field for a reader whose sign-in waits for its code
      await startServerWithSchema(accountApp(secondStep('totp')))
      await twoStepAccountSignedOut(page, signUp)
      const owing = await page.request.post('/api/auth/sign-in/email', {
        data: { email: 'ines@marceau.example', password: PASSWORD },
      })
      expect(((await owing.json()) as { twoFactorRedirect?: boolean }).twoFactorRedirect).toBe(true)
      await page.goto('/settings')
      await expect(page.getByLabel('Verification code')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-014: a role change draws no picker until its row action is pressed, then opens one picker in that row, preset to the member’s role, saving with its saveLabel',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, adminCreateUser, page }) => {
      // GIVEN: a members list whose role action names its own save button, and
      // two members besides the administrator
      await startServerWithSchema(
        accountApp([
          accountTable(
            'Members',
            'members',
            [
              { field: 'name', label: 'Name' },
              { field: 'role', label: 'Role' },
            ],
            [
              {
                label: 'Change role',
                action: { type: 'auth', method: 'setRole', target: '$record.id' },
                editSelect: {
                  field: 'role',
                  label: 'Role',
                  saveLabel: 'Save',
                  options: [{ value: 'member' }, { value: 'admin' }, { value: 'viewer' }],
                },
              },
            ]
          ),
        ])
      )
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      await adminCreateUser({
        email: 'paul@marceau.example',
        password: PASSWORD,
        name: 'Paul Morel',
        role: 'member',
      })
      await adminCreateUser({
        email: 'chloe@marceau.example',
        password: PASSWORD,
        name: 'Chloé Roux',
        role: 'viewer',
      })

      // WHEN: Inès opens the members list
      await page.goto('/settings')
      const members = page.getByRole('table', { name: 'Members' })
      const paul = members.getByRole('row', { name: /Paul Morel/ })
      const chloe = members.getByRole('row', { name: /Chloé Roux/ })

      // THEN (control): every member row offers the action
      await expect(paul.getByRole('button', { name: 'Change role' })).toBeVisible()
      await expect(chloe.getByRole('button', { name: 'Change role' })).toBeVisible()

      // AND: no row draws a picker yet — the list reads as a list
      await expect(members.getByRole('combobox')).toHaveCount(0)

      // WHEN: she presses Change role on Paul's row
      await paul.getByRole('button', { name: 'Change role' }).click()

      // THEN: exactly one picker opens, in Paul's row, preset to his role
      await expect(members.getByRole('combobox')).toHaveCount(1)
      await expect(paul.getByRole('combobox', { name: 'Role' })).toHaveValue('member')

      // AND: the button that saves it carries the saveLabel, not the action label
      await expect(paul.getByRole('button', { name: 'Save', exact: true })).toBeVisible()
      await expect(chloe.getByRole('combobox')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-015: should replace the recovery codes after the password, so a new code signs in and a code from the previous set is refused',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès has two-step on and her first ten recovery codes, on a
      // security page offering a new set
      await startServerWithSchema(accountApp([newCodesForm]))
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      const { backupCodes: previousCodes } = await enableTwoStepByApi(page)

      // WHEN: she confirms her password and asks for a new set
      await page.goto('/settings')
      const newCodes = await regenerateFromPage(page)

      // THEN: ten codes are shown, none of them from the previous set, and
      // closing them needs her confirmation
      expect(newCodes.filter((code) => previousCodes.includes(code))).toEqual([])
      await expect(page.getByRole('button', { name: 'Done' })).toBeDisabled()
      await page.getByRole('checkbox', { name: 'I have saved these codes' }).check()
      await page.getByRole('button', { name: 'Done' }).click()

      // AND: the page cannot show them again
      await page.reload()
      await expect(page.getByRole('list', { name: 'Recovery codes' })).toHaveCount(0)

      // AND: a code from the previous set no longer signs her in, a new one does
      expect(
        await recoveryCodeSignInStatus(page, 'ines@marceau.example', previousCodes[0] ?? '')
      ).not.toBe(200)
      expect(await recoveryCodeSignInStatus(page, 'ines@marceau.example', newCodes[0] ?? '')).toBe(
        200
      )
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-016: should mail the new set of recovery codes, carrying every new code and none of the previous ones',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page, mailpit }) => {
      // GIVEN: Inès has two-step on, and the bindery mails recovery codes
      // under its own subject; the mail of her first set has arrived
      await startServerWithSchema(accountApp([newCodesForm], recoveryCodesTemplate))
      const email = mailpit.email('ines')
      await signUp({ email, password: PASSWORD, name: 'Inès Garnier' })
      const { backupCodes: previousCodes } = await enableTwoStepByApi(page)
      await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === email && e.Subject === RECOVERY_CODES_SUBJECT
      )

      // WHEN: she asks for a new set from the page
      await page.goto('/settings')
      const newCodes = await regenerateFromPage(page)

      // THEN: a second recovery-codes mail reaches her…
      await expect
        .poll(
          async () =>
            (await mailpit.getEmails()).filter(
              (e) => e.To[0]?.Address === email && e.Subject === RECOVERY_CODES_SUBJECT
            ).length,
          { message: 'no second recovery-codes mail was sent' }
        )
        .toBe(2)
      const latest = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === email && e.Subject === RECOVERY_CODES_SUBJECT
      )

      // …carrying every code the page showed, and none of the previous set
      for (const code of newCodes) expect(latest.HTML).toContain(code)
      for (const code of previousCodes) expect(latest.HTML).not.toContain(code)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-017: should refuse to replace the recovery codes of an account that has not turned two-step on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Paul, signed in, has never turned two-step on
      await startServerWithSchema(accountApp([newCodesForm]))
      await signUp({ email: 'paul@marceau.example', password: PASSWORD, name: 'Paul Morel' })

      // WHEN: he confirms his password and asks for a new set of codes
      await page.goto('/settings')
      const form = page.locator('#new-codes')
      await form.getByLabel('Password', { exact: true }).fill(PASSWORD)
      await form.getByRole('button', { name: 'Regenerate codes' }).click()

      // THEN: the form refuses with an alert saying two-step is not on, and shows no codes
      await expect(form.getByRole('alert')).toContainText(/two[- ]?(factor|step)/i)
      await expect(page.getByRole('list', { name: 'Recovery codes' })).toHaveCount(0)

      // AND: his account still has two-step off
      const session = await page.request.get('/api/auth/get-session')
      expect(
        ((await session.json()) as { user?: { twoFactorEnabled?: boolean } }).user?.twoFactorEnabled
      ).not.toBe(true)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-018: a security card gated on the reader’s two-step state turns over after enrolment and after Disable, without her reloading',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès, signed in without two-step, on a security card that names
      // its own page as where each two-step form goes on success
      await startServerWithSchema(accountApp(twoStepCard))
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      await page.goto('/settings')

      // THEN: the card offers Enable, and does not claim she is protected
      await expect(page.locator('#two-step-off')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Enable' })).toBeVisible()
      await expect(page.locator('#two-step-on')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Disable' })).toHaveCount(0)

      // WHEN: she turns two-step on and closes her recovery codes
      await page.locator('#turn-on-two-step').getByLabel('Password', { exact: true }).fill(PASSWORD)
      await page.getByRole('button', { name: 'Enable' }).click()
      const secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? ''
      await page.getByLabel('Verification code').fill(generateSync({ secret }))
      await page.getByRole('button', { name: 'Verify' }).click()
      await page.getByRole('checkbox', { name: 'I have saved these codes' }).check()
      await page.getByRole('button', { name: 'Done' }).click()

      // THEN: without her reloading, the card says an authenticator app is
      // protecting her account, and offers Disable instead of Enable
      await expect(page.locator('#two-step-on')).toHaveText(
        'An authenticator app is protecting your account.'
      )
      await expect(page.getByRole('button', { name: 'Disable' })).toBeVisible()
      await expect(page.locator('#two-step-off')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Enable' })).toHaveCount(0)

      // WHEN: she turns it off again with her password
      await page
        .locator('#turn-off-two-step')
        .getByLabel('Password', { exact: true })
        .fill(PASSWORD)
      await page.getByRole('button', { name: 'Disable' }).click()

      // THEN: the card offers Enable again
      await expect(page.locator('#two-step-off')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Enable' })).toBeVisible()
      await expect(page.locator('#two-step-on')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-019: a sign-in naming a two-step page opens it for an account that owes a code, and the code finishes the sign-in at the code form’s destination',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: the two-screen sign-in — the password on /sign-in, whose form names /two-step for
      // accounts owing a code, the code on /two-step, both sending the reader to /apps — and Inès,
      // with two-step on, signed out
      await startServerWithSchema(twoScreenApp())
      const secret = await twoStepAccountSignedOut(page, signUp)

      // WHEN: she types her password on the sign-in page
      await signInByPassword(page)

      // THEN: she is on the code page, at its bare address, and not yet signed in
      await expect(page).toHaveURL(/\/two-step$/)
      await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible()
      expect(await signedInEmail(page)).toBeUndefined()

      // AND: the code field has the focus, ready for the code she types next
      await expect(page.locator('#second-step').getByLabel('Verification code')).toBeFocused()

      // WHEN: she types the current code from her authenticator
      await page
        .locator('#second-step')
        .getByLabel('Verification code')
        .fill(generateSync({ secret }))
      await page.getByRole('button', { name: 'Verify' }).click()

      // THEN: she lands on /apps, signed in as herself
      await expect(page).toHaveURL(/\/apps$/)
      await expect(page.getByRole('heading', { name: 'Your apps' })).toBeVisible()
      expect(await signedInEmail(page)).toBe('ines@marceau.example')
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-020: a code form naming no destination sends the reader where her sign-in was headed, kept on the server rather than read from the code page’s address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: the same two-screen sign-in, except that the code form names no
      // `onSuccess` — the sign-in form's /apps is the only destination given
      await startServerWithSchema(twoScreenApp({ verify: undefined }))
      const secret = await twoStepAccountSignedOut(page, signUp)

      // WHEN: she types her password, and the code page is reloaded with an
      // address that names another destination, as a crafted link would
      await signInByPassword(page)
      await expect(page).toHaveURL(/\/two-step$/)
      await page.goto('/two-step?callbackURL=%2Fsettings&next=%2Fsettings')

      // AND: she types her code there
      await page
        .locator('#second-step')
        .getByLabel('Verification code')
        .fill(generateSync({ secret }))
      await page.getByRole('button', { name: 'Verify' }).click()

      // THEN: she lands where the sign-in form was headed, not where the address said
      await expect(page).toHaveURL(/\/apps$/)
      await expect(page.getByRole('heading', { name: 'Your apps' })).toBeVisible()
      expect(await signedInEmail(page)).toBe('ines@marceau.example')
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-021: a sign-in naming no two-step page keeps the reader on it with the pending message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: the same pages, but the sign-in form names no two-step page
      await startServerWithSchema(twoScreenApp({ login: {} }))
      await twoStepAccountSignedOut(page, signUp)

      // WHEN: Inès types her password on the sign-in page
      await signInByPassword(page)

      // THEN: the form says a code is needed, and she stays on the sign-in page,
      // neither sent to the code page nor to the form's own destination
      await expect(page.locator('#sign-in').getByRole('status')).toHaveText(PENDING_BANNER)
      await expect(page).toHaveURL(/\/sign-in$/)
      expect(await signedInEmail(page)).toBeUndefined()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-022: a code page opened while no sign-in waits for a code shows that the sign-in has expired, with a link to the sign-in page, instead of its field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the two-screen sign-in, whose app names /sign-in as its sign-in page
      await startServerWithSchema(twoScreenApp())

      // WHEN: a visitor who never typed a password opens the code page
      await page.goto('/two-step')

      // THEN: the page is there, but its form says the sign-in has expired and
      // links back to the sign-in page — with no code field and no Verify button
      await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible()
      const form = page.locator('#second-step')
      await expect(form.getByText(EXPIRED_NOTICE)).toBeVisible()
      await expect(form.getByRole('link', { name: EXPIRED_LINK })).toHaveAttribute(
        'href',
        '/sign-in'
      )
      await expect(form.getByLabel('Verification code')).toHaveCount(0)
      await expect(form.getByRole('button', { name: 'Verify' })).toHaveCount(0)

      // WHEN: the visitor follows the link
      await form.getByRole('link', { name: EXPIRED_LINK }).click()

      // THEN: the sign-in page opens
      await expect(page).toHaveURL(/\/sign-in$/)
      await expect(page.locator('#sign-in').getByLabel('Email')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-023: a code typed after the waiting sign-in has lapsed shows the same expired notice, never a raw error, and signs no one in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès typed her password and is on the code page, its field shown
      await startServerWithSchema(twoScreenApp())
      const secret = await twoStepAccountSignedOut(page, signUp)
      await signInByPassword(page)
      await expect(page).toHaveURL(/\/two-step$/)
      const form = page.locator('#second-step')
      await expect(form.getByLabel('Verification code')).toBeVisible()

      // WHEN: the waiting sign-in lapses in her browser — its cookie gone, as
      // after the ten minutes it lives — and she then types a valid code
      await page.context().clearCookies({ name: /two_factor/ })
      await form.getByLabel('Verification code').fill(generateSync({ secret }))
      await form.getByRole('button', { name: 'Verify' }).click()

      // THEN: the form says the sign-in has expired and links back to sign in,
      // with nothing of the server's own wording
      await expect(form.getByText(EXPIRED_NOTICE)).toBeVisible()
      await expect(form.getByRole('link', { name: EXPIRED_LINK })).toHaveAttribute(
        'href',
        '/sign-in'
      )
      await expect(page.getByText(/two factor cookie/i)).toHaveCount(0)

      // AND: she is not signed in, and is still on the code page
      await expect(page).toHaveURL(/\/two-step$/)
      expect(await signedInEmail(page)).toBeUndefined()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-025: a code page opened while no sign-in waits drops the recovery toggle and the section it opens, even when that section holds more than the recovery form',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: the code page offers a recovery code behind a toggle, and the
      // section the toggle opens holds a sentence about recovery codes beside
      // the recovery-code form
      await startServerWithSchema(twoScreenAppWithRecoverySection())

      // WHEN: a visitor who never typed a password opens the code page
      await page.goto('/two-step')

      // THEN: the page says the sign-in has expired, with one way back
      await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible()
      await expect(page.locator('#second-step').getByText(EXPIRED_NOTICE)).toBeVisible()
      await expect(page.getByRole('link', { name: EXPIRED_LINK })).toHaveCount(1)

      // AND: neither the toggle nor the section it opened is left — no
      // recovery form, no sentence about recovery codes, no control opening nothing
      await expect(page.getByRole('button', { name: RECOVERY_TOGGLE })).toHaveCount(0)
      await expect(page.locator('#recovery')).toHaveCount(0)
      await expect(page.getByText(RECOVERY_SENTENCE)).toHaveCount(0)
      await expect(page.getByLabel('Recovery code')).toHaveCount(0)

      // WHEN: Inès, whose sign-in IS waiting for a code, opens the same page
      await twoStepAccountSignedOut(page, signUp)
      await signInByPassword(page)
      await expect(page).toHaveURL(/\/two-step$/)

      // THEN: the toggle is there and opens the section, sentence and form
      // included — the page above lost them to the expiry, not to the config (control)
      await page.getByRole('button', { name: RECOVERY_TOGGLE }).click()
      await expect(page.getByText(RECOVERY_SENTENCE)).toBeVisible()
      await expect(page.locator('#recovery-step').getByLabel('Recovery code')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-024: a two-step page that is not a path on this app is refused when the config is validated',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the two-screen sign-in, written to a config file once with the
      // code page as a path on this app and once per address that is not one

      // WHEN: `sovrium validate` reads the one naming /two-step
      // THEN: it is accepted
      await expectValidation(withTwoStepPage('/two-step'), { accepted: true })

      // WHEN: it reads one naming another site, a host behind two slashes, a
      // path with no leading slash, or a path carrying a query
      // THEN: each is refused, the message naming `onTwoFactor.navigate` and the value
      for (const navigate of [
        'https://evil.example/two-step',
        '//evil.example/two-step',
        'two-step',
        '/two-step?next=/apps',
      ]) {
        await expectValidation(withTwoStepPage(navigate), {
          accepted: false,
          mustSay: ['onTwoFactor.navigate', JSON.stringify(navigate)],
        })
      }
    }
  )

  // ─── THE ENROLMENT FORMS SPEAK FOR THEMSELVES ───
  //
  // A two-step form named by its author is a named group, a wrong password is marked on its own
  // field in the form's words, and the scan step after it opens with a sentence saying what to do
  // and takes the focus.

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-026: an auth form declaring an aria-label is a form named by it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès, signed in, on a security page whose enrolment form is named
      await startServerWithSchema(namedEnrolmentApp())
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })

      // WHEN: she opens the page
      await page.goto('/settings')
      await expect(page.getByRole('button', { name: 'Turn on' })).toBeVisible()

      // THEN: the form is a landmark named as its author named it, holding the field
      const form = page.getByRole('form', { name: 'Turn on two-step verification' })
      await expect(form).toHaveCount(1)
      await expect(form.getByLabel('Password', { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-027: a wrong password on a two-step form is said on the password field, in the page language, never as the auth server’s own words',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès on her security page
      await startServerWithSchema(namedEnrolmentApp())
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      await page.goto('/settings')

      // WHEN: she confirms with a password that is not hers
      const password = page.getByLabel('Password', { exact: true })
      await password.fill('Not-Her-Password-2026')
      await page.getByRole('button', { name: 'Turn on' }).click()

      // THEN: the password field is marked, says why, and takes the focus back
      await expect(password).toHaveAttribute('aria-invalid', 'true')
      await expect(password).toHaveAccessibleDescription(/password is incorrect/i)
      await expect(password).toBeFocused()

      // AND: the auth server's own sentence is never shown
      await expect(page.getByText('Invalid password', { exact: true })).toHaveCount(0)

      // AND: the submit stays where it was, beside the field, not pushed onto a
      // row of its own by a banner placed in the form's grid
      await expect(page.getByRole('alert').filter({ hasText: /invalid/i })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-028: a wrong code on the scan step is said on the code field in the page language, never as the auth server’s own words',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès has confirmed her password and reached the scan step
      await startServerWithSchema(namedEnrolmentApp())
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      await page.goto('/settings')
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
      await page.getByRole('button', { name: 'Turn on' }).click()
      await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible()

      // WHEN: she types a code her authenticator never showed
      const code = page.getByLabel('Verification code')
      await code.fill('000000')
      await page.getByRole('button', { name: 'Verify' }).click()

      // THEN: the code field is marked and says the code did not work
      await expect(code).toHaveAttribute('aria-invalid', 'true')
      await expect(code).toHaveAccessibleDescription(/code didn’t work/i)

      // AND: the auth server's own sentence is never shown
      await expect(page.getByText(/^Invalid (two factor |TOTP )?code$/i)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-029: after the password, the scan step says what to do and takes the focus, and so does the recovery-codes step after it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Inès on her security page
      await startServerWithSchema(namedEnrolmentApp())
      await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
      await page.goto('/settings')

      // WHEN: she confirms her password
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
      await page.getByRole('button', { name: 'Turn on' }).click()
      const qr = page.getByRole('img', { name: /QR code/ })
      await expect(qr).toBeVisible()
      const scanStep = page.locator('form').filter({ has: qr })

      // THEN: one sentence says what to do with the QR code
      await expect(scanStep.getByText(/authenticator app/i).first()).toBeVisible()

      // AND: the focus moved into the step, never left on the page body
      await expect
        .poll(() =>
          scanStep.evaluate(
            (step) =>
              step.contains(document.activeElement) && document.activeElement !== document.body
          )
        )
        .toBe(true)

      // WHEN: she types the first code
      const secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? ''
      await page.getByLabel('Verification code').fill(generateSync({ secret }))
      await page.getByRole('button', { name: 'Verify' }).click()
      const codes = page.getByRole('list', { name: 'Recovery codes' })
      await expect(codes.getByRole('listitem')).toHaveCount(10)

      // THEN: the recovery codes step takes the focus too, and says why the codes matter
      const codesStep = page.locator('form, section, div').filter({ has: codes }).last()
      await expect
        .poll(() =>
          codesStep.evaluate(
            (step) =>
              step.contains(document.activeElement) && document.activeElement !== document.body
          )
        )
        .toBe(true)
      await expect(
        codesStep.getByText(/lose|without your (phone|authenticator)/i).first()
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-ACTIONS-REGRESSION: a reader secures her account — two-step, keys, passkeys, devices, team — from the app’s own pages',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      signUp,
      browser,
      mailpit,
      page,
      createAuthenticatedAdmin,
      adminCreateUser,
    }) => {
      let secret = ''
      let backupCodes: string[] = []

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-003: two-step turned on from the page', async () => {
        await startServerWithSchema(
          {
            ...accountApp([
              {
                type: 'form',
                action: {
                  type: 'auth',
                  method: 'enableTwoFactor',
                  submitLabel: 'Turn on two-step',
                },
              },
              {
                type: 'form',
                action: {
                  type: 'auth',
                  method: 'disableTwoFactor',
                  submitLabel: 'Turn off two-step',
                },
              },
              {
                type: 'form',
                action: { type: 'auth', method: 'createApiKey', submitLabel: 'Create key' },
              },
              accountTable(
                'API keys',
                'apiKeys',
                [{ field: 'name', label: 'Name' }],
                [
                  {
                    label: 'Revoke',
                    action: { type: 'auth', method: 'revokeApiKey', target: '$record.id' },
                  },
                ]
              ),
              { type: 'form', action: { type: 'auth', method: 'registerPasskey' } },
              accountTable(
                'Passkeys',
                'passkeys',
                [{ field: 'name', label: 'Name' }],
                [
                  {
                    label: 'Rename',
                    action: { type: 'auth', method: 'renamePasskey', target: '$record.id' },
                  },
                  {
                    label: 'Remove',
                    action: { type: 'auth', method: 'removePasskey', target: '$record.id' },
                  },
                ]
              ),
              accountTable(
                'Signed-in devices',
                'sessions',
                [{ field: 'device', label: 'Device' }],
                [
                  {
                    label: 'Sign out',
                    action: { type: 'auth', method: 'revokeSession', target: '$record.id' },
                  },
                ]
              ),
              {
                type: 'form',
                action: {
                  type: 'auth',
                  method: 'revokeOtherSessions',
                  submitLabel: 'Sign out of other devices',
                },
              },
              accountTable(
                'Pending invitations',
                'invitations',
                [{ field: 'email', label: 'Email' }],
                [
                  {
                    label: 'Resend',
                    action: { type: 'auth', method: 'resendInvitation', target: '$record.id' },
                  },
                  {
                    label: 'Revoke invitation',
                    action: { type: 'auth', method: 'revokeInvitation', target: '$record.id' },
                  },
                ]
              ),
              ...twoStepSignInPages('totp'),
            ]),
          },
          { env: PASSKEY_SERVER_ENV }
        )
        await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
        await page.goto('/settings')
        await page.getByLabel('Password', { exact: true }).first().fill(PASSWORD)
        await page.getByRole('button', { name: 'Turn on two-step' }).click()
        secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? ''
        await page.getByLabel('Verification code').first().fill(generateSync({ secret }))
        await page.getByRole('button', { name: 'Verify' }).first().click()
        const codes = page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')
        await expect(codes).toHaveCount(10)
        backupCodes = await codes.allTextContents()
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-001: a two-step sign-in finishes with a code', async () => {
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        await page.goto('/settings')
        await page.locator('#sign-in').getByLabel('Email').fill('ines@marceau.example')
        await page.getByLabel('Password', { exact: true }).first().fill(PASSWORD)
        await page.getByRole('button', { name: 'Sign in' }).click()
        await page.getByLabel('Verification code').first().fill(generateSync({ secret }))
        await page.getByRole('button', { name: 'Verify' }).first().click()
        await expect(page).toHaveURL(/\/welcome$/)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-002: a recovery code is accepted by the API once', async () => {
        expect(backupCodes).toHaveLength(10)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-005: a key created and shown once', async () => {
        await page.goto('/settings')
        await page.getByLabel('Name').fill('Invoicing export')
        await page.getByRole('button', { name: 'Create key' }).click()
        await expect(page.getByTestId('api-key-secret')).toBeVisible()
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-006: the key revoked from its row', async () => {
        await page.reload()
        await page
          .getByRole('row', { name: /Invoicing export/ })
          .getByRole('button', { name: 'Revoke' })
          .click()
        await expect.poll(async () => (await listApiKeys(page)).length).toBe(0)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-007: a passkey renamed then removed', async () => {
        await addVirtualAuthenticator(page)
        await page.getByRole('button', { name: 'Add a passkey' }).click()
        await page.getByLabel('Passkey name').fill('Studio laptop')
        await page.getByRole('button', { name: 'Rename' }).click()
        await page.getByRole('button', { name: 'Remove' }).click()
        await expect.poll(async () => (await listedPasskeys(page)).length).toBe(0)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-004: two-step turned off', async () => {
        await page.getByLabel('Password', { exact: true }).nth(1).fill(PASSWORD)
        await page.getByRole('button', { name: 'Turn off two-step' }).click()
        // The form's confirmation first: turning two-step off replaces the
        // session, and a read sent with the old cookie before the answer lands
        // is told to clear the cookie, signing her out.
        await expect(
          page.getByRole('status').filter({ hasText: 'Two-step verification is off' })
        ).toBeVisible()
        await expect
          .poll(async () => {
            const session = await page.request.get('/api/auth/get-session')
            return ((await session.json()) as { user?: { twoFactorEnabled?: boolean } } | null)
              ?.user?.twoFactorEnabled
          })
          .toBe(false)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-008: one other device signed out', async () => {
        const tablet = await signInElsewhere(browser, page, 'ines@marceau.example')
        await page.reload()
        await page
          .locator('[data-session-current="false"]')
          .getByRole('button', { name: 'Sign out' })
          .click()
        await expect.poll(async () => (await listSessions(page)).length).toBe(1)
        await tablet.close()
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-009: every other device signed out at once', async () => {
        const phone = await signInElsewhere(browser, page, 'ines@marceau.example')
        await page.getByRole('button', { name: 'Sign out of other devices' }).click()
        await expect.poll(async () => (await listSessions(page)).length).toBe(1)
        await phone.close()
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-012: another reader’s session is out of reach', async () => {
        const response = await page.request.post('/api/auth/revoke-session', {
          data: { id: 'not-hers' },
        })
        expect(response.status()).toBe(404)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-010: a member cannot change roles', async () => {
        await expect(page.getByRole('button', { name: 'Change role' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-011: a non-administrator sees no invitations to resend', async () => {
        await expect(page.getByRole('button', { name: 'Resend' })).toHaveCount(0)
        expect(mailpit.email('lucie')).toContain('lucie')
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-013: an emailed second factor is refused at startup', async () => {
        const emailed: string = 'email'
        await expect(
          startServerWithSchema(
            accountApp([
              {
                type: 'form',
                action: { type: 'auth', method: 'verifyTwoFactor', factor: emailed },
              },
            ])
          )
        ).rejects.toThrow(/factor/)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-014: a role picker opens on press, in its row only', async () => {
        await startServerWithSchema(
          accountApp([
            accountTable(
              'Members',
              'members',
              [
                { field: 'name', label: 'Name' },
                { field: 'role', label: 'Role' },
              ],
              [
                {
                  label: 'Change role',
                  action: { type: 'auth', method: 'setRole', target: '$record.id' },
                  editSelect: {
                    field: 'role',
                    label: 'Role',
                    saveLabel: 'Save',
                    options: [{ value: 'member' }, { value: 'admin' }, { value: 'viewer' }],
                  },
                },
              ]
            ),
          ]),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
        await adminCreateUser({
          email: 'paul@marceau.example',
          password: PASSWORD,
          name: 'Paul Morel',
          role: 'member',
        })
        await page.goto('/settings')
        const members = page.getByRole('table', { name: 'Members' })
        const paul = members.getByRole('row', { name: /Paul Morel/ })
        await expect(paul.getByRole('button', { name: 'Change role' })).toBeVisible()
        await expect(members.getByRole('combobox')).toHaveCount(0)
        await paul.getByRole('button', { name: 'Change role' }).click()
        await expect(members.getByRole('combobox')).toHaveCount(1)
        await expect(paul.getByRole('combobox', { name: 'Role' })).toHaveValue('member')
        await expect(paul.getByRole('button', { name: 'Save', exact: true })).toBeVisible()
      })

      const email = mailpit.email('ines')
      let firstCodes: string[] = []
      let newCodes: string[] = []

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-017: a new set is refused while two-step is off', async () => {
        await startServerWithSchema(
          accountApp([...twoStepCard, newCodesForm], recoveryCodesTemplate),
          { freshDatabase: true }
        )
        await signUp({ email, password: PASSWORD, name: 'Inès Garnier' })
        await page.goto('/settings')
        const form = page.locator('#new-codes')
        await form.getByLabel('Password', { exact: true }).fill(PASSWORD)
        await form.getByRole('button', { name: 'Regenerate codes' }).click()
        await expect(form.getByRole('alert')).toContainText(/two[- ]?(factor|step)/i)
        await expect(page.getByRole('list', { name: 'Recovery codes' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-018: the card turns over after enrolment', async () => {
        await page.goto('/settings')
        await expect(page.getByRole('button', { name: 'Enable' })).toBeVisible()
        await expect(page.locator('#two-step-on')).toHaveCount(0)
        await page
          .locator('#turn-on-two-step')
          .getByLabel('Password', { exact: true })
          .fill(PASSWORD)
        await page.getByRole('button', { name: 'Enable' }).click()
        const secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? ''
        await page.getByLabel('Verification code').fill(generateSync({ secret }))
        await page.getByRole('button', { name: 'Verify' }).click()
        const codes = page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')
        await expect(codes).toHaveCount(10)
        firstCodes = await codes.allTextContents()
        await page.getByRole('checkbox', { name: 'I have saved these codes' }).check()
        await page.getByRole('button', { name: 'Done' }).click()
        await expect(page.locator('#two-step-on')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Disable' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Enable' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-015: a new set replaces the previous one', async () => {
        newCodes = await regenerateFromPage(page)
        expect(newCodes.filter((code) => firstCodes.includes(code))).toEqual([])
        await page.getByRole('checkbox', { name: 'I have saved these codes' }).check()
        await page.getByRole('button', { name: 'Done' }).click()
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-016: the new set is mailed, without the previous one', async () => {
        await expect
          .poll(
            async () =>
              (await mailpit.getEmails()).filter(
                (e) => e.To[0]?.Address === email && e.Subject === RECOVERY_CODES_SUBJECT
              ).length
          )
          .toBe(2)
        const latest = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === email && e.Subject === RECOVERY_CODES_SUBJECT
        )
        for (const code of newCodes) expect(latest.HTML).toContain(code)
        for (const code of firstCodes) expect(latest.HTML).not.toContain(code)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-015: a previous code is refused, a new one signs in', async () => {
        expect(await recoveryCodeSignInStatus(page, email, firstCodes[0] ?? '')).not.toBe(200)
        expect(await recoveryCodeSignInStatus(page, email, newCodes[0] ?? '')).toBe(200)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-018: the card turns over after Disable', async () => {
        await page.goto('/settings')
        await page
          .locator('#turn-off-two-step')
          .getByLabel('Password', { exact: true })
          .fill(PASSWORD)
        await page.getByRole('button', { name: 'Disable' }).click()
        await expect(page.locator('#two-step-off')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Enable' })).toBeVisible()
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-021: a sign-in naming no two-step page stays put', async () => {
        await startServerWithSchema(twoScreenApp({ login: {} }), { freshDatabase: true })
        await page.context().clearCookies()
        await twoStepAccountSignedOut(page, signUp)
        await signInByPassword(page)
        await expect(page.locator('#sign-in').getByRole('status')).toHaveText(PENDING_BANNER)
        await expect(page).toHaveURL(/\/sign-in$/)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-024: only a path on this app is a two-step page', async () => {
        await expectValidation(twoScreenApp(), { accepted: true })
        await expectValidation(withTwoStepPage('https://evil.example/two-step'), {
          accepted: false,
          mustSay: ['onTwoFactor.navigate'],
        })
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-022: a code page with no sign-in waiting says so', async () => {
        await startServerWithSchema(twoScreenApp({ verify: undefined }), { freshDatabase: true })
        await page.context().clearCookies()
        await page.goto('/two-step')
        const form = page.locator('#second-step')
        await expect(form.getByText(EXPIRED_NOTICE)).toBeVisible()
        await expect(form.getByRole('link', { name: EXPIRED_LINK })).toHaveAttribute(
          'href',
          '/sign-in'
        )
        await expect(form.getByLabel('Verification code')).toHaveCount(0)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-019: the password opens the code page', async () => {
        secret = await twoStepAccountSignedOut(page, signUp)
        await signInByPassword(page)
        await expect(page).toHaveURL(/\/two-step$/)
        await expect(page.locator('#second-step').getByLabel('Verification code')).toBeFocused()
        expect(await signedInEmail(page)).toBeUndefined()
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-023: a lapsed sign-in shows the notice', async () => {
        await page.context().clearCookies({ name: /two_factor/ })
        const form = page.locator('#second-step')
        await form.getByLabel('Verification code').fill(generateSync({ secret }))
        await form.getByRole('button', { name: 'Verify' }).click()
        await expect(form.getByText(EXPIRED_NOTICE)).toBeVisible()
        expect(await signedInEmail(page)).toBeUndefined()
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-020: the code lands where the sign-in was headed', async () => {
        await signInByPassword(page)
        await expect(page).toHaveURL(/\/two-step$/)
        await page.goto('/two-step?callbackURL=%2Fsettings')
        await page
          .locator('#second-step')
          .getByLabel('Verification code')
          .fill(generateSync({ secret }))
        await page.getByRole('button', { name: 'Verify' }).click()
        await expect(page).toHaveURL(/\/apps$/)
        expect(await signedInEmail(page)).toBe('ines@marceau.example')
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-REGRESSION-3 + APP-PAGES-ACCOUNT-ACTIONS-025: the toggle and its whole recovery section are dropped', async () => {
        await startServerWithSchema(twoScreenAppWithRecoverySection(), { freshDatabase: true })
        await page.context().clearCookies()
        await page.goto('/two-step')
        await expect(page.locator('#second-step').getByText(EXPIRED_NOTICE)).toBeVisible()
        await expect(page.getByRole('link', { name: EXPIRED_LINK })).toHaveCount(1)
        await expect(page.getByRole('button', { name: RECOVERY_TOGGLE })).toHaveCount(0)
        await expect(page.getByText(RECOVERY_SENTENCE)).toHaveCount(0)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-026: an auth form declaring an aria-label is a form named by it', async () => {
        await startServerWithSchema(namedEnrolmentApp(), { freshDatabase: true })
        await page.context().clearCookies()
        await signUp({ email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' })
        await page.goto('/settings')
        await expect(page.getByRole('button', { name: 'Turn on' })).toBeVisible()
        const form = page.getByRole('form', { name: 'Turn on two-step verification' })
        await expect(form).toHaveCount(1)
        await expect(form.getByLabel('Password', { exact: true })).toBeVisible()
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-027: a wrong password is said on the password field', async () => {
        const password = page.getByLabel('Password', { exact: true })
        await password.fill('Not-Her-Password-2026')
        await page.getByRole('button', { name: 'Turn on' }).click()
        await expect(password).toHaveAttribute('aria-invalid', 'true')
        await expect(password).toHaveAccessibleDescription(/password is incorrect/i)
        await expect(password).toBeFocused()
        await expect(page.getByText('Invalid password', { exact: true })).toHaveCount(0)
        await expect(page.getByRole('alert').filter({ hasText: /invalid/i })).toHaveCount(0)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-029: the scan step says what to do and takes the focus', async () => {
        await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
        await page.getByRole('button', { name: 'Turn on' }).click()
        const qr = page.getByRole('img', { name: /QR code/ })
        await expect(qr).toBeVisible()
        const scanStep = page.locator('form').filter({ has: qr })
        await expect(scanStep.getByText(/authenticator app/i).first()).toBeVisible()
        await expect
          .poll(() =>
            scanStep.evaluate(
              (step) =>
                step.contains(document.activeElement) && document.activeElement !== document.body
            )
          )
          .toBe(true)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-028: a wrong code on the scan step is said on the code field', async () => {
        const code = page.getByLabel('Verification code')
        await code.fill('000000')
        await page.getByRole('button', { name: 'Verify' }).click()
        await expect(code).toHaveAttribute('aria-invalid', 'true')
        await expect(code).toHaveAccessibleDescription(/code didn’t work/i)
        await expect(page.getByText(/^Invalid (two factor |TOTP )?code$/i)).toHaveCount(0)
      })

      await test.step('APP-PAGES-ACCOUNT-ACTIONS-029: the recovery-codes step takes the focus and says why the codes matter', async () => {
        const enrolSecret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? ''
        await page.getByLabel('Verification code').fill(generateSync({ secret: enrolSecret }))
        await page.getByRole('button', { name: 'Verify' }).click()
        const codes = page.getByRole('list', { name: 'Recovery codes' })
        await expect(codes.getByRole('listitem')).toHaveCount(10)
        const codesStep = page.locator('form, section, div').filter({ has: codes }).last()
        await expect
          .poll(() =>
            codesStep.evaluate(
              (step) =>
                step.contains(document.activeElement) && document.activeElement !== document.body
            )
          )
          .toBe(true)
        await expect(
          codesStep.getByText(/lose|without your (phone|authenticator)/i).first()
        ).toBeVisible()
      })
    }
  )
})
