/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  CONFIG_PATH,
  INES,
  MARTA,
  SAM,
  SEED_PASSWORD,
  SKETCH_PNG,
  WEBHOOK_SECRET,
  anonymousClient,
  keyClientAs,
  recordBy,
  scaffoldNotes,
  sessionAs,
  signatureOf,
  useSeededTemplate,
} from './wrenfield'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the backend template: operating and monitoring the backend (area ADM)
 *
 * Source: docs/user-stories/template-apps/backend/stories.md (US-TEMPLATE-BACKEND-009)
 * Rows: docs/user-stories/template-apps/backend/stories.md, ADM-01 to ADM-15
 *
 * Each criterion asserts what the template does today, and the regression folds
 * it; the criteria of host rows stay `test.fixme`, out of the regression.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-BACKEND-051 — ADM-04 */
async function expectChangesLogged(url: string): Promise<void> {
  const sam = await keyClientAs(url, SAM)
  try {
    const note = await recordBy(sam, 'notes', ['title', 'Order a second tape measure'])
    await sam.patch(`/api/tables/notes/records/${note.id}`, {
      data: { fields: { body: 'Ordered: the 50 m one.' } },
    })
    await sam.patch(`/api/tables/notes/records/${note.id}`, {
      data: { fields: { body: note.fields['body'] } },
    })
    const ines = await sessionAs(url, INES)
    await expect
      .poll(async () => {
        const body = (await (
          await ines.get('/api/activity?tableName=notes&action=update&pageSize=100')
        ).json()) as {
          activities: readonly { recordId: string | number; user?: { name?: string } }[]
        }
        return body.activities.some(
          (a) => String(a.recordId) === String(note.id) && a.user?.name === 'Sam Okafor'
        )
      })
      .toBe(true)
  } finally {
    await sam.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-052 — ADM-05 */
async function expectSignInsLogged(url: string): Promise<void> {
  const since = Date.now() - 1000
  // Sam signs in afresh
  const fresh = await request.newContext({ baseURL: url })
  try {
    const signedIn = await fresh.post('/api/auth/sign-in/email', {
      data: { email: SAM, password: SEED_PASSWORD },
    })
    expect(signedIn.ok()).toBe(true)
  } finally {
    await fresh.dispose()
  }
  // The admin reads when and how each account last signed in, and its open sessions
  const response = await (await sessionAs(url, INES)).get('/api/admin/users')
  const { users } = (await response.json()) as {
    users: readonly {
      email: string
      lastSignInAt: string | null
      activeSessionCount: number
      signInMethods: readonly string[]
    }[]
  }
  const sam = users.find((u) => u.email === SAM)
  expect(Date.parse(String(sam?.lastSignInAt))).toBeGreaterThanOrEqual(since)
  expect(sam?.signInMethods).toContain('credential')
  expect(sam?.activeSessionCount).toBeGreaterThanOrEqual(1)
}

/** APP-TEMPLATE-BACKEND-053 — ADM-06 */
async function expectRunsAndOverview(page: Page, url: string): Promise<void> {
  // A webhook call leaves a run the admin reads in the console
  const body = JSON.stringify({ source: 'billing', event: 'seat.removed', detail: 'seats: 3' })
  const visitor = await anonymousClient(url)
  try {
    const answered = await visitor.post('/api/automations/record-event/webhook', {
      headers: {
        'content-type': 'application/json',
        'X-Signature': signatureOf(body, WEBHOOK_SECRET),
      },
      data: Buffer.from(body),
    })
    expect(answered.status()).toBe(201)
    const { id } = (await answered.json()) as { id: string | number }
    await (await sessionAs(url, INES)).delete(`/api/tables/webhook_events/records/${id}`)
  } finally {
    await visitor.dispose()
  }
  const { cookies } = await (await sessionAs(url, INES)).storageState()
  await page.context().addCookies(cookies)
  await page.goto(`${url}/_admin/runs`)
  await expect(page.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
  await expect(page.locator('main table').first()).toContainText('Record event')
  await page.goto(`${url}/_admin`)
  await expect(page.getByText('Welcome, Ines Moreau.').first()).toBeVisible()
}

/** APP-TEMPLATE-BACKEND-054 — ADM-12 */
async function expectDataWhereItRuns(url: string, dataDir: string): Promise<void> {
  // The rows and the files stay in the directories of the host that runs the app
  expect(existsSync(join(dataDir, 'database.db'))).toBe(true)
  const sam = await keyClientAs(url, SAM)
  try {
    const uploaded = await sam.post('/api/buckets/attachments/files', {
      multipart: { file: { name: 'sketch.png', mimeType: 'image/png', buffer: SKETCH_PNG } },
    })
    expect(uploaded.status()).toBe(201)
    const { key } = (await uploaded.json()) as { key: string }
    expect(existsSync(join(dataDir, 'storage'))).toBe(true)
    await sam.delete(`/api/buckets/attachments/files/${key}`)
  } finally {
    await sam.dispose()
  }
  expect((await scaffoldNotes()).env).toContain('STORAGE_S3_REGION=')
}

/** APP-TEMPLATE-BACKEND-055 — ADM-02 */
async function expectReviewerReadsTheConsole(page: Page, url: string): Promise<void> {
  // Marta, the reviewer, opens the console and reads its pages, the accounts included
  const marta = await sessionAs(url, MARTA)
  const { cookies } = await marta.storageState()
  await page.context().addCookies(cookies)
  await page.goto(`${url}/_admin/records/notes`)
  await expect(page.getByText('Offline mode: what to store').first()).toBeVisible()
  expect((await marta.get('/api/admin/users')).status()).toBe(200)
  // but changes nothing there: pausing an automation is answered as to a stranger
  expect((await marta.post('/api/admin/automations/record-event/pause')).status()).toBe(404)
  // and a member is still kept out of the console
  expect((await (await sessionAs(url, SAM)).get('/api/admin/users')).status()).toBe(404)
}

/** APP-TEMPLATE-BACKEND-056 — ADM-03 */
async function expectConsoleSsoExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toMatch(
    /console[^.]*single sign-on|single sign-on[^.]*console/i
  )
}

/** APP-TEMPLATE-BACKEND-057 — ADM-07 */
async function expectLogDrainExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toContain('OTEL_EXPORTER_OTLP_ENDPOINT')
}

/** APP-TEMPLATE-BACKEND-058 — ADM-08 */
async function expectMetricsExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toMatch(/metrics/i)
}

