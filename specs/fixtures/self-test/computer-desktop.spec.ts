/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { realpathSync, statSync } from 'node:fs'
import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/computer-desktop'
import type { APIRequestContext, PlaywrightWorkerArgs } from '@playwright/test'

/**
 * Harness self-test for `startDesktopEngine`.
 *
 * Source: specs/fixtures/computer-desktop.ts (pure half: computer-desktop-core.ts,
 * unit-tested by computer-desktop-core.test.ts)
 *
 * Not a product spec: it proves the fixture gives a spec what it promises (ADR-115 D4).
 * Each clause guards one way the fixture could pass while proving nothing:
 *
 * - the engine boots under the desktop marker with the fixture holding its stdio,
 *   and `hello` written at spawn does not stop it from serving;
 * - the recorder seam directory is the test's own and starts with no call, so a
 *   later "no call was made" is not read off another test's file;
 * - closing stdin is the desktop disappearing: the engine exits 0
 *   (`SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE=1`), so a spec of "the desktop went away"
 *   measures the engine, not a fixture kill;
 * - a spec env that would move the engine off loopback is refused, so neither the
 *   fake nor the recorder seam can be pointed at a deployment;
 * - a desktop engine and a server started in the same test, in either order, each keep
 *   their own database: once a server runs, the test's `executeQuery` and the auth
 *   helpers reach the server's, never the desktop engine's (otherwise a later default
 *   server's `createAuthenticatedAdmin` would write the role into the desktop engine's
 *   file); before any server, `executeQuery` reads the desktop engine's;
 * - folder bindings are real folders of the test's own, sent as `grants` right after
 *   `hello` and again on each change, with real paths, so a later spec of a file
 *   operation reads and writes where the engine was told to, and the engine still
 *   serves after hearing them;
 * - `project: true` names a project folder of the test's own to the engine as
 *   the shell does, so a grant inside it reaches the engine and is dropped there
 *   (read off the engine's own warning, not off the fixture), and a spec of that
 *   refusal measures the engine's check rather than a folder nobody named;
 * - nothing was put on the fake's clipboard by an engine that sent no
 *   `clipboard` request, so `copied()` is read off requests, never assumed.
 *
 * One regression test and no `@spec`, like the other harness self-tests here.
 */

const APP = { name: 'computer-desktop-self-test' }

/** An app the auth helpers can sign up on. */
const AUTH_APP = {
  name: 'computer-desktop-self-test',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
}

/** The role the server holding `request`'s session gives its user, read off the server. */
const serverRole = async (request: APIRequestContext): Promise<unknown> => {
  const session = await request.get('/api/auth/get-session')
  expect(session.ok()).toBe(true)
  const body = (await session.json()) as { readonly user?: { readonly role?: unknown } } | null
  return body?.user?.role
}

/** Whether `email` can sign in on the desktop engine at `url`. */
const signsInOn = async (
  playwright: PlaywrightWorkerArgs['playwright'],
  url: string,
  email: string
): Promise<boolean> => {
  const api = await playwright.request.newContext({
    baseURL: url,
    extraHTTPHeaders: { Origin: url },
  })
  try {
    const signedIn = await api.post('/api/auth/sign-in/email', {
      data: { email, password: 'TestPassword123!' },
    })
    return signedIn.ok()
  } finally {
    await api.dispose()
  }
}

