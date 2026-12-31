/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rm } from 'node:fs/promises'
import { test, expect } from '@/specs/fixtures'
import {
  advisory,
  ageKeptCheck,
  checkingServerEnv,
  CURRENT_VERSION,
  expectReleaseStatusKept,
  FAKE_VERSION,
  freshHome,
  OLD_WEBHOOK_ADVISORY,
  RATE_LIMITED_REPLY,
  RATE_LIMIT_RESET_EPOCH_SECONDS,
  SESSION_ADVISORY,
  startReleaseServer,
  statusReads,
  UNFIXED_UPLOAD_ADVISORY,
} from '@/specs/helpers/release-host'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E specs for the release status on the console Overview.
 *
 * Source story: docs/user-stories/as-business-admin/admin/dashboard/overview-release-status.md
 *
 * The criteria share their ID family with `specs/admin/dashboard/overview.spec.ts`,
 * whose story is at the size one story may hold.
 *
 * A stand-in for GitHub answers the check, so each spec chooses what was
 * released and counts what was asked. The check runs in the background after
 * the boot, so a spec waits for its ANSWER on the attention read, then reads
 * the page. Spawned servers throughout: the kept check lives under `HOME`, and
 * only a child process has a home of its own.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Overview Admin' }

/** An app with nothing waiting on anyone, so any row drawn is the engine's. */
const quietApp = {
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

/** The release keys of the attention read: present together, or absent together. */
const RELEASE_KEYS = [
  'releaseStatus',
  'securityAlerts',
  'securityAlertsDetail',
  'updateAvailable',
  'updateAvailableDetail',
] as const

/** Five covering advisories, published in no useful order. */
const FIVE_ADVISORIES = [
  advisory({
    id: 'GHSA-2f5c-7jqw-m8x3',
    severity: 'low',
    summary: 'Error page names the runtime',
    range: `<= ${CURRENT_VERSION}`,
    patched: FAKE_VERSION,
  }),
  advisory({
    id: 'GHSA-9hv4-c6rp-q2w7',
    severity: 'medium',
    summary: 'Export file kept after the download',
    range: `<= ${CURRENT_VERSION}`,
    patched: null,
  }),
  SESSION_ADVISORY,
  advisory({
    id: 'GHSA-4gx8-w3mj-f9cr',
    severity: 'critical',
    summary: 'Record read without a session',
    range: `<= ${CURRENT_VERSION}`,
    patched: FAKE_VERSION,
  }),
  advisory({
    id: 'GHSA-c7qm-5vx2-h6jf',
    severity: 'low',
    summary: 'Log line repeats a query string',
    range: `<= ${CURRENT_VERSION}`,
    patched: FAKE_VERSION,
  }),
] as const

/** The attention read as it travels: a typed decode would strip a key it does not know. */
const rawAttention = async (page: Page): Promise<Readonly<Record<string, unknown>>> => {
  const response = await page.request.get('/api/admin/attention')
  expect(response.status(), 'the attention read answered the admin').toBe(200)
  return (await response.json()) as Readonly<Record<string, unknown>>
}

/** Wait for the background check to answer `level`, and return the read that says so. */
const expectReleaseStatus = async (
  page: Page,
  level: 'up-to-date' | 'update-available' | 'security-update' | 'unknown'
): Promise<Readonly<Record<string, unknown>>> => {
  await expect
    .poll(async () => (await rawAttention(page))['releaseStatus'], {
      message: `the attention read reports the release status as ${level}`,
      timeout: 15_000,
    })
    .toBe(level)
  return rawAttention(page)
}

const securityRow = (page: Page): Locator => page.getByTestId('welcome-pulse-securityAlerts')
const updateRow = (page: Page): Locator => page.getByTestId('welcome-pulse-updateAvailable')
const detailOf = (row: Locator): Locator => row.locator('[data-role="attention-detail"]')
const versionCell = (page: Page): Locator => page.getByTestId('welcome-instance-version')

/** Every badge the Version cell can carry, in English. */
const ANY_BADGE = /Update available|Security alert|Updates not checked/

/** Assert the Overview draws neither release row, on a page proven to be drawn. */
const expectNoReleaseRow = async (page: Page): Promise<void> => {
  await expect(versionCell(page)).toContainText(CURRENT_VERSION)
  await expect(securityRow(page)).toHaveCount(0)
  await expect(updateRow(page)).toHaveCount(0)
}

/** Assert no release key is on the read and nothing about releases is on the page. */
const expectNothingAboutReleases = async (page: Page): Promise<void> => {
  // A check that should not have run gets the time one takes to land.
  await page.waitForTimeout(1500)
  const body = await rawAttention(page)
  expect(RELEASE_KEYS.filter((key) => key in body)).toEqual([])
  await page.goto('/_admin')
  await expectNoReleaseRow(page)
  await expect(versionCell(page)).not.toContainText(ANY_BADGE)
}

/** Read the console in French from here on, as the language menu does. */
const readInFrench = async (page: Page): Promise<void> => {
  const { origin } = new URL(page.url())
  await page.context().addCookies([{ name: 'sovrium_language', value: 'fr', url: origin }])
}

test.describe('US-ADMIN-DASHBOARD-OVERVIEW-RELEASE-STATUS: the Overview says when the engine needs an upgrade', () => {
  test(
    'ADMIN-DASHBOARD-OVERVIEW-054: when a newer engine release exists, one row says which, which one runs and the command that upgrades, and the Version cell carries the badge',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a newer release, and a published advisory for versions long gone
      const release = await startReleaseServer({
        withChecksum: false,
        advisories: [OLD_WEBHOOK_ADVISORY],
      })
      const home = await freshHome()
      try {
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the check has answered and the admin opens the Overview
        const body = await expectReleaseStatus(page, 'update-available')
        await page.goto('/_admin')

        // THEN: the row names both versions and ends with this install's command
        const detail = `Sovrium v${FAKE_VERSION} is out, you run v${CURRENT_VERSION}. To upgrade: sovrium update`
        await expect(updateRow(page)).toContainText('New version available')
        await expect(detailOf(updateRow(page))).toHaveText(detail)
        await expect(
          updateRow(page).getByRole('link', { name: 'See what changed' })
        ).toHaveAttribute('href', 'https://github.com/sovrium/sovrium/releases/latest')
        await expect(versionCell(page)).toContainText('Update available')

        // AND: an old advisory raises no alert, and the update is the one item
        await expect(securityRow(page)).toHaveCount(0)
        expect(body).toMatchObject({
          updateAvailable: 1,
          updateAvailableDetail: detail,
          securityAlerts: 0,
          securityAlertsDetail: '',
          attentionItems: 1,
        })
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-055: when published advisories cover the running version, the first row counts them and names the three gravest with their fixed release, in place of the ordinary update row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: five advisories covering the running version, published in no
      // useful order, on an app that also has an invitation pending
      const release = await startReleaseServer({ withChecksum: false, advisories: FIVE_ADVISORIES })
      const home = await freshHome()
      try {
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const invited = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: 'claire@atelier-marceau.example', name: 'Claire Marceau', role: 'member' },
        })
        expect(invited.ok(), 'the invitation was sent').toBe(true)

        // WHEN: the check has answered and the admin opens the Overview
        const body = await expectReleaseStatus(page, 'security-update')
        await page.goto('/_admin')

        // THEN: the row counts all five and names the three gravest, gravest first
        await expect(securityRow(page)).toContainText('Security alerts')
        await expect(securityRow(page).locator('[data-role="attention-count"]')).toHaveText('5')
        await expect(detailOf(securityRow(page))).toHaveText(
          `Sovrium v${CURRENT_VERSION} is affected: ` +
            `GHSA-4gx8-w3mj-f9cr (critical), fixed in v${FAKE_VERSION} · ` +
            `GHSA-r7q2-4m8x-9vfc (high), fixed in v${FAKE_VERSION} · ` +
            'GHSA-9hv4-c6rp-q2w7 (medium), no fixed release yet and 2 more. ' +
            'Upgrade now: sovrium update'
        )
        await expect(
          securityRow(page).getByRole('link', { name: 'Read the advisories' })
        ).toHaveAttribute('href', 'https://github.com/sovrium/sovrium/security/advisories')
        await expect(versionCell(page)).toContainText('Security alert')

        // AND: it comes before what waits on the app itself
        const rows = page.getByTestId('welcome-pulse').getByRole('listitem')
        await expect(rows).toHaveCount(2)
        await expect(rows.first()).toContainText('Security alerts')
        await expect(rows.last()).toContainText('oldest today')

        // AND: the newer release is not announced a second time
        await expect(updateRow(page)).toHaveCount(0)
        expect(body).toMatchObject({
          securityAlerts: 5,
          updateAvailable: 0,
          updateAvailableDetail: '',
          attentionItems: 2,
        })
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-056: an advisory no release fixes yet is a security alert that says so, and gives no upgrade command',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an instance on the newest release, and an advisory covering it
      // that nothing fixes yet
      const release = await startReleaseServer({
        withChecksum: false,
        latestVersion: CURRENT_VERSION,
        advisories: [UNFIXED_UPLOAD_ADVISORY],
      })
      const home = await freshHome()
      try {
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the check has answered and the admin opens the Overview
        await expectReleaseStatus(page, 'security-update')
        await page.goto('/_admin')

        // THEN: the alert is drawn, says nothing fixes it yet, and stops there
        await expect(securityRow(page).locator('[data-role="attention-count"]')).toHaveText('1')
        await expect(detailOf(securityRow(page))).toHaveText(
          `Sovrium v${CURRENT_VERSION} is affected: GHSA-m3x7-w9rq-c2jh (high), no fixed release yet.`
        )
        await expect(securityRow(page)).not.toContainText('sovrium update')
        await expect(versionCell(page)).toContainText('Security alert')
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-057: on the newest release with no covering advisory, the Overview draws no row and no badge',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an instance on the newest release, and an advisory fixed long ago
      const release = await startReleaseServer({
        withChecksum: false,
        latestVersion: CURRENT_VERSION,
        advisories: [OLD_WEBHOOK_ADVISORY],
      })
      const home = await freshHome()
      try {
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the check has answered (the control: it did run) and the admin
        // opens the Overview
        const body = await expectReleaseStatus(page, 'up-to-date')
        await page.goto('/_admin')

        // THEN: nothing needs attention, and the version stands alone
        await expect(page.getByText('Nothing needs attention right now.')).toBeVisible()
        await expectNoReleaseRow(page)
        await expect(versionCell(page)).not.toContainText(ANY_BADGE)
        expect(body).toMatchObject({
          securityAlerts: 0,
          securityAlertsDetail: '',
          updateAvailable: 0,
          updateAvailableDetail: '',
          attentionItems: 0,
        })
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-058: when the check failed, the Version cell says updates were not checked, no row is drawn, the instance is not called degraded, and nothing claims it is up to date',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a release host that refuses to name its newest release
      const release = await startReleaseServer({
        withChecksum: false,
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
      })
      const home = await freshHome()
      try {
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the check has failed and the admin opens the Overview
        const body = await expectReleaseStatus(page, 'unknown')
        await page.goto('/_admin')

        // THEN: the Version cell says so, and only that
        await expect(versionCell(page)).toContainText('Updates not checked')
        await expectNoReleaseRow(page)
        await expect(page.getByRole('main')).not.toContainText(/up[ -]to[ -]date/i)

        // AND: it is neither something to do nor an outage of the instance
        expect(body).toMatchObject({
          securityAlerts: 0,
          updateAvailable: 0,
          attentionItems: 0,
          health: 'healthy',
        })
        expect(body['degraded']).toBeUndefined()
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-059: when a newer release exists but the advisories could not be read, the update row says the advisories were not checked',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a newer release, and an advisory read that is refused
      const release = await startReleaseServer({
        withChecksum: false,
        advisoriesReply: RATE_LIMITED_REPLY,
      })
      const home = await freshHome()
      try {
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the check has answered and the admin opens the Overview
        await expectReleaseStatus(page, 'update-available')
        await page.goto('/_admin')

        // THEN: the gap is said before the command
        const detail =
          `Sovrium v${FAKE_VERSION} is out, you run v${CURRENT_VERSION}. ` +
          'Security advisories could not be checked. To upgrade: sovrium update'
        await expect(detailOf(updateRow(page))).toHaveText(detail)

        // WHEN: the instance restarts within the day, on the kept result
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          stopPreviousFirst: true,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const kept = await expectReleaseStatus(page, 'update-available')

        // THEN: the kept result still says it
        expect(kept['updateAvailableDetail']).toBe(detail)
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-060: with the check switched off, or the network disabled, the Overview says nothing about releases, not even a kept result, and nothing is asked',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an advisory covering the running version, and the check off
      const release = await startReleaseServer({
        withChecksum: false,
        advisories: [SESSION_ADVISORY],
      })
      const home = await freshHome()
      const boot = async (overrides: Readonly<Record<string, string>>): Promise<void> => {
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          stopPreviousFirst: true,
          env: { ...checkingServerEnv(release, home), ...overrides },
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      }
      try {
        await boot({ SOVRIUM_UPDATE_CHECK: 'off' })

        // WHEN: the admin opens the Overview
        // THEN: it says nothing about releases, and nothing was asked
        await expectNothingAboutReleases(page)
        expect(statusReads(release.requests)).toHaveLength(0)

        // WHEN: the same instance runs with the network disabled
        await boot({ SOVRIUM_DISABLE_NETWORK: '1' })

        // THEN: the same silence
        await expectNothingAboutReleases(page)
        expect(statusReads(release.requests)).toHaveLength(0)

        // AND: the CONTROL. With the check on, this very instance is alerted
        await boot({})
        await expectReleaseStatus(page, 'security-update')
        expect(statusReads(release.requests)).toHaveLength(2)

        // WHEN: the check is switched off again, a result now being kept
        await boot({ SOVRIUM_UPDATE_CHECK: 'off' })

        // THEN: the kept result is not shown either
        await expectNothingAboutReleases(page)
        expect(statusReads(release.requests)).toHaveLength(2)
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-061: a restart within the day keeps the last result, good news and failures included, without asking again',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      const upToDate = await startReleaseServer({
        withChecksum: false,
        latestVersion: CURRENT_VERSION,
      })
      const refusing = await startReleaseServer({
        withChecksum: false,
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
      })
      const homes = [await freshHome(), await freshHome()] as const
      const boot = async (release: { readonly host: string }, home: string): Promise<void> => {
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          stopPreviousFirst: true,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      }
      const checkedAt = async (): Promise<unknown> =>
        ((await (await page.request.get('/api/admin/instance')).json()) as Record<string, unknown>)[
          'releaseCheckedAt'
        ]
      try {
        for (const [release, home, level] of [
          [upToDate, homes[0], 'up-to-date'],
          [refusing, homes[1], 'unknown'],
        ] as const) {
          // GIVEN: an instance whose check has answered
          await boot(release, home)
          await expectReleaseStatus(page, level)
          const asked = release.requests.length
          const firstCheck = await checkedAt()
          expect(asked).toBeGreaterThan(0)
          expect(typeof firstCheck).toBe('string')

          // WHEN: it restarts within the day
          await boot(release, home)

          // THEN: it knows the same thing, dated from the same check
          await expectReleaseStatus(page, level)
          expect(await checkedAt()).toBe(firstCheck)

          // AND: it asked nothing more
          expect(release.requests).toHaveLength(asked)
        }
      } finally {
        await upToDate.close()
        await refusing.close()
        await Promise.all(homes.map((home) => rm(home, { recursive: true, force: true })))
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-062: opening the Overview and reading the instance never ask the release host: the first check’s two requests are the only ones',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an instance whose first check has answered, in two requests
      const release = await startReleaseServer({ withChecksum: false })
      const home = await freshHome()
      try {
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await expectReleaseStatus(page, 'update-available')
        expect(statusReads(release.requests)).toHaveLength(2)

        // WHEN: the admin opens the Overview three times and reads the instance
        for (let visit = 0; visit < 3; visit++) {
          await page.goto('/_admin')
          await expect(updateRow(page)).toBeVisible()
          expect((await page.request.get('/api/admin/instance')).status()).toBe(200)
        }

        // THEN: the release host has heard nothing more
        expect(release.requests).toHaveLength(2)
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-063: the rows and badges read in the operator’s language',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      const update = await startReleaseServer({
        withChecksum: false,
        advisoriesReply: RATE_LIMITED_REPLY,
      })
      const alert = await startReleaseServer({
        withChecksum: false,
        advisories: [SESSION_ADVISORY],
      })
      const homes = [await freshHome(), await freshHome()] as const
      const openInFrench = async (release: { readonly host: string }, home: string) => {
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          stopPreviousFirst: true,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin')
        await readInFrench(page)
      }
      try {
        // GIVEN: an admin reading the console in French, and a newer release
        // whose advisories could not be read
        await openInFrench(update, homes[0])
        await expectReleaseStatus(page, 'update-available')

        // WHEN: the admin opens the Overview
        await page.goto('/_admin')

        // THEN: the update row and its badge are French
        await expect(updateRow(page)).toContainText('Nouvelle version disponible')
        await expect(detailOf(updateRow(page))).toHaveText(
          `La version ${FAKE_VERSION} de Sovrium est sortie, tu utilises la ${CURRENT_VERSION}. ` +
            'Les alertes de sécurité n’ont pas pu être vérifiées. ' +
            'Pour mettre à jour : sovrium update'
        )
        await expect(
          updateRow(page).getByRole('link', { name: 'Voir les nouveautés' })
        ).toBeVisible()
        await expect(versionCell(page)).toContainText('Mise à jour disponible')

        // WHEN: an advisory covers the running version
        await openInFrench(alert, homes[1])
        await expectReleaseStatus(page, 'security-update')
        await page.goto('/_admin')

        // THEN: so are the alert, its severity and its badge
        await expect(securityRow(page)).toContainText('Alertes de sécurité')
        await expect(detailOf(securityRow(page))).toHaveText(
          `Sovrium v${CURRENT_VERSION} est touché : GHSA-r7q2-4m8x-9vfc (élevée), ` +
            `corrigée dans la version ${FAKE_VERSION}. Mets à jour maintenant : sovrium update`
        )
        await expect(
          securityRow(page).getByRole('link', { name: 'Lire les alertes' })
        ).toBeVisible()
        await expect(versionCell(page)).toContainText('Alerte de sécurité')
      } finally {
        await update.close()
        await alert.close()
        await Promise.all(homes.map((home) => rm(home, { recursive: true, force: true })))
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-064: the row gives the command of this kind of install, and a desktop sidecar, whose app updates it, says nothing and asks nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      const release = await startReleaseServer({ withChecksum: false })
      const homes = [await freshHome(), await freshHome()] as const
      const boot = async (method: string, home: string): Promise<void> => {
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          stopPreviousFirst: true,
          env: { ...checkingServerEnv(release, home), SOVRIUM_INSTALL_METHOD: method },
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      }
      try {
        // GIVEN: the server the desktop app runs, with a newer release out
        await boot('desktop', homes[0])

        // WHEN: the admin opens the Overview
        // THEN: nothing is said, and nothing was asked
        await expectNothingAboutReleases(page)
        expect(release.requests).toHaveLength(0)

        // WHEN: the same app runs in the official container
        await boot('docker', homes[1])
        const body = await expectReleaseStatus(page, 'update-available')

        // THEN: the command is the one that upgrades a container
        expect(body['updateAvailableDetail']).toBe(
          `Sovrium v${FAKE_VERSION} is out, you run v${CURRENT_VERSION}. To upgrade: docker pull ghcr.io/sovrium/sovrium:latest`
        )
      } finally {
        await release.close()
        await Promise.all(homes.map((home) => rm(home, { recursive: true, force: true })))
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-065: a visitor, a member and a viewer never learn which engine version runs or what affects it: both reads answer them 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: an instance an advisory covers
      const release = await startReleaseServer({
        withChecksum: false,
        advisories: [SESSION_ADVISORY],
      })
      const home = await freshHome()
      const expectBothRefused = async (who: string): Promise<void> => {
        for (const path of ['/api/admin/attention', '/api/admin/instance']) {
          const response = await page.request.get(path)
          expect(response.status(), `${who} on ${path}`).toBe(404)
          const answer = await response.text()
          expect(answer, `${who} on ${path}`).not.toContain('GHSA-')
          expect(answer, `${who} on ${path}`).not.toContain(CURRENT_VERSION)
        }
      }
      try {
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          env: checkingServerEnv(release, home),
        })

        // AND: the CONTROL, an admin who reads the alert on both
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const attention = await expectReleaseStatus(page, 'security-update')
        expect(attention['securityAlertsDetail']).toContain('GHSA-r7q2-4m8x-9vfc')
        const instance = await page.request.get('/api/admin/instance')
        expect(await instance.text()).toContain('GHSA-r7q2-4m8x-9vfc')
        await signOut()

        // WHEN: a visitor, then a member, then a viewer ask for the same reads
        // THEN: each is answered as if they did not exist
        await expectBothRefused('a visitor')
        await createAuthenticatedMember({
          email: 'member@example.com',
          password: 'MemberPass123!',
          name: 'App Member',
        })
        await expectBothRefused('a member')
        await signOut()
        await createAuthenticatedViewer({
          email: 'viewer@example.com',
          password: 'ViewerPass123!',
          name: 'App Viewer',
        })
        await expectBothRefused('a viewer')
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-066: a security alert outlives a check that fails or could not read the advisories, its row saying so, until a check finds that none covers this version',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      const alerting = await startReleaseServer({
        withChecksum: false,
        advisories: [SESSION_ADVISORY],
      })
      const refusing = await startReleaseServer({
        withChecksum: false,
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
      })
      const halfReading = await startReleaseServer({
        withChecksum: false,
        advisoriesReply: RATE_LIMITED_REPLY,
      })
      const cleared = await startReleaseServer({ withChecksum: false })
      const home = await freshHome()
      /** Restart on the same home, and return when that start began. */
      const boot = async (release: { readonly host: string }): Promise<number> => {
        const since = Date.now()
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          stopPreviousFirst: true,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        return since
      }
      const affected = `Sovrium v${CURRENT_VERSION} is affected: GHSA-r7q2-4m8x-9vfc (high), fixed in v${FAKE_VERSION}.`
      const keptDetail = `${affected} The last check failed, so this comes from an earlier one. Upgrade now: sovrium update`
      try {
        // GIVEN: an instance alerted by an advisory, a day ago
        await boot(alerting)
        const alerted = await expectReleaseStatus(page, 'security-update')
        expect(alerted['securityAlertsDetail']).toBe(`${affected} Upgrade now: sovrium update`)
        await ageKeptCheck(home, 25)

        // WHEN: the next check is refused, and the admin opens the Overview
        await expectReleaseStatusKept(page.request, 'security-update', await boot(refusing))
        await page.goto('/_admin')

        // THEN: the alert, its count and its badge are still there, and the row
        // says the last check failed
        await expect(securityRow(page).locator('[data-role="attention-count"]')).toHaveText('1')
        await expect(detailOf(securityRow(page))).toHaveText(keptDetail)
        await expect(versionCell(page)).toContainText('Security alert')
        await expect(versionCell(page)).not.toContainText('Updates not checked')

        // AND: it says so in the operator's language
        await readInFrench(page)
        await page.goto('/_admin')
        await expect(detailOf(securityRow(page))).toContainText(
          'La dernière vérification a échoué : ceci vient d’une vérification précédente. Mets à jour maintenant : sovrium update'
        )
        await page.context().clearCookies({ name: 'sovrium_language' })

        // WHEN: a day later the newest release is read, and the advisories are not
        await ageKeptCheck(home, 25)
        await expectReleaseStatusKept(page.request, 'security-update', await boot(halfReading))

        // THEN: the known advisory is not traded for an ordinary update
        expect(await rawAttention(page)).toMatchObject({
          securityAlerts: 1,
          securityAlertsDetail: keptDetail,
          updateAvailable: 0,
          updateAvailableDetail: '',
          attentionItems: 1,
        })

        // WHEN: a day later both are read, and no advisory covers this version
        await ageKeptCheck(home, 25)
        await boot(cleared)
        const lifted = await expectReleaseStatus(page, 'update-available')

        // THEN: the alert is lifted, and what replaces it is this check's own
        expect(lifted).toMatchObject({
          securityAlerts: 0,
          updateAvailableDetail: `Sovrium v${FAKE_VERSION} is out, you run v${CURRENT_VERSION}. To upgrade: sovrium update`,
        })
      } finally {
        await Promise.all(
          [alerting, refusing, halfReading, cleared].map((release) => release.close())
        )
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-067: a newer release outlives a check that fails, its row saying so, while an instance that was up to date reads "Updates not checked"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      const newer = await startReleaseServer({ withChecksum: false })
      const newest = await startReleaseServer({
        withChecksum: false,
        latestVersion: CURRENT_VERSION,
      })
      const refusing = await startReleaseServer({
        withChecksum: false,
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
      })
      const homes = [await freshHome(), await freshHome()] as const
      const boot = async (release: { readonly host: string }, home: string): Promise<number> => {
        const since = Date.now()
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          stopPreviousFirst: true,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        return since
      }
      try {
        // GIVEN: an instance that was up to date a day ago
        await boot(newest, homes[1])
        await expectReleaseStatus(page, 'up-to-date')
        await ageKeptCheck(homes[1], 25)

        // WHEN: the next check is refused
        await boot(refusing, homes[1])
        await expectReleaseStatus(page, 'unknown')
        await page.goto('/_admin')

        // THEN: the good news is gone, and nothing claims it
        await expect(versionCell(page)).toContainText('Updates not checked')
        await expectNoReleaseRow(page)

        // GIVEN: an instance a newer release was found for, a day ago
        await boot(newer, homes[0])
        await expectReleaseStatus(page, 'update-available')
        await ageKeptCheck(homes[0], 25)

        // WHEN: the next check is refused, and the admin opens the Overview
        await expectReleaseStatusKept(
          page.request,
          'update-available',
          await boot(refusing, homes[0])
        )
        await page.goto('/_admin')

        // THEN: the release is still named, and the row says the last check failed
        await expect(detailOf(updateRow(page))).toHaveText(
          `Sovrium v${FAKE_VERSION} is out, you run v${CURRENT_VERSION}. ` +
            'The last check failed, so this comes from an earlier one. To upgrade: sovrium update'
        )
        await expect(versionCell(page)).toContainText('Update available')
        await expect(versionCell(page)).not.toContainText('Updates not checked')
      } finally {
        await Promise.all([newer, newest, refusing].map((release) => release.close()))
        await Promise.all(homes.map((home) => rm(home, { recursive: true, force: true })))
      }
    }
  )

  // One boot per distinct state, nine in all: what a boot finds is fixed when
  // it checks, so each status needs its own release host and home. A check that
  // fails after another one is that home, a day older, on the refusing host.
  test(
    'ADMIN-DASHBOARD-OVERVIEW-RELEASE-STATUS-REGRESSION: an operator learns from the Overview that the engine needs an upgrade, that it does not, or that nobody could tell, and nobody else learns any of it',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signOut, createAuthenticatedMember }) => {
      const alerting = await startReleaseServer({
        withChecksum: false,
        advisories: FIVE_ADVISORIES,
      })
      const halfReading = await startReleaseServer({
        withChecksum: false,
        advisoriesReply: RATE_LIMITED_REPLY,
      })
      const newest = await startReleaseServer({
        withChecksum: false,
        latestVersion: CURRENT_VERSION,
      })
      const refusing = await startReleaseServer({
        withChecksum: false,
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
      })
      const unfixed = await startReleaseServer({
        withChecksum: false,
        latestVersion: CURRENT_VERSION,
        advisories: [UNFIXED_UPLOAD_ADVISORY],
      })
      const hosts = [alerting, halfReading, newest, refusing, unfixed]
      const homes: string[] = []
      const newHome = async (): Promise<string> => {
        const home = await freshHome()
        homes.push(home)
        return home
      }
      const boot = async (
        release: { readonly host: string },
        home: string,
        overrides: Readonly<Record<string, string>> = {}
      ): Promise<number> => {
        const since = Date.now()
        await startServerWithSchema(quietApp, {
          adminBootstrap: ADMIN,
          stopPreviousFirst: true,
          env: { ...checkingServerEnv(release, home), ...overrides },
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        return since
      }

      try {
        const alertedHome = await newHome()

        await test.step('ADMIN-DASHBOARD-OVERVIEW-060: the check off, nothing is said or asked', async () => {
          await boot(alerting, alertedHome, { SOVRIUM_UPDATE_CHECK: 'off' })
          await expectNothingAboutReleases(page)
          expect(statusReads(alerting.requests)).toHaveLength(0)
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-055: five advisories are one row', async () => {
          await boot(alerting, alertedHome)
          await expectReleaseStatus(page, 'security-update')
          await page.goto('/_admin')
          await expect(securityRow(page).locator('[data-role="attention-count"]')).toHaveText('5')
          await expect(detailOf(securityRow(page))).toContainText(
            `GHSA-4gx8-w3mj-f9cr (critical), fixed in v${FAKE_VERSION} · GHSA-r7q2-4m8x-9vfc (high)`
          )
          await expect(detailOf(securityRow(page))).toContainText('and 2 more. Upgrade now: ')
          await expect(updateRow(page)).toHaveCount(0)
          await expect(versionCell(page)).toContainText('Security alert')
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-063: the same alert in French', async () => {
          await readInFrench(page)
          await page.goto('/_admin')
          await expect(securityRow(page)).toContainText('Alertes de sécurité')
          await expect(detailOf(securityRow(page))).toContainText('GHSA-r7q2-4m8x-9vfc (élevée)')
          await expect(detailOf(securityRow(page))).toContainText('et 2 autres. Mets à jour')
          await expect(versionCell(page)).toContainText('Alerte de sécurité')
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-062: those visits asked nothing more', async () => {
          expect(alerting.requests).toHaveLength(2)
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-065: a visitor and a member get 404', async () => {
          await signOut()
          expect((await page.request.get('/api/admin/attention')).status()).toBe(404)
          await createAuthenticatedMember({
            email: 'member@example.com',
            password: 'MemberPass123!',
            name: 'App Member',
          })
          for (const path of ['/api/admin/attention', '/api/admin/instance']) {
            const refused = await page.request.get(path)
            expect(refused.status(), path).toBe(404)
            expect(await refused.text(), path).not.toContain('GHSA-')
          }
          await signOut()
          await page.context().clearCookies()
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-066: an alert outlives a failed check, and says so', async () => {
          await ageKeptCheck(alertedHome, 25)
          const since = await boot(refusing, alertedHome)
          await expectReleaseStatusKept(page.request, 'security-update', since)
          await page.goto('/_admin')
          await expect(securityRow(page).locator('[data-role="attention-count"]')).toHaveText('5')
          await expect(detailOf(securityRow(page))).toContainText(
            'and 2 more. The last check failed, so this comes from an earlier one. Upgrade now: sovrium update'
          )
          await expect(versionCell(page)).toContainText('Security alert')
          await expect(versionCell(page)).not.toContainText('Updates not checked')
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-060: switched off, the kept alert is hidden', async () => {
          await boot(alerting, alertedHome, { SOVRIUM_UPDATE_CHECK: 'off' })
          await expectNothingAboutReleases(page)
          expect(alerting.requests).toHaveLength(2)
        })

        const containerHome = await newHome()
        const container = { SOVRIUM_INSTALL_METHOD: 'docker' }
        const detail =
          `Sovrium v${FAKE_VERSION} is out, you run v${CURRENT_VERSION}. ` +
          'Security advisories could not be checked. ' +
          'To upgrade: docker pull ghcr.io/sovrium/sovrium:latest'

        await test.step('ADMIN-DASHBOARD-OVERVIEW-054: a newer release is one row', async () => {
          await boot(halfReading, containerHome, container)
          await expectReleaseStatus(page, 'update-available')
          await page.goto('/_admin')
          await expect(updateRow(page)).toContainText('New version available')
          await expect(versionCell(page)).toContainText('Update available')
          await expect(securityRow(page)).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-059 + ADMIN-DASHBOARD-OVERVIEW-064: its detail', async () => {
          await expect(detailOf(updateRow(page))).toHaveText(detail)
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-061: a restart keeps it without asking', async () => {
          const asked = halfReading.requests.length
          // Re-boot: the restart is what the step tests.
          await boot(halfReading, containerHome, container)
          const kept = await expectReleaseStatus(page, 'update-available')
          expect(kept['updateAvailableDetail']).toBe(detail)
          expect(halfReading.requests).toHaveLength(asked)
        })

        const goodNewsHome = await newHome()

        await test.step('ADMIN-DASHBOARD-OVERVIEW-057: up to date, no row and no badge', async () => {
          await boot(newest, goodNewsHome)
          await expectReleaseStatus(page, 'up-to-date')
          await page.goto('/_admin')
          await expect(page.getByText('Nothing needs attention right now.')).toBeVisible()
          await expectNoReleaseRow(page)
          await expect(versionCell(page)).not.toContainText(ANY_BADGE)
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-058 + ADMIN-DASHBOARD-OVERVIEW-067: a failed check is said, and takes the good news with it', async () => {
          await ageKeptCheck(goodNewsHome, 25)
          await boot(refusing, goodNewsHome)
          const body = await expectReleaseStatus(page, 'unknown')
          await page.goto('/_admin')
          await expect(versionCell(page)).toContainText('Updates not checked')
          await expectNoReleaseRow(page)
          expect(body['degraded']).toBeUndefined()
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-056: an unfixed advisory gives no command', async () => {
          await boot(unfixed, await newHome())
          await expectReleaseStatus(page, 'security-update')
          await page.goto('/_admin')
          await expect(detailOf(securityRow(page))).toHaveText(
            `Sovrium v${CURRENT_VERSION} is affected: GHSA-m3x7-w9rq-c2jh (high), no fixed release yet.`
          )
        })
      } finally {
        await Promise.all(hosts.map((host) => host.close()))
        await Promise.all(homes.map((home) => rm(home, { recursive: true, force: true })))
      }
    }
  )
})
