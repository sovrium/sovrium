/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { chmod, readFile } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import {
  LOOPBACK_OPT_IN,
  NO_BROWSER,
  NO_REMOTE_SESSION,
  credentialsPathIn,
  makeHome,
  permissionBitsOf,
  removeHome,
  startCli,
  startOlderCloud,
  writeBrowserStub,
  writeCredentials,
} from './fixtures/cloud-cli'
import { cloudIntakeApp } from './fixtures/cloud-intake'
import type { BrowserStub, StoredCredentials } from './fixtures/cloud-cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for `sovrium login`
 *
 * Source story: docs/user-stories/as-developer/cli/commands/login.md
 * Wire contract: src/domain/models/api/auth/auth.ts (device code + API-key redemption)
 * Stub cloud: specs/cli/commands/fixtures/cloud-intake.ts
 *
 * The host is a REAL Sovrium app booted by the spec with `auth.apiKeys` and
 * `auth.deviceAuthorization` — the contract `US-AUTH-DEVICE-AUTHORIZATION`
 * already pins end to end. These specs pin the other side: what the command
 * prints, what it stores, where, with which permissions, and what it refuses.
 *
 * The person approving the code is the spec's `page`, signed in through the
 * `signUp` fixture; the CLI runs as a child process with its own `HOME`, so its
 * `~/.sovrium/credentials.json` is a temporary file, and with
 * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`, the switch that lets it reach a loopback
 * host over `http`.
 *
 * The device flow polls every 5 seconds. A criterion that waits for a poll
 * waits about one interval, never more.
 *
 * One-click sign-in (CLI-LOGIN-010 to 016): by default the command opens the browser
 * and waits for it on a listener of its own on 127.0.0.1. The browser it launches is a
 * `BROWSER` stub that records the page; the spec's signed-in `page` then plays that
 * browser — it reads and decides the request, then navigates to where the cloud sends
 * it. The code-flow criteria (001, 006, 007 and the regression) pin `BROWSER=none`, so
 * they test the code flow.
 */

const APPROVER = {
  name: 'Noor Haddad',
  email: 'noor.haddad@example.com',
  password: 'LanternOrchard5!',
} as const

/** A key and its id, minted in the browser by the signed-in user. */
interface MintedKey {
  readonly key: string
  readonly id: string
}

/** Origin of the server this test booted. */
const originOf = async (page: Page): Promise<string> => {
  await page.goto('/')
  return new URL(page.url()).origin
}

/** Mint an API key the ordinary way, as the signed-in user of `page`. */
const mintKey = async (page: Page, name: string): Promise<MintedKey> => {
  const response = await page.request.post('/api/auth/api-key/create', { data: { name } })
  expect(response.status()).toBe(200)
  return (await response.json()) as MintedKey
}

/** Status of an auth-gated read made with `apiKey` alone, from a context holding no cookie. */
const statusWithKey = async (origin: string, apiKey: string | undefined): Promise<number> => {
  const cli = await playwrightRequest.newContext({ baseURL: origin })
  try {
    const response = await cli.get('/api/tables/deployments/records', {
      headers: apiKey === undefined ? {} : { 'x-api-key': apiKey },
    })
    return response.status()
  } finally {
    await cli.dispose()
  }
}

const readCredentials = async (home: string): Promise<StoredCredentials> =>
  JSON.parse(await readFile(credentialsPathIn(home), 'utf8')) as StoredCredentials

const apiKeyIdsOf = async (executeQuery: ExecuteQueryFn, userId: string): Promise<string[]> => {
  const result = await executeQuery('SELECT id FROM auth.api_key WHERE reference_id = $1', [userId])
  return (result.rows as ReadonlyArray<{ readonly id: string }>).map((row) => row.id)
}

/** The environment of a code-flow CLI run: its own home, loopback reachable, no browser. */
const env = (home: string): Record<string, string> => ({
  HOME: home,
  ...LOOPBACK_OPT_IN,
  ...NO_BROWSER,
})

/**
 * The environment of a desktop session: a browser the CLI can launch (the
 * stub), and none of the signals that would make it fall back to a code — no
 * SSH session, no CI flag inherited from the harness.
 */
const desktopEnv = (home: string, browser: BrowserStub): Record<string, string> => ({
  HOME: home,
  ...LOOPBACK_OPT_IN,
  ...NO_REMOTE_SESSION,
  CI: '',
  ...browser.env,
})

/** The address a one-click request names for the CLI's listener. */
const LOOPBACK_CALLBACK_SHAPE = /^http:\/\/127\.0\.0\.1:\d{4,5}\/callback$/

/** The row the cloud keeps for a request, as far as these criteria read it. */
const deviceRequestOf = async (
  executeQuery: ExecuteQueryFn,
  userCode: string
): Promise<{ readonly redirect_uri: string | null } | undefined> =>
  (await executeQuery('SELECT redirect_uri FROM auth.device_code WHERE user_code = $1', [userCode]))
    .rows[0] as { readonly redirect_uri: string | null } | undefined

const countIssuedCodes = async (executeQuery: ExecuteQueryFn): Promise<number> =>
  (await executeQuery('SELECT COUNT(*)::int AS count FROM auth.device_code')).rows[0]
    ?.count as number

/** The code flow, as the approval page runs it: claim the code, then approve it. */
const approveOnCodePage = async (page: Page, userCode: string): Promise<void> => {
  const claim = await page.request.get(`/api/auth/device?user_code=${encodeURIComponent(userCode)}`)
  expect(claim.status()).toBe(200)
  const approve = await page.request.post('/api/auth/device/approve', { data: { userCode } })
  expect(approve.status()).toBe(200)
}

/** One click, as the approval page runs it: claim the request, then decide it. */
const decideInOneClick = async (
  page: Page,
  userCode: string,
  decision: 'approve' | 'deny'
): Promise<{ readonly redirectTo: string }> => {
  const claim = await page.request.get(`/api/auth/device?user_code=${encodeURIComponent(userCode)}`)
  expect(claim.status()).toBe(200)
  expect(((await claim.json()) as { readonly mode?: string }).mode).toBe('loopback')
  const decided = await page.request.post('/api/auth/device/decide', {
    data: { userCode, decision },
  })
  expect(decided.status()).toBe(200)
  return (await decided.json()) as { readonly redirectTo: string }
}

const approveInOneClick = (page: Page, userCode: string) =>
  decideInOneClick(page, userCode, 'approve')

const denyInOneClick = (page: Page, userCode: string) => decideInOneClick(page, userCode, 'deny')

/** The user code, read from the approval link the command prints. */
const USER_CODE_IN_LINK = /\/device\?user_code=([A-Z0-9]+)/

/** The line that asks to confirm the code, in two halves. */
const codeToConfirm = (userCode: string): RegExp =>
  new RegExp(`confirm the code ${userCode.slice(0, 4)}-${userCode.slice(4)}`)

test.describe('US-CLI-COMMANDS-LOGIN: sovrium login signs the CLI in with a browser-approved code and keeps an API key', () => {
  test(
    'CLI-LOGIN-001: sovrium login prints a code, keeps polling until the code is approved in the browser, stores an API key owner-only and names the signed-in user',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud with device sign-in, a person signed in to it in the
      // browser, and a machine where the CLI has never signed in
      await startServerWithSchema(cloudIntakeApp())
      const approver = await signUp(APPROVER)
      const host = await originOf(page)
      const home = await makeHome()
      try {
        // WHEN: the developer runs sovrium login against that cloud
        const login = startCli('login', ['--host', host], { env: env(home) })

        // THEN: it prints the approval link, carrying the code, and the code itself
        const [, userCode] = await login.waitForOutput(USER_CODE_IN_LINK)
        expect(userCode).toBeDefined()
        expect(login.output()).toContain(`${host}/device?user_code=${userCode}`)
        expect(login.output()).toMatch(codeToConfirm(userCode ?? ''))

        // AND: it polls the cloud while the code is still pending, and stores nothing yet
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  'SELECT last_polled_at FROM auth.device_code WHERE user_code = $1',
                  [userCode]
                )
              ).rows[0]?.last_polled_at ?? null,
            { timeout: 20_000 }
          )
          .not.toBeNull()
        expect(existsSync(credentialsPathIn(home))).toBe(false)

        // WHEN: the person claims and approves the code in the browser
        const claim = await page.request.get(
          `/api/auth/device?user_code=${encodeURIComponent(userCode ?? '')}`
        )
        expect(claim.status()).toBe(200)
        const approve = await page.request.post('/api/auth/device/approve', {
          data: { userCode },
        })
        expect(approve.status()).toBe(200)

        // THEN: the command finishes and names who it signed in as
        const run = await login.exited
        expect(run.exitCode).toBe(0)
        expect(run.stdout).toContain(`Signed in to ${host} as ${APPROVER.name}`)

        // AND: the sign-in is stored owner-only, with exactly the four documented keys
        expect(await permissionBitsOf(credentialsPathIn(home))).toBe(0o600)
        const stored = await readCredentials(home)
        expect(Object.keys(stored).sort()).toEqual(['apiKey', 'createdAt', 'host', 'keyId'])
        expect(stored.host).toBe(host)
        expect(Number.isNaN(Date.parse(stored.createdAt))).toBe(false)

        // AND: the stored key is the approver's only key, and it authenticates —
        // the same read without it is anonymous
        expect(await apiKeyIdsOf(executeQuery, approver.user.id)).toEqual([stored.keyId])
        expect(await statusWithKey(host, undefined)).toBe(401)
        expect(await statusWithKey(host, stored.apiKey)).toBe(200)

        // AND: the key itself was never printed
        expect(`${run.stdout}${run.stderr}`).not.toContain(stored.apiKey)
      } finally {
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-002: sovrium login --api-key stores a key the host accepts, and refuses one it rejects without writing anything',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: a signed-in user who minted two keys in the browser, then revoked one
      await startServerWithSchema(cloudIntakeApp())
      await signUp(APPROVER)
      const host = await originOf(page)
      const laptop = await mintKey(page, 'Laptop')
      const revoked = await mintKey(page, 'Old workstation')
      const deleted = await page.request.post('/api/auth/api-key/delete', {
        data: { keyId: revoked.id },
      })
      expect(deleted.status()).toBe(200)
      const home = await makeHome()
      try {
        // WHEN: the developer pastes the revoked key
        const refused = await captureCliCommand(
          'login',
          ['--host', host, '--api-key', revoked.key],
          {
            env: { HOME: home, ...LOOPBACK_OPT_IN },
          }
        )

        // THEN: the host's refusal ends the command, and nothing is stored
        expect(refused.exitCode).toBe(1)
        expect(`${refused.stdout}${refused.stderr}`).toMatch(/API key/)
        expect(existsSync(credentialsPathIn(home))).toBe(false)

        // WHEN: the developer pastes the key the host accepts
        const accepted = await captureCliCommand(
          'login',
          ['--host', host, '--api-key', laptop.key],
          { env: { HOME: home, ...LOOPBACK_OPT_IN } }
        )

        // THEN: it is checked, stored owner-only with its id, and the user named
        expect(accepted.exitCode).toBe(0)
        expect(accepted.stdout).toContain(`Signed in to ${host} as ${APPROVER.name}`)
        expect(await permissionBitsOf(credentialsPathIn(home))).toBe(0o600)
        const stored = await readCredentials(home)
        expect(stored.host).toBe(host)
        expect(stored.apiKey).toBe(laptop.key)
        expect(stored.keyId).toBe(laptop.id)
      } finally {
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-003: sovrium login --status prints the host, key id and sign-in date without any network call and never prints the key; with no sign-in it says how to sign in',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a machine signed in to the hosted cloud, and the network switched off
      const home = await makeHome()
      const signedOut = await makeHome()
      const stored: StoredCredentials = {
        host: 'https://cloud.sovrium.com',
        apiKey: 'ypKiPtGbNJyaFvmldrvDQxAFIEtPNjAxkYxkcPzymFlOnalmZylTGwJfmHMrlFvK',
        keyId: 'KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX',
        createdAt: '2026-10-08T09:15:00.000Z',
      }
      await writeCredentials(home, stored)
      try {
        // WHEN: the developer asks for the status
        const status = await captureCliCommand('login', ['--status'], {
          env: { HOME: home, SOVRIUM_DISABLE_NETWORK: '1' },
        })

        // THEN: it answers from the file alone — host, key id and date — never the key
        expect(status.exitCode).toBe(0)
        expect(status.stdout).toContain('https://cloud.sovrium.com')
        expect(status.stdout).toContain(stored.keyId)
        expect(status.stdout).toContain('2026-10-08')
        expect(`${status.stdout}${status.stderr}`).not.toContain(stored.apiKey)

        // WHEN: the same question is asked on a machine that never signed in
        const none = await captureCliCommand('login', ['--status'], {
          env: { HOME: signedOut, SOVRIUM_DISABLE_NETWORK: '1' },
        })

        // THEN: it says so, and how to sign in
        expect(none.exitCode).toBe(1)
        const output = `${none.stdout}${none.stderr}`
        expect(output).toContain('Not signed in')
        expect(output).toContain('sovrium login')
      } finally {
        await removeHome(home)
        await removeHome(signedOut)
      }
    }
  )

  test(
    'CLI-LOGIN-004: sovrium login --logout revokes the key on the host and deletes the stored sign-in',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a machine signed in with a key that currently authenticates
      await startServerWithSchema(cloudIntakeApp())
      const user = await signUp(APPROVER)
      const host = await originOf(page)
      const key = await mintKey(page, 'Laptop')
      const home = await makeHome()
      await writeCredentials(home, {
        host,
        apiKey: key.key,
        keyId: key.id,
        createdAt: new Date().toISOString(),
      })
      try {
        expect(await statusWithKey(host, key.key)).toBe(200)

        // WHEN: the developer signs out
        const run = await captureCliCommand('login', ['--logout'], {
          env: { HOME: home, ...LOOPBACK_OPT_IN },
        })

        // THEN: the host no longer knows the key, and the file is gone
        expect(run.exitCode).toBe(0)
        expect(run.stdout).toContain(`Signed out of ${host}`)
        expect(existsSync(credentialsPathIn(home))).toBe(false)
        expect(await apiKeyIdsOf(executeQuery, user.user.id)).toEqual([])
        expect(await statusWithKey(host, key.key)).toBe(401)
      } finally {
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-005: with SOVRIUM_DISABLE_NETWORK=1, sovrium login is refused before any request reaches the host',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a reachable cloud and a machine with the network switched off
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      try {
        // WHEN: the developer runs sovrium login
        const run = await captureCliCommand('login', ['--host', host], {
          env: { HOME: home, ...LOOPBACK_OPT_IN, SOVRIUM_DISABLE_NETWORK: '1' },
        })

        // THEN: it is refused, naming the variable, and no code was ever requested
        expect(run.exitCode).toBe(1)
        expect(`${run.stdout}${run.stderr}`).toContain('SOVRIUM_DISABLE_NETWORK')
        const codes = await executeQuery('SELECT COUNT(*)::int AS count FROM auth.device_code')
        expect(codes.rows[0]?.count).toBe(0)
        expect(existsSync(credentialsPathIn(home))).toBe(false)
      } finally {
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-006: a code denied in the browser ends sovrium login with exit 1, and nothing is stored',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a login waiting on its code, and a signed-in person who did not ask for it
      await startServerWithSchema(cloudIntakeApp())
      const user = await signUp(APPROVER)
      const host = await originOf(page)
      const home = await makeHome()
      try {
        const login = startCli('login', ['--host', host], { env: env(home) })
        const [, userCode] = await login.waitForOutput(USER_CODE_IN_LINK)

        // WHEN: the person claims the code and denies it
        const claim = await page.request.get(
          `/api/auth/device?user_code=${encodeURIComponent(userCode ?? '')}`
        )
        expect(claim.status()).toBe(200)
        const deny = await page.request.post('/api/auth/device/deny', { data: { userCode } })
        expect(deny.status()).toBe(200)

        // THEN: the command stops on its next poll, says it was denied, and stores nothing
        const run = await login.exited
        expect(run.exitCode).toBe(1)
        expect(`${run.stdout}${run.stderr}`).toMatch(/denied/i)
        expect(existsSync(credentialsPathIn(home))).toBe(false)
        expect(await apiKeyIdsOf(executeQuery, user.user.id)).toEqual([])
      } finally {
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-007: a code that expires before approval ends sovrium login with exit 1, and nothing is stored',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a login waiting on its code
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      try {
        const login = startCli('login', ['--host', host], { env: env(home) })
        const [, userCode] = await login.waitForOutput(USER_CODE_IN_LINK)

        // WHEN: its 30 minutes run out before anyone approves it (moved into the
        // past in the database rather than waited for)
        const expired = await executeQuery(
          "UPDATE auth.device_code SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_code = $1 RETURNING id",
          [userCode]
        )
        expect(expired.rows).toHaveLength(1)

        // THEN: the command stops on its next poll, says the code expired, and stores nothing
        const run = await login.exited
        expect(run.exitCode).toBe(1)
        expect(`${run.stdout}${run.stderr}`).toMatch(/expired/i)
        expect(existsSync(credentialsPathIn(home))).toBe(false)
      } finally {
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-008: a stored sign-in other users can read is refused, with the command that fixes it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a sign-in file left readable by every user of the machine
      const home = await makeHome()
      const path = await writeCredentials(
        home,
        {
          host: 'https://cloud.sovrium.com',
          apiKey: 'ypKiPtGbNJyaFvmldrvDQxAFIEtPNjAxkYxkcPzymFlOnalmZylTGwJfmHMrlFvK',
          keyId: 'KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX',
          createdAt: '2026-10-08T09:15:00.000Z',
        },
        0o644
      )
      try {
        // WHEN: the developer asks for the status
        const refused = await captureCliCommand('login', ['--status'], {
          env: { HOME: home, SOVRIUM_DISABLE_NETWORK: '1' },
        })

        // THEN: the file is refused, and the refusal names the fix
        expect(refused.exitCode).toBe(1)
        const output = `${refused.stdout}${refused.stderr}`
        expect(output).toContain(`chmod 600 ${path}`)
        expect(output).not.toContain('KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX')

        // WHEN: the developer applies it
        await chmod(path, 0o600)
        const accepted = await captureCliCommand('login', ['--status'], {
          env: { HOME: home, SOVRIUM_DISABLE_NETWORK: '1' },
        })

        // THEN: the same file is read — the mode was the only reason
        expect(accepted.exitCode).toBe(0)
        expect(accepted.stdout).toContain('KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX')
      } finally {
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-009: a plain http host on the public internet is refused before any request, because the key would travel in clear',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a machine that allows private outbound targets — which does not
      // cover a public host
      const home = await makeHome()
      try {
        // WHEN: the developer signs in to a public host over plain http
        const run = await captureCliCommand('login', ['--host', 'http://cloud.example.com'], {
          env: { HOME: home, ...LOOPBACK_OPT_IN },
        })

        // THEN: it is refused, asking for https, and nothing is stored
        expect(run.exitCode).toBe(1)
        expect(`${run.stdout}${run.stderr}`).toContain('https://')
        expect(existsSync(credentialsPathIn(home))).toBe(false)
      } finally {
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-010: sovrium login opens the browser, and one approval there returns to a listener on 127.0.0.1 and signs the CLI in, with no code to confirm',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud with device sign-in, a person signed in to it in the
      // browser, and a desktop machine whose browser the CLI can launch
      await startServerWithSchema(cloudIntakeApp())
      const approver = await signUp(APPROVER)
      const host = await originOf(page)
      const home = await makeHome()
      const browser = await writeBrowserStub(home)
      try {
        // WHEN: the developer runs sovrium login with no flag
        const login = startCli('login', ['--host', host], { env: desktopEnv(home, browser) })

        // THEN: the CLI opens the approval page on the cloud, and prints it too
        const opened = await browser.waitForOpenedUrl()
        const userCode = new URL(opened).searchParams.get('user_code') ?? ''
        expect(opened).toBe(`${host}/device?user_code=${userCode}`)
        await login.waitForOutput(new RegExp(`${host}/device\\?user_code=${userCode}`))

        // AND: it asked the cloud to send the browser back to its own listener on 127.0.0.1
        const requested = await deviceRequestOf(executeQuery, userCode)
        expect(requested?.redirect_uri).toMatch(LOOPBACK_CALLBACK_SHAPE)

        // AND: it asks nobody to confirm a code — the code shows only inside
        // the link, and once more as a quiet request reference in two halves
        expect(login.output()).not.toMatch(/confirm the code/i)
        expect(login.output()).toContain(`(request ${userCode.slice(0, 4)}-${userCode.slice(4)})`)
        expect(login.output().split(userCode).length - 1).toBe(1)

        // WHEN: the person, in that browser, sees the request and approves it in one click
        const decision = await approveInOneClick(page, userCode)

        // AND: the browser follows the cloud back to the CLI's listener
        const landing = await page.goto(decision.redirectTo)

        // THEN: the listener tells the person to return to the terminal, and
        // leaks the address it was reached on to no other site
        expect(landing?.status()).toBe(200)
        expect(landing?.headers()['referrer-policy']).toBe('no-referrer')
        await expect(page.getByText('return to your terminal')).toBeVisible()

        // AND: the command finishes signed in, as the person who approved
        const run = await login.exited
        expect(run.exitCode).toBe(0)
        expect(run.stdout).toContain(`Signed in to ${host} as ${APPROVER.name}`)

        // AND: the key it stored is the approver's only key, and it authenticates
        expect(await permissionBitsOf(credentialsPathIn(home))).toBe(0o600)
        const stored = await readCredentials(home)
        expect(stored.host).toBe(host)
        expect(await apiKeyIdsOf(executeQuery, approver.user.id)).toEqual([stored.keyId])
        expect(await statusWithKey(host, stored.apiKey)).toBe(200)
        expect(`${run.stdout}${run.stderr}`).not.toContain(stored.apiKey)

        // AND: the browser was launched exactly once
        expect(await browser.openedUrls()).toEqual([opened])
      } finally {
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-011: against a cloud that predates the loopback return, sovrium login says so in one line and signs in with a code instead',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud released before the loopback return — it ignores the
      // return address it does not know and never confirms one — and a desktop
      // machine whose browser the CLI can launch
      await startServerWithSchema(cloudIntakeApp())
      const approver = await signUp(APPROVER)
      const older = await startOlderCloud(await originOf(page))
      const home = await makeHome()
      const browser = await writeBrowserStub(home)
      try {
        // WHEN: the developer runs sovrium login against it
        const login = startCli('login', ['--host', older.origin], {
          env: desktopEnv(home, browser),
        })

        // THEN: the command says, in one line, that this cloud signs in with a code
        const [, userCode = ''] = await login.waitForOutput(USER_CODE_IN_LINK)
        await login.waitForOutput(/one-click/i)
        expect(
          login
            .output()
            .split('\n')
            .filter((line) => /one-click/i.test(line))
        ).toHaveLength(1)

        // AND: it falls back to the code flow on the code it was just issued —
        // the code printed to compare, the approval page opened in the browser
        expect(login.output()).toMatch(codeToConfirm(userCode))
        expect(await browser.waitForOpenedUrl()).toBe(
          `${older.origin}/device?user_code=${userCode}`
        )
        expect((await deviceRequestOf(executeQuery, userCode))?.redirect_uri).toBeNull()
        expect(await countIssuedCodes(executeQuery)).toBe(1)

        // WHEN: the person approves the code on the cloud's own page
        await approveOnCodePage(page, userCode)

        // THEN: the CLI, polling, is signed in as them
        const run = await login.exited
        expect(run.exitCode).toBe(0)
        expect(run.stdout).toContain(`Signed in to ${older.origin} as ${APPROVER.name}`)
        const stored = await readCredentials(home)
        expect(await apiKeyIdsOf(executeQuery, approver.user.id)).toEqual([stored.keyId])
      } finally {
        await older.close()
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-012: sovrium login --device signs in with a code, opens the approval page by itself, and asks the cloud for no return address; --open is accepted and changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud that supports the loopback return, and a desktop machine
      // whose browser the CLI can launch
      await startServerWithSchema(cloudIntakeApp())
      const approver = await signUp(APPROVER)
      const host = await originOf(page)
      const home = await makeHome()
      const browser = await writeBrowserStub(home)
      try {
        // WHEN: the developer asks for the code flow, with the old --open flag too
        const login = startCli('login', ['--host', host, '--device', '--open'], {
          env: desktopEnv(home, browser),
        })

        // THEN: it prints the link and the code to confirm, and opens the page
        // by itself — once, --open adding nothing
        const [, userCode = ''] = await login.waitForOutput(USER_CODE_IN_LINK)
        expect(login.output()).toMatch(codeToConfirm(userCode))
        expect(await browser.waitForOpenedUrl()).toBe(`${host}/device?user_code=${userCode}`)

        // AND: the request names no return address — nothing listens for one
        expect((await deviceRequestOf(executeQuery, userCode))?.redirect_uri).toBeNull()
        expect(login.output()).not.toMatch(/one-click/i)

        // WHEN: the person approves the code on the cloud's page
        await approveOnCodePage(page, userCode)

        // THEN: the CLI, polling, is signed in as them
        const run = await login.exited
        expect(run.exitCode).toBe(0)
        expect(run.stdout).toContain(`Signed in to ${host} as ${APPROVER.name}`)
        const stored = await readCredentials(home)
        expect(await apiKeyIdsOf(executeQuery, approver.user.id)).toEqual([stored.keyId])
        expect(await browser.openedUrls()).toHaveLength(1)
      } finally {
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-013: over SSH, sovrium login signs in with a code and launches no browser, even with one named in BROWSER',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud that supports the loopback return, and a shell reached
      // over SSH whose environment still names a browser command
      await startServerWithSchema(cloudIntakeApp())
      await signUp(APPROVER)
      const host = await originOf(page)
      const home = await makeHome()
      const browser = await writeBrowserStub(home)
      try {
        // WHEN: the developer runs sovrium login with no flag
        const login = startCli('login', ['--host', host], {
          env: {
            ...desktopEnv(home, browser),
            SSH_CONNECTION: '203.0.113.24 51544 198.51.100.7 22',
          },
        })

        // THEN: it signs in with a code — the browser of the person is on the
        // other end of the connection, where this machine's 127.0.0.1 is not
        const [, userCode = ''] = await login.waitForOutput(USER_CODE_IN_LINK)
        expect(login.output()).toMatch(codeToConfirm(userCode))
        expect((await deviceRequestOf(executeQuery, userCode))?.redirect_uri).toBeNull()

        // WHEN: the person approves the code from their own computer
        await approveOnCodePage(page, userCode)

        // THEN: the CLI is signed in, and it never launched a browser here
        const run = await login.exited
        expect(run.exitCode).toBe(0)
        expect(run.stdout).toContain(`Signed in to ${host} as ${APPROVER.name}`)
        expect(await browser.openedUrls()).toEqual([])
      } finally {
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-014: a one-click sign-in denied in the browser ends with exit 1 and nothing stored, and one whose code expires names sovrium login --device',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a one-click sign-in waiting in the browser of a person who did not ask for it
      await startServerWithSchema(cloudIntakeApp())
      const person = await signUp(APPROVER)
      const host = await originOf(page)
      const deniedHome = await makeHome()
      const expiredHome = await makeHome()
      try {
        const deniedBrowser = await writeBrowserStub(deniedHome)
        const denied = startCli('login', ['--host', host], {
          env: desktopEnv(deniedHome, deniedBrowser),
        })
        const deniedCode =
          new URL(await deniedBrowser.waitForOpenedUrl()).searchParams.get('user_code') ?? ''

        // WHEN: the person denies it, and the browser follows the cloud back to the listener
        const decision = await denyInOneClick(page, deniedCode)
        const landing = await page.goto(decision.redirectTo)

        // THEN: the listener says the sign-in was denied, and the command
        // stops with exit 1, says so, and stores nothing
        expect(landing?.status()).toBe(200)
        await expect(page.getByText('denied', { exact: false })).toBeVisible()
        const deniedRun = await denied.exited
        expect(deniedRun.exitCode).toBe(1)
        expect(`${deniedRun.stdout}${deniedRun.stderr}`).toMatch(/denied/i)
        expect(existsSync(credentialsPathIn(deniedHome))).toBe(false)
        expect(await apiKeyIdsOf(executeQuery, person.user.id)).toEqual([])

        // GIVEN: another one-click sign-in whose browser never comes back — a
        // browser that cannot reach this machine's 127.0.0.1
        const expiredBrowser = await writeBrowserStub(expiredHome)
        const expiring = startCli('login', ['--host', host], {
          env: desktopEnv(expiredHome, expiredBrowser),
        })
        const expiringCode =
          new URL(await expiredBrowser.waitForOpenedUrl()).searchParams.get('user_code') ?? ''

        // WHEN: its time runs out (moved into the past in the database rather than waited for)
        const expired = await executeQuery(
          "UPDATE auth.device_code SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_code = $1 RETURNING id",
          [expiringCode]
        )
        expect(expired.rows).toHaveLength(1)

        // THEN: the command stops with exit 1, stores nothing, and names the
        // code flow as the way to sign in from here
        const expiredRun = await expiring.exited
        expect(expiredRun.exitCode).toBe(1)
        const output = `${expiredRun.stdout}${expiredRun.stderr}`
        expect(output).toMatch(/expired/i)
        expect(output).toContain('sovrium login --device')
        expect(existsSync(credentialsPathIn(expiredHome))).toBe(false)
      } finally {
        await removeHome(deniedHome)
        await removeHome(expiredHome)
      }
    }
  )

  test(
    'CLI-LOGIN-015: the one-click listener answers on 127.0.0.1 only, and only GET /callback: any other path or method answers 404',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a one-click sign-in waiting on its listener
      await startServerWithSchema(cloudIntakeApp())
      await signUp(APPROVER)
      const host = await originOf(page)
      const home = await makeHome()
      const browser = await writeBrowserStub(home)
      const probe = await playwrightRequest.newContext()
      try {
        const login = startCli('login', ['--host', host], { env: desktopEnv(home, browser) })
        const userCode =
          new URL(await browser.waitForOpenedUrl()).searchParams.get('user_code') ?? ''
        const callback = new URL(
          String((await deviceRequestOf(executeQuery, userCode))?.redirect_uri)
        )

        // THEN: the listener is bound to the IPv4 loopback address, on an
        // unprivileged port
        expect(callback.hostname).toBe('127.0.0.1')
        expect(Number(callback.port)).toBeGreaterThanOrEqual(1024)

        // WHEN: anything on this machine probes the listener on other paths and methods
        const listener = `http://127.0.0.1:${callback.port}`
        const statuses = [
          (await probe.get(`${listener}/`)).status(),
          (await probe.get(`${listener}/callback/extra`)).status(),
          (await probe.get(`${listener}/favicon.ico`)).status(),
          (await probe.post(`${listener}/callback`, { data: { code: 'x' } })).status(),
          (await probe.fetch(`${listener}/callback`, { method: 'PUT' })).status(),
        ]

        // THEN: every one is answered 404, and the sign-in is still waiting
        expect(statuses).toEqual([404, 404, 404, 404, 404])
        expect(existsSync(credentialsPathIn(home))).toBe(false)

        // AND: from any address other than loopback, nothing answers at all
        const external = Object.values(networkInterfaces())
          .flat()
          .find((address) => address?.family === 'IPv4' && !address.internal)?.address
        if (external !== undefined) {
          await expect(
            probe.get(`http://${external}:${callback.port}/callback`, { timeout: 3000 })
          ).rejects.toThrow()
        }

        // WHEN: the person approves, and the browser lands on GET /callback
        const decision = await approveInOneClick(page, userCode)
        const landing = await page.goto(decision.redirectTo)

        // THEN: that one route answers, and the sign-in completes (positive
        // control: the 404s above were not a listener that answers nothing)
        expect(landing?.status()).toBe(200)
        expect((await login.exited).exitCode).toBe(0)
      } finally {
        await probe.dispose()
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-016: a key in SOVRIUM_API_KEY takes precedence over the stored sign-in: --status names the variable as its source, and --logout refuses it without revoking or deleting anything',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a machine signed in to the hosted cloud through the file, and a
      // CI job on it that sets a key of its own for a self-hosted cloud
      await startServerWithSchema(cloudIntakeApp())
      const user = await signUp(APPROVER)
      const host = await originOf(page)
      const ciKey = await mintKey(page, 'CI deploys')
      const home = await makeHome()
      const fileSignIn: StoredCredentials = {
        host: 'https://cloud.sovrium.com',
        apiKey: 'ypKiPtGbNJyaFvmldrvDQxAFIEtPNjAxkYxkcPzymFlOnalmZylTGwJfmHMrlFvK',
        keyId: 'KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX',
        createdAt: '2026-10-08T09:15:00.000Z',
      }
      await writeCredentials(home, fileSignIn)
      const ciEnv = { ...env(home), SOVRIUM_API_KEY: ciKey.key, SOVRIUM_HOST: host }
      try {
        // WHEN: the job asks for the status, with the network off
        const status = await captureCliCommand('login', ['--status'], {
          env: { ...ciEnv, SOVRIUM_DISABLE_NETWORK: '1' },
        })

        // THEN: it names the variable as the source of the key in use and the
        // cloud it targets — not the file — and never prints either key
        expect(status.exitCode).toBe(0)
        const output = `${status.stdout}${status.stderr}`
        expect(output).toContain('SOVRIUM_API_KEY')
        expect(output).toContain(host)
        expect(output).not.toContain(fileSignIn.keyId)
        expect(output).not.toContain(ciKey.key)
        expect(output).not.toContain(fileSignIn.apiKey)

        // WHEN: the job tries to sign out
        const logout = await captureCliCommand('login', ['--logout'], { env: ciEnv })

        // THEN: it is refused, naming the variable to unset
        expect(logout.exitCode).toBe(1)
        expect(`${logout.stdout}${logout.stderr}`).toContain('SOVRIUM_API_KEY')

        // AND: the key in the variable still authenticates, the approver still
        // holds it, and the stored sign-in is untouched
        expect(await statusWithKey(host, ciKey.key)).toBe(200)
        expect(await apiKeyIdsOf(executeQuery, user.user.id)).toEqual([ciKey.id])
        expect(await readCredentials(home)).toEqual(fileSignIn)

        // WHEN: the variable is gone (the positive control)
        const fromFile = await captureCliCommand('login', ['--status'], {
          env: { HOME: home, SOVRIUM_DISABLE_NETWORK: '1' },
        })

        // THEN: the stored sign-in is what --status reports again
        expect(fromFile.exitCode).toBe(0)
        expect(fromFile.stdout).toContain(fileSignIn.keyId)
      } finally {
        await removeHome(home)
      }
    }
  )

  test(
    'CLI-LOGIN-017: the code to confirm is printed in two halves, as the approval page shows it, and the link keeps it whole',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a cloud with device sign-in, and a machine with no browser of its own
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      try {
        // WHEN: the developer runs sovrium login against it
        const login = startCli('login', ['--host', host], { env: env(home) })

        // THEN: the code to compare has its dash, and the link opens the same request
        const [, userCode = ''] = await login.waitForOutput(USER_CODE_IN_LINK)
        const halves = `${userCode.slice(0, 4)}-${userCode.slice(4)}`
        await login.waitForOutput(new RegExp(`confirm the code ${halves}`))
        expect(login.output()).toContain(`${host}/device?user_code=${userCode}`)
        login.kill()
        await login.exited
      } finally {
        await removeHome(home)
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 17 @spec tests — one-click and code sign-in, paste, status, logout and every refusal
  // ============================================================================

  test(
    'CLI-LOGIN-REGRESSION: a developer signs the CLI in, checks it, and signs out, and every refusal holds',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      await startServerWithSchema(cloudIntakeApp())
      const approver = await signUp(APPROVER)
      const host = await originOf(page)
      const homes = await Promise.all(Array.from({ length: 12 }, () => makeHome()))
      const [
        deviceHome,
        pasteHome,
        refusalHome,
        statusHome,
        oneClick,
        older,
        device,
        ssh,
        denied,
        expired,
        listening,
        ci,
      ] = homes as [
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
      ]
      const codeIn = async (browser: BrowserStub): Promise<string> =>
        new URL(await browser.waitForOpenedUrl()).searchParams.get('user_code') ?? ''
      const countCodes = async (): Promise<number> =>
        (await executeQuery('SELECT COUNT(*)::int AS count FROM auth.device_code')).rows[0]
          ?.count as number
      const awaitCode = async (login: ReturnType<typeof startCli>): Promise<string> => {
        const [, userCode] = await login.waitForOutput(USER_CODE_IN_LINK)
        return userCode ?? ''
      }
      try {
        await test.step('CLI-LOGIN-001: Sign in with a code approved in the browser', async () => {
          const login = startCli('login', ['--host', host], { env: env(deviceHome) })
          const userCode = await awaitCode(login)
          expect(login.output()).toContain(`${host}/device?user_code=${userCode}`)
          await expect
            .poll(
              async () =>
                (
                  await executeQuery(
                    'SELECT last_polled_at FROM auth.device_code WHERE user_code = $1',
                    [userCode]
                  )
                ).rows[0]?.last_polled_at ?? null,
              { timeout: 20_000 }
            )
            .not.toBeNull()
          expect(existsSync(credentialsPathIn(deviceHome))).toBe(false)
          await page.request.get(`/api/auth/device?user_code=${encodeURIComponent(userCode)}`)
          const approve = await page.request.post('/api/auth/device/approve', {
            data: { userCode },
          })
          expect(approve.status()).toBe(200)
          const run = await login.exited
          expect(run.exitCode).toBe(0)
          expect(run.stdout).toContain(`Signed in to ${host} as ${APPROVER.name}`)
          expect(await permissionBitsOf(credentialsPathIn(deviceHome))).toBe(0o600)
          const stored = await readCredentials(deviceHome)
          expect(stored.host).toBe(host)
          expect(await apiKeyIdsOf(executeQuery, approver.user.id)).toEqual([stored.keyId])
          expect(await statusWithKey(host, stored.apiKey)).toBe(200)
          expect(`${run.stdout}${run.stderr}`).not.toContain(stored.apiKey)
        })

        const laptop = await mintKey(page, 'Laptop')

        await test.step('CLI-LOGIN-002: Paste a key the host accepts, refuse one it rejects', async () => {
          const revoked = await mintKey(page, 'Old workstation')
          await page.request.post('/api/auth/api-key/delete', { data: { keyId: revoked.id } })
          const refused = await captureCliCommand(
            'login',
            ['--host', host, '--api-key', revoked.key],
            { env: env(pasteHome) }
          )
          expect(refused.exitCode).toBe(1)
          expect(`${refused.stdout}${refused.stderr}`).toMatch(/API key/)
          expect(existsSync(credentialsPathIn(pasteHome))).toBe(false)
          const accepted = await captureCliCommand(
            'login',
            ['--host', host, '--api-key', laptop.key],
            { env: env(pasteHome) }
          )
          expect(accepted.exitCode).toBe(0)
          expect(accepted.stdout).toContain(`Signed in to ${host} as ${APPROVER.name}`)
          expect((await readCredentials(pasteHome)).keyId).toBe(laptop.id)
        })

        await test.step('CLI-LOGIN-003: Print the stored sign-in offline, never the key', async () => {
          const stored = await readCredentials(pasteHome)
          const status = await captureCliCommand('login', ['--status'], {
            env: { HOME: pasteHome, SOVRIUM_DISABLE_NETWORK: '1' },
          })
          expect(status.exitCode).toBe(0)
          expect(status.stdout).toContain(host)
          expect(status.stdout).toContain(stored.keyId)
          expect(`${status.stdout}${status.stderr}`).not.toContain(stored.apiKey)
          const none = await captureCliCommand('login', ['--status'], {
            env: { HOME: statusHome, SOVRIUM_DISABLE_NETWORK: '1' },
          })
          expect(none.exitCode).toBe(1)
          expect(`${none.stdout}${none.stderr}`).toContain('Not signed in')
        })

        await test.step('CLI-LOGIN-004: Sign out, revoking the key on the host', async () => {
          expect(await statusWithKey(host, laptop.key)).toBe(200)
          const out = await captureCliCommand('login', ['--logout'], { env: env(pasteHome) })
          expect(out.exitCode).toBe(0)
          expect(out.stdout).toContain(`Signed out of ${host}`)
          expect(existsSync(credentialsPathIn(pasteHome))).toBe(false)
          expect(await statusWithKey(host, laptop.key)).toBe(401)
        })

        await test.step('CLI-LOGIN-005: Refuse before any request when the network is off', async () => {
          const before = await countCodes()
          const offline = await captureCliCommand('login', ['--host', host], {
            env: { ...env(refusalHome), SOVRIUM_DISABLE_NETWORK: '1' },
          })
          expect(offline.exitCode).toBe(1)
          expect(`${offline.stdout}${offline.stderr}`).toContain('SOVRIUM_DISABLE_NETWORK')
          expect(await countCodes()).toBe(before)
        })

        await test.step('CLI-LOGIN-006: Stop on a denied code and store nothing', async () => {
          const keysBefore = await apiKeyIdsOf(executeQuery, approver.user.id)
          const login = startCli('login', ['--host', host], { env: env(refusalHome) })
          const userCode = await awaitCode(login)
          await page.request.get(`/api/auth/device?user_code=${encodeURIComponent(userCode)}`)
          await page.request.post('/api/auth/device/deny', { data: { userCode } })
          const run = await login.exited
          expect(run.exitCode).toBe(1)
          expect(`${run.stdout}${run.stderr}`).toMatch(/denied/i)
          expect(existsSync(credentialsPathIn(refusalHome))).toBe(false)
          expect(await apiKeyIdsOf(executeQuery, approver.user.id)).toEqual(keysBefore)
        })

        await test.step('CLI-LOGIN-007: Stop on an expired code and store nothing', async () => {
          const login = startCli('login', ['--host', host], { env: env(refusalHome) })
          const userCode = await awaitCode(login)
          await executeQuery(
            "UPDATE auth.device_code SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_code = $1",
            [userCode]
          )
          const run = await login.exited
          expect(run.exitCode).toBe(1)
          expect(`${run.stdout}${run.stderr}`).toMatch(/expired/i)
          expect(existsSync(credentialsPathIn(refusalHome))).toBe(false)
        })

        await test.step('CLI-LOGIN-008: Refuse a sign-in file others can read', async () => {
          const path = credentialsPathIn(deviceHome)
          await chmod(path, 0o644)
          const refused = await captureCliCommand('login', ['--status'], {
            env: { HOME: deviceHome, SOVRIUM_DISABLE_NETWORK: '1' },
          })
          expect(refused.exitCode).toBe(1)
          expect(`${refused.stdout}${refused.stderr}`).toContain(`chmod 600 ${path}`)
          await chmod(path, 0o600)
          const accepted = await captureCliCommand('login', ['--status'], {
            env: { HOME: deviceHome, SOVRIUM_DISABLE_NETWORK: '1' },
          })
          expect(accepted.exitCode).toBe(0)
        })

        await test.step('CLI-LOGIN-009: Refuse plain http to a public host', async () => {
          const run = await captureCliCommand('login', ['--host', 'http://cloud.example.com'], {
            env: env(statusHome),
          })
          expect(run.exitCode).toBe(1)
          expect(`${run.stdout}${run.stderr}`).toContain('https://')
          expect(existsSync(credentialsPathIn(statusHome))).toBe(false)
        })

        // ── One click, an older cloud, the code flow on request (fresh lookup window, lookups 1-3)
        {
          await startServerWithSchema(cloudIntakeApp(), { freshDatabase: true })
          const approver = await signUp(APPROVER)
          const host = await originOf(page)

          await test.step('CLI-LOGIN-010: one approval in the browser returns to 127.0.0.1 and signs in', async () => {
            const browser = await writeBrowserStub(oneClick)
            const login = startCli('login', ['--host', host], {
              env: desktopEnv(oneClick, browser),
            })
            const userCode = await codeIn(browser)
            expect((await deviceRequestOf(executeQuery, userCode))?.redirect_uri).toMatch(
              LOOPBACK_CALLBACK_SHAPE
            )
            await login.waitForOutput(new RegExp(`${host}/device\\?user_code=${userCode}`))
            expect(login.output()).not.toMatch(/confirm the code/i)
            const landing = await page.goto((await approveInOneClick(page, userCode)).redirectTo)
            expect(landing?.headers()['referrer-policy']).toBe('no-referrer')
            const run = await login.exited
            expect(run.exitCode).toBe(0)
            expect(run.stdout).toContain(`Signed in to ${host} as ${APPROVER.name}`)
            const stored = await readCredentials(oneClick)
            expect(await apiKeyIdsOf(executeQuery, approver.user.id)).toEqual([stored.keyId])
          })

          await test.step('CLI-LOGIN-011: an older cloud is said so in one line, then a code is used', async () => {
            const cloud = await startOlderCloud(host)
            try {
              const browser = await writeBrowserStub(older)
              const login = startCli('login', ['--host', cloud.origin], {
                env: desktopEnv(older, browser),
              })
              const [, userCode = ''] = await login.waitForOutput(USER_CODE_IN_LINK)
              await login.waitForOutput(/one-click/i)
              expect(login.output()).toMatch(codeToConfirm(userCode))
              expect((await deviceRequestOf(executeQuery, userCode))?.redirect_uri).toBeNull()
              await approveOnCodePage(page, userCode)
              expect((await login.exited).exitCode).toBe(0)
            } finally {
              await cloud.close()
            }
          })

          await test.step('CLI-LOGIN-012: --device signs in with a code and opens the page by itself; --open adds nothing', async () => {
            const browser = await writeBrowserStub(device)
            const login = startCli('login', ['--host', host, '--device', '--open'], {
              env: desktopEnv(device, browser),
            })
            const [, userCode = ''] = await login.waitForOutput(USER_CODE_IN_LINK)
            expect(await browser.waitForOpenedUrl()).toBe(`${host}/device?user_code=${userCode}`)
            expect((await deviceRequestOf(executeQuery, userCode))?.redirect_uri).toBeNull()
            await approveOnCodePage(page, userCode)
            expect((await login.exited).exitCode).toBe(0)
            expect(await browser.openedUrls()).toHaveLength(1)
          })
        }

        // ── SSH, a denial, an expiry, the listener's surface (fresh lookup window)
        {
          await startServerWithSchema(cloudIntakeApp(), { freshDatabase: true })
          await signUp(APPROVER)
          const host = await originOf(page)

          await test.step('CLI-LOGIN-013: over SSH a code is used and no browser is launched', async () => {
            const browser = await writeBrowserStub(ssh)
            const login = startCli('login', ['--host', host], {
              env: {
                ...desktopEnv(ssh, browser),
                SSH_CONNECTION: '203.0.113.24 51544 198.51.100.7 22',
              },
            })
            const [, userCode = ''] = await login.waitForOutput(USER_CODE_IN_LINK)
            await approveOnCodePage(page, userCode)
            expect((await login.exited).exitCode).toBe(0)
            expect(await browser.openedUrls()).toEqual([])
          })

          await test.step('CLI-LOGIN-017: the code to confirm is printed in two halves', async () => {
            const home = await makeHome()
            try {
              const login = startCli('login', ['--host', host], { env: env(home) })
              const [, userCode = ''] = await login.waitForOutput(USER_CODE_IN_LINK)
              await login.waitForOutput(codeToConfirm(userCode))
              expect(login.output()).toContain(`${host}/device?user_code=${userCode}`)
              login.kill()
              await login.exited
            } finally {
              await removeHome(home)
            }
          })

          await test.step('CLI-LOGIN-014: a denial and an expiry end with exit 1, the expiry naming --device', async () => {
            const deniedBrowser = await writeBrowserStub(denied)
            const refused = startCli('login', ['--host', host], {
              env: desktopEnv(denied, deniedBrowser),
            })
            await page.goto((await denyInOneClick(page, await codeIn(deniedBrowser))).redirectTo)
            const deniedRun = await refused.exited
            expect(deniedRun.exitCode).toBe(1)
            expect(`${deniedRun.stdout}${deniedRun.stderr}`).toMatch(/denied/i)
            expect(existsSync(credentialsPathIn(denied))).toBe(false)

            const expiringBrowser = await writeBrowserStub(expired)
            const expiring = startCli('login', ['--host', host], {
              env: desktopEnv(expired, expiringBrowser),
            })
            await executeQuery(
              "UPDATE auth.device_code SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_code = $1",
              [await codeIn(expiringBrowser)]
            )
            const expiredRun = await expiring.exited
            expect(expiredRun.exitCode).toBe(1)
            expect(`${expiredRun.stdout}${expiredRun.stderr}`).toContain('sovrium login --device')
          })

          await test.step('CLI-LOGIN-015: the listener answers only GET /callback, on 127.0.0.1', async () => {
            const browser = await writeBrowserStub(listening)
            const login = startCli('login', ['--host', host], {
              env: desktopEnv(listening, browser),
            })
            const userCode = await codeIn(browser)
            const callback = new URL(
              String((await deviceRequestOf(executeQuery, userCode))?.redirect_uri)
            )
            expect(callback.hostname).toBe('127.0.0.1')
            const probe = await playwrightRequest.newContext()
            try {
              const listener = `http://127.0.0.1:${callback.port}`
              expect((await probe.get(`${listener}/`)).status()).toBe(404)
              expect((await probe.post(`${listener}/callback`, { data: {} })).status()).toBe(404)
            } finally {
              await probe.dispose()
            }
            await page.goto((await approveInOneClick(page, userCode)).redirectTo)
            expect((await login.exited).exitCode).toBe(0)
          })

          await test.step('CLI-LOGIN-REGRESSION-2: a key in SOVRIUM_API_KEY wins over the stored sign-in, and --logout refuses it — CLI-LOGIN-016: --status names the variable as its source', async () => {
            const key = await mintKey(page, 'CI deploys')
            await writeCredentials(ci, {
              host: 'https://cloud.sovrium.com',
              apiKey: 'ypKiPtGbNJyaFvmldrvDQxAFIEtPNjAxkYxkcPzymFlOnalmZylTGwJfmHMrlFvK',
              keyId: 'KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX',
              createdAt: '2026-10-08T09:15:00.000Z',
            })
            const ciEnv = { ...env(ci), SOVRIUM_API_KEY: key.key, SOVRIUM_HOST: host }
            const status = await captureCliCommand('login', ['--status'], {
              env: { ...ciEnv, SOVRIUM_DISABLE_NETWORK: '1' },
            })
            expect(status.exitCode).toBe(0)
            expect(`${status.stdout}${status.stderr}`).toContain('SOVRIUM_API_KEY')
            expect(`${status.stdout}${status.stderr}`).not.toContain(key.key)
            const logout = await captureCliCommand('login', ['--logout'], { env: ciEnv })
            expect(logout.exitCode).toBe(1)
            expect(await statusWithKey(host, key.key)).toBe(200)
            expect(existsSync(credentialsPathIn(ci))).toBe(true)
          })
        }
      } finally {
        await Promise.all(homes.map(removeHome))
      }
    }
  )
})