/** APP-TEMPLATE-BACKEND-059 — ADM-10 */
async function expectNetworkRulesExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toMatch(/firewall|allow-list|allowlist/i)
}

/** APP-TEMPLATE-BACKEND-061 — ADM-15 */
async function expectMcpSignInExplained(): Promise<void> {
  const notes = (await scaffoldNotes()).template
  expect(notes).toContain('MCP')
  expect(notes).toMatch(/identity provider/i)
}

/** APP-TEMPLATE-BACKEND-086 — ADM-09 */
async function expectAdvisorsClean(): Promise<void> {
  // The advisors read the template's configuration, as a CI step would
  const advised = await captureCliCommand('advise', [CONFIG_PATH, '--json'], { timeout: 60_000 })
  expect(advised.exitCode, advised.stderr).toBe(0)
  const report = JSON.parse(advised.stdout) as { readonly summary: { readonly high: number } }
  expect(report.summary.high).toBe(0)
  // And the notes say to run them before each deploy
  expect((await scaffoldNotes()).template).toContain('sovrium advise --strict')
}

/** APP-TEMPLATE-BACKEND-087 — ADM-13 */
async function expectReplicasExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toContain('DATABASE_READ_REPLICA_URLS')
}

/** APP-TEMPLATE-BACKEND-088 — ADM-14 */
async function expectPoolSizingExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toContain('DATABASE_POOL_MAX')
}