test.describe('Harness self-test: the desktop app played on the engine stdio', () => {
  test(
    'HARNESS-COMPUTER-DESKTOP-REGRESSION: the engine boots under the desktop marker, hears hello, stops when the desktop goes away, and keeps its database apart from a server started in either order',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({
      startDesktopEngine,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      request,
      playwright,
    }) => {
      await test.step('a spec env that leaves loopback is refused before anything starts', async () => {
        await expect(
          startDesktopEngine(APP, { env: { SOVRIUM_BIND_HOST: '0.0.0.0' } })
        ).rejects.toThrow(/loopback only/)
        await expect(
          startDesktopEngine(APP, { env: { BASE_URL: 'https://app.example.com' } })
        ).rejects.toThrow(/loopback only/)
      })

      const desktop = await startDesktopEngine(APP, { folders: ['invoices'] })

      await test.step('the engine serves with hello already written on its stdin', async () => {
        const health = await request.get(`${desktop.url}/api/health`)
        expect(health.ok()).toBe(true)
        expect(desktop.key).toMatch(/^[0-9a-f]{64}$/)
      })

      await test.step('the recorder seam is the test’s own and holds no call yet', async () => {
        expect(desktop.hostDir).toContain('sovrium-computer-host-')
        expect(await desktop.hostCalls()).toEqual([])
        expect(await desktop.holds()).toEqual([])
      })

      await test.step('a bound folder is a real, empty folder of the test, sent after hello', async () => {
        const invoices = desktop.folderPath('invoices')
        expect(statSync(invoices).isDirectory()).toBe(true)
        expect(realpathSync(invoices)).toBe(invoices)
        expect(desktop.grants()).toEqual([{ name: 'invoices', path: invoices }])
        const written = await desktop.putFile('invoices', '2026/acme.pdf', '%PDF-1.7')
        expect(written.startsWith(invoices)).toBe(true)
        expect((await desktop.readFile('invoices', '2026/acme.pdf'))?.toString()).toBe('%PDF-1.7')
        expect(await desktop.readFile('invoices', 'missing.pdf')).toBeUndefined()
        expect(() => desktop.folderPath('scans')).toThrow(/No folder is bound/)
      })

      await test.step('binding and revoking while the engine runs resends the whole set', async () => {
        const scans = await desktop.bindFolder('scans')
        expect(desktop.grants().map((grant) => grant.name)).toEqual(['invoices', 'scans'])
        expect(scans.path).not.toBe(desktop.folderPath('invoices'))
        desktop.unbindFolder('invoices')
        expect(desktop.grants()).toEqual([scans])
        await expect(desktop.bindFolder('Not A Name')).rejects.toThrow(/folder name/)
        const health = await request.get(`${desktop.url}/api/health`)
        expect(health.ok()).toBe(true)
        expect(desktop.opened()).toEqual([])
        expect(desktop.copied()).toEqual([])
      })

      await test.step('no frame reached the fake unkeyed or before hello', async () => {
        expect(desktop.unkeyedLines()).toEqual([])
        expect(desktop.violations().filter((v) => v.rule === 'frame-before-hello')).toEqual([])
      })

      await test.step('closing stdin stops the engine cleanly', async () => {
        expect(await desktop.disappear()).toBe(0)
      })

      await test.step('a project folder is named to the engine, which drops a grant inside it', async () => {
        expect(desktop.projectDir).toBeUndefined()
        await expect(desktop.bindProjectFolder('scans')).rejects.toThrow(/project: true/)
        await expect(
          startDesktopEngine(APP, { env: { SOVRIUM_PROJECT_DIR: '/tmp/elsewhere' } })
        ).rejects.toThrow(/SOVRIUM_PROJECT_DIR/)

        const inProject = await startDesktopEngine(APP, { project: true, folders: ['invoices'] })
        const projectDir = inProject.projectDir ?? ''
        expect(projectDir).toContain('sovrium-computer-project-')
        expect(realpathSync(projectDir)).toBe(projectDir)
        const inside = await inProject.bindProjectFolder('scans', 'incoming')
        expect(inside.path).toBe(`${projectDir}/incoming`)
        expect(statSync(inside.path).isDirectory()).toBe(true)
        expect(inProject.grants().map((grant) => grant.name)).toEqual(['invoices', 'scans'])
        await expect
          .poll(() => inProject.stderr(), { timeout: 10_000 })
          .toContain(
            'the folder "scans" granted in the desktop app was not bound: it holds or sits ' +
              "inside the app's project folder"
          )
        expect(inProject.stderr()).not.toContain('the folder "invoices" granted')
        const health = await request.get(`${inProject.url}/api/health`)
        expect(health.ok()).toBe(true)
        expect(inProject.violations()).toEqual([])
        expect(await inProject.disappear()).toBe(0)
      })

      const roleOnServer = async (userId: string): Promise<unknown> => {
        const row = await executeQuery('SELECT role FROM auth.user WHERE id = $1', [userId])
        return row.rows[0]?.role
      }

      // Desktop first: the desktop engine is up before the server boots
      const first = await startDesktopEngine(AUTH_APP)

      await test.step('desktop only: executeQuery reads the desktop engine database, lent to the test', async () => {
        // `auth_user` is the SQLite name: on PostgreSQL the table is `auth.user`
        const row = await executeQuery('SELECT COUNT(*) AS n FROM auth_user')
        expect(Number(row.rows[0]?.n)).toBe(0)
      })

      await startServerWithSchema(AUTH_APP)

      const owner =
        await test.step('desktop first: the first admin on the server is an admin on the server', async () => {
          const created = await createAuthenticatedAdmin({ email: 'owner@example.com' })
          expect(await serverRole(request)).toBe('admin')
          expect(await roleOnServer(created.user.id)).toBe('admin')
          expect(await signsInOn(playwright, first.url, created.user.email)).toBe(false)
          return created
        })

      // Server first: a second desktop engine boots while the server runs
      const second = await startDesktopEngine(AUTH_APP)

      await test.step('server first: executeQuery still reads the server database', async () => {
        expect(await roleOnServer(owner.user.id)).toBe('admin')
      })

      await test.step('server first: a second admin is granted on the server, not on the desktop engine', async () => {
        // createAuthenticatedAdmin signs the new user in first, so set-role is refused
        // and the role goes through the database, the path that must reach the server's
        // own
        const partner = await createAuthenticatedAdmin({ email: 'partner@example.com' })
        expect(await serverRole(request)).toBe('admin')
        expect(await roleOnServer(partner.user.id)).toBe('admin')
        expect(await signsInOn(playwright, second.url, partner.user.email)).toBe(false)
      })

      await test.step('stopping and crashing the desktop engines leaves the server database in reach', async () => {
        await first.stop()
        await second.crash()
        expect(await roleOnServer(owner.user.id)).toBe('admin')
      })
    }
  )
})