test.describe('US-TEMPLATE-BACKEND-009: Operating and monitoring the backend', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-BACKEND-051: ADM-04 · the activity log names the member who changed a note',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Sam edits his tape measure note and puts it back
      // WHEN: Ines reads the activity of the notes
      // THEN: the update is there, by Sam Okafor
      await expectChangesLogged(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-052: ADM-05 · the admin reads when and how each account last signed in, and its open sessions',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Sam signs in afresh
      // WHEN: Ines lists the accounts
      // THEN: Sam signed in just now, with his password, and holds a session
      await expectSignInsLogged(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-053: ADM-06 · a webhook call leaves a run the admin reads in the console, beside its overview',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a signed call to the record-event function
      // WHEN: Ines opens the console runs and overview
      // THEN: record-event is listed, and the overview welcomes her
      await expectRunsAndOverview(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-054: ADM-12 · the rows and the files stay in the directories of the host that runs the app',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the booted copy and its data directory
      // WHEN: a note is read and a file uploaded
      // THEN: database.db and the storage directory hold them; the scaffold names the bucket region
      await expectDataWhereItRuns(app.url(), app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-055: ADM-02 · the reviewer role opens the console read-only: Marta reads the notes and the accounts there, changes nothing, and a member stays out',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the reviewer role with the admin-viewer dashboard tier, and Marta seeded with it
      // WHEN: Marta opens the notes in the console, reads the accounts and tries to pause an automation, and Sam reads the accounts
      // THEN: she reads both, the pause is refused with 404, and Sam gets 404
      await expectReviewerReadsTheConsole(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-056: ADM-03 · the template tells, in its own notes, how the admins sign in to the console with single sign-on',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the console note
      // WHEN: the template part of its notes are read
      // THEN: it ties the console to single sign-on
      await expectConsoleSsoExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-057: ADM-07 · the template tells, in its own notes, how to send its logs and traces to the team own tools',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the logs note
      // WHEN: the template part of its notes are read
      // THEN: it names OTEL_EXPORTER_OTLP_ENDPOINT
      await expectLogDrainExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-058: ADM-08 · the template tells, in its own notes, where its metrics go',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the metrics note
      // WHEN: the template part of its notes are read
      // THEN: it speaks of metrics
      await expectMetricsExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-059: ADM-10 · the template tells, in its own notes, how to keep the API to known addresses behind a firewall',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the network note
      // WHEN: the template part of its notes are read
      // THEN: it speaks of a firewall or an allow-list
      await expectNetworkRulesExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-061: ADM-15 · the template tells, in its own notes, how an MCP client signs in through the company identity provider',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the MCP sign-in note
      // WHEN: the template part of its notes are read
      // THEN: it ties MCP to the identity provider
      await expectMcpSignInExplained()
    }
  )

  test(
    "APP-TEMPLATE-BACKEND-086: ADM-09 · the template's configuration gets no high finding from sovrium advise, and its notes say to run sovrium advise --strict before each deploy",
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, its template.yaml writing the advisors note
      // WHEN: sovrium advise reads its configuration, and the template part of its notes are read
      // THEN: no high finding, and the notes name sovrium advise --strict
      await expectAdvisorsClean()
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-087: ADM-13 · the template tells, in its own notes, how to add read replicas with DATABASE_READ_REPLICA_URLS',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the replicas note
      // WHEN: the template part of its notes are read
      // THEN: it names DATABASE_READ_REPLICA_URLS
      await expectReplicasExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-088: ADM-14 · the template tells, in its own notes, how to size the connection pool with DATABASE_POOL_MAX',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the pool note
      // WHEN: the template part of its notes are read
      // THEN: it names DATABASE_POOL_MAX
      await expectPoolSizingExplained()
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-ADM-REGRESSION: the backend is operated and watched as the template ships it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-BACKEND-055: the reviewer reads the console', async () => {
        await expectReviewerReadsTheConsole(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-086: the advisors', async () => {
        await expectAdvisorsClean()
      })

      await test.step('APP-TEMPLATE-BACKEND-051: changes logged', async () => {
        await expectChangesLogged(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-052: sign-ins logged', async () => {
        await expectSignInsLogged(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-053: runs and the overview', async () => {
        await expectRunsAndOverview(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-054: data where it runs', async () => {
        await expectDataWhereItRuns(app.url(), app.dataDir())
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-BACKEND-056 to 059, 061, 087, 088 (host rows)
    }
  )
})
