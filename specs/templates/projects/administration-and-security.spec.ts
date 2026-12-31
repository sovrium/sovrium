/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { request } from '@playwright/test'
import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import { selfSignedCertificatePem } from '@/specs/fixtures/sso-saml-idp'
import {
  AMA,
  LEO,
  NOOR,
  SEED_PASSWORD,
  apiAs,
  emailTo,
  listRecords,
  recordBy,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './larkspur'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the projects template: administration and security (area ADM)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md (US-TEMPLATE-PROJECTS-010)
 * Rows: docs/user-stories/template-apps/projects/stories.md, ADM-01 to ADM-12
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 *
 * The app boots with a SCIM token, the internal scheduler token, the company
 * identity provider's certificate and the shared Mailpit, so each criterion can
 * call in on what the template declares, and it believes one proxy hop, so the
 * office-network criterion can send requests from other addresses.
 */

const SCIM_TOKEN = 'larkspur-scim-token-0123456789abcdef'
const SCHEDULER_TOKEN = 'larkspur-scheduler-token-0123456789'
const mailpit = new MailpitHelper()

/**
 * The company identity provider's signing certificate, as the operator puts it in
 * SSO_SAML_CERT: a single sign-on provider whose environment is unset is off.
 */
const COMPANY_IDP_KEYS = generateKeyPairSync('rsa', { modulusLength: 2048 })
const SSO_SAML_CERT = selfSignedCertificatePem(
  COMPANY_IDP_KEYS.privateKey,
  COMPANY_IDP_KEYS.publicKey,
  'idp.larkspur.example'
)

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-PROJECTS-084 — ADM-03 */
async function expectActivityNamesLeo(url: string): Promise<void> {
  const leo = await apiAs(url, LEO)
  const task = await recordBy(leo, 'tasks', ['title', 'Pick the hero illustration'])
  try {
    await leo.patch(`/api/tables/tasks/records/${task.id}`, {
      data: { fields: { priority: 'High' } },
    })
  } finally {
    await leo.patch(`/api/tables/tasks/records/${task.id}`, {
      data: { fields: { priority: task.fields['priority'] } },
    })
  }
  const ama = await apiAs(url, AMA)
  await expect
    .poll(async () => {
      const body = (await (
        await ama.get('/api/activity?tableName=tasks&action=update&pageSize=100')
      ).json()) as {
        activities: readonly { recordId: string | number; user?: { name?: string } }[]
      }
      return body.activities.some(
        (a) => String(a.recordId) === String(task.id) && a.user?.name === 'Leo Marchetti'
      )
    })
    .toBe(true)
}

/** APP-TEMPLATE-PROJECTS-085 — ADM-04 */
async function expectConsoleOverview(page: Page, url: string): Promise<void> {
  await signIn(page, url, AMA)
  await page.goto(`${url}/_admin`)
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
  await expect(page.getByText('Welcome, Ama Owusu.').first()).toBeVisible()
  expect((await (await apiAs(url, AMA)).get('/api/admin/users/overview')).status()).toBe(200)
}

/** APP-TEMPLATE-PROJECTS-086 — ADM-01 */
async function expectSamlSignIn(page: Page, url: string): Promise<void> {
  // The app publishes the metadata of its `company` provider, and the sign-in page offers it
  expect((await fetch(`${url}/api/auth/sso/saml2/sp/metadata?providerId=company`)).status).toBe(200)
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await expect(page.getByRole('button', { name: /company account/i })).toBeVisible()
}

/** APP-TEMPLATE-PROJECTS-087 — ADM-02 */
async function expectScim(url: string): Promise<void> {
  const response = await fetch(`${url}/api/scim/v2/Users`, {
    headers: { authorization: `Bearer ${SCIM_TOKEN}` },
  })
  expect(response.status).toBe(200)
  expect(await response.text()).toContain(LEO)
}

/** APP-TEMPLATE-PROJECTS-088 — ADM-05 */
async function expectDomainClaimed(url: string): Promise<void> {
  const since = Date.now()
  const newcomer = `mina.${randomUUID().slice(0, 8)}@larkspur.example`
  const signUp = (email: string, name: string) =>
    fetch(`${url}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, name }),
    })
  const ama = await apiAs(url, AMA)
  try {
    // Sign-up is closed, except to an address of the team's own domain
    expect((await signUp('someone@elsewhere.example', 'Someone Else')).ok).toBe(false)
    expect((await signUp(newcomer, 'Mina Osei')).ok).toBe(true)
    // She is mailed the link to choose her password, and joins as a member
    const email = await emailTo(mailpit, newcomer, since)
    expect(`${email.Text} ${email.HTML}`).toMatch(/password/i)
    const users = (await (await ama.get('/api/admin/users')).json()) as {
      users: readonly { id: string; email: string; role: string }[]
    }
    expect(users.users.find((u) => u.email === newcomer)?.role).toBe('member')
    expect(users.users.map((u) => u.email)).not.toContain('someone@elsewhere.example')
  } finally {
    const users = (await (await ama.get('/api/admin/users')).json()) as {
      users: readonly { id: string; email: string }[]
    }
    const added = users.users.find((u) => u.email === newcomer)
    if (added !== undefined) {
      await ama.post('/api/auth/admin/remove-user', { data: { userId: added.id } })
    }
  }
}

/** APP-TEMPLATE-PROJECTS-089 — ADM-06 */
async function expectAdminSearchFindsRecords(url: string): Promise<void> {
  // Ama searches the whole workspace from the console for a word in a task
  const response = await (await apiAs(url, AMA)).get('/api/admin/search?q=illustration')
  expect(response.status()).toBe(200)
  expect(JSON.stringify(await response.json())).toContain('Pick the hero illustration')
  // A member is kept out of it
  expect((await (await apiAs(url, LEO)).get('/api/admin/search?q=illustration')).status()).toBe(404)
}

/** APP-TEMPLATE-PROJECTS-090 — ADM-07 */
async function expectOldMeetingNotesSwept(url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  // A meeting note three years old, and one held today
  const written: (string | number)[] = []
  for (const [title, at] of [
    ['Kick-off, three years ago', new Date(Date.now() - 3 * 365 * 86_400_000).toISOString()],
    ['Pricing sync, today', new Date().toISOString()],
  ] as const) {
    const created = await ama.post('/api/tables/meeting_notes/records', {
      data: { template: null, fields: { title, meeting_at: at } },
    })
    expect(created.status()).toBe(201)
    written.push(((await created.json()) as { id: string | number }).id)
  }
  const titles = async (): Promise<readonly string[]> =>
    (await listRecords(ama, 'meeting_notes')).map((r) => String(r.fields['title']))
  try {
    // The daily sweep removes the note past the two years notes are kept, and only that one
    const swept = await ama.post('/api/internal/tables/retention-due', {
      headers: { 'X-Internal-Scheduler-Token': SCHEDULER_TOKEN },
    })
    expect(swept.status()).toBeLessThan(300)
    await expect.poll(titles).not.toContain('Kick-off, three years ago')
    expect(await titles()).toContain('Pricing sync, today')
  } finally {
    for (const id of written) await ama.delete(`/api/tables/meeting_notes/records/${id}`)
  }
}

/** APP-TEMPLATE-PROJECTS-091 — ADM-10 */
async function expectSecurityStreamExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toMatch(/activity log/i)
}

/** APP-TEMPLATE-PROJECTS-092 — ADM-11 */
async function expectAdminApiExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toContain('/api/admin/')
}

/** APP-TEMPLATE-PROJECTS-093 — ADM-12 */
async function expectWorkHandedOver(url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const assignee = async (title: string): Promise<string> =>
    JSON.stringify((await recordBy(ama, 'tasks', ['title', title])).fields['assignee'])
  const owner = async (name: string): Promise<string> =>
    JSON.stringify((await recordBy(ama, 'projects', ['name', name])).fields['owner'])
  const [leoId, amaId] = await Promise.all(
    [LEO, AMA].map(async (email) => {
      const session = (await (
        await (await apiAs(url, email)).get('/api/auth/get-session')
      ).json()) as {
        user: { id: string }
      }
      return session.user.id
    })
  )
  const openOfLeo = [
    'Draft homepage copy',
    'Pick the hero illustration',
    'Recruit ten beta testers',
  ]
  try {
    // Leo leaves: Ama hands his open tasks and his projects over to herself
    const run = await ama.post('/api/automations/hand-over-work/trigger', {
      data: { from: LEO, to: AMA },
    })
    expect(run.status()).toBeLessThan(300)
    for (const title of openOfLeo) {
      await expect.poll(() => assignee(title), { timeout: 20_000 }).toContain(String(amaId))
    }
    expect(await owner('Customer onboarding emails')).toContain(String(amaId))
    // What he finished stays his
    expect(await assignee('Share the findings')).toContain(String(leoId))
    // Only an admin hands work over
    const asLeo = await (
      await apiAs(url, LEO)
    ).post('/api/automations/hand-over-work/trigger', {
      data: { from: AMA, to: LEO },
    })
    expect(asLeo.status()).toBe(404)
  } finally {
    for (const title of openOfLeo) {
      const task = await recordBy(ama, 'tasks', ['title', title])
      await ama.patch(`/api/tables/tasks/records/${task.id}`, {
        data: { fields: { assignee: leoId } },
      })
    }
    for (const name of ['Customer onboarding emails', 'User research round']) {
      const project = await recordBy(ama, 'projects', ['name', name])
      await ama.patch(`/api/tables/projects/records/${project.id}`, {
        data: { fields: { owner: leoId } },
      })
    }
  }
}

/** A password sign-in sent from the request context's own address. */
const signInAs = (api: APIRequestContext, email: string) =>
  api.post('/api/auth/sign-in/email', { data: { email, password: SEED_PASSWORD } })

/** APP-TEMPLATE-PROJECTS-108 — ADM-08 */
async function expectAdminsOnTheOfficeNetwork(url: string): Promise<void> {
  // A session is bound to the address it signed in from, so each person here signs in afresh
  // from a given address (one proxy hop is trusted), never through the cached sessions
  const from = (address: string) =>
    request.newContext({ baseURL: url, extraHTTPHeaders: { 'x-forwarded-for': address } })
  const office = await from('10.20.4.8')
  const outside = await from('198.51.100.7')
  try {
    // Ama, an admin, signs in from the office network, and her session reads the users there
    expect((await signInAs(office, AMA)).status()).toBe(200)
    expect((await office.get('/api/admin/users')).status()).toBe(200)
    // The same session, from any other address, counts for nothing: answered as no session is
    const elsewhere = (
      await office.get('/api/admin/users', { headers: { 'x-forwarded-for': '198.51.100.7' } })
    ).status()
    const noSession = await fetch(`${url}/api/admin/users`, {
      headers: { 'x-forwarded-for': '198.51.100.7' },
    })
    expect(elsewhere).not.toBe(200)
    expect(elsewhere).toBe(noSession.status)
    // And her password sign-in from outside the office is refused
    expect((await signInAs(outside, AMA)).status()).toBe(401)
    // A member is not held to the office: Leo signs in from outside and reads the projects
    expect((await signInAs(outside, LEO)).status()).toBe(200)
    expect((await outside.get('/api/tables/projects/records')).status()).toBe(200)
  } finally {
    await office.dispose()
    await outside.dispose()
  }
}

/** APP-TEMPLATE-PROJECTS-109 — ADM-09 */
async function expectGuestsHeldUntilEnrolled(page: Page, url: string): Promise<void> {
  // Noor, a guest with no second factor yet, signs in
  await signIn(page, url, NOOR)
  // The API answers her as it answers anyone it does not know
  expect((await page.request.get(`${url}/api/tables/projects/records`)).status()).toBe(404)
  // And every page sends her to her Account page, which tells her why
  await page.goto(`${url}/`)
  await expect(page).toHaveURL(/\/account$/)
  await expect(page.locator('main')).toContainText(/requires two-step verification/i)
  // A member is not held
  expect((await (await apiAs(url, LEO)).get('/api/tables/projects/records')).status()).toBe(200)
}

test.describe('US-TEMPLATE-PROJECTS-010: Administration and security', () => {
  // ADM-08 replays requests from other addresses, so the app believes one proxy hop
  const app = useSeededTemplate(() => ({
    TRUSTED_PROXY_HOPS: '1',
    SCIM_TOKEN,
    INTERNAL_SCHEDULER_TOKEN: SCHEDULER_TOKEN,
    SSO_SAML_CERT,
    ...mailpit.getSmtpEnv('team@larkspur.example', { fromName: 'Larkspur Labs' }),
  }))

  test(
    'APP-TEMPLATE-PROJECTS-084: ADM-03 · the activity log names Leo on the task he changed',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Leo changes the priority of Pick the hero illustration
      // WHEN: Ama reads the activity of the tasks
      // THEN: the update is there, by Leo Marchetti
      await expectActivityNamesLeo(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-085: ADM-04 · the console overview welcomes the admin and counts the people',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ama signed in
      // WHEN: she opens the console
      // THEN: Overview, Welcome Ama Owusu, and the users overview answers
      await expectConsoleOverview(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-086: ADM-01 · the template signs people in through the company SAML identity provider',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where auth.yaml declares the company SAML provider, its certificate read from SSO_SAML_CERT
      // WHEN: the company provider's metadata and the sign-in page are fetched
      // THEN: the metadata is served and the page offers Sign in with your company account
      await expectSamlSignIn(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-087: ADM-02 · the template lets the identity provider list and add people over SCIM',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where auth.scim reads its token from SCIM_TOKEN
      // WHEN: the provider lists the users
      // THEN: Leo is among them
      await expectScim(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-088: ADM-05 · a person with a larkspur.example address joins on her own as a member, while sign-up stays closed to every other address',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where auth.domains claims larkspur.example for the member role and a page sets a new password
      // WHEN: an outside address and a larkspur.example address sign up
      // THEN: the outsider is refused; the newcomer is mailed her password link and listed as a member
      await expectDomainClaimed(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-089: ADM-06 · the admin searches the content of every table from the console, which a member cannot',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, whose tables are searchable for the admin
      // WHEN: Ama, then Leo, search the console for illustration
      // THEN: Ama finds Pick the hero illustration, Leo is answered 404
      await expectAdminSearchFindsRecords(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-090: ADM-07 · meeting notes are kept two years from their meeting, then the daily sweep removes them',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where meeting_notes keeps its notes 730 days after meeting_at
      // WHEN: a note three years old and one from today are written, and the retention sweep runs
      // THEN: the old note is gone and today's stays
      await expectOldMeetingNotesSwept(app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-PROJECTS-091: ADM-10 · the template tells, in its own notes, how to stream its activity log to a security tool',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the security note
      // WHEN: the template part of its notes are read
      // THEN: it speaks of the activity log
      await expectSecurityStreamExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-PROJECTS-092: ADM-11 · the template tells, in its own notes, what the admin API reads',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the admin API note
      // WHEN: the template part of its notes are read
      // THEN: it names /api/admin/
      await expectAdminApiExplained()
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-093: ADM-12 · when a person leaves, the admin hands her open tasks and her projects to someone else in one run',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, which declares the admin's hand-over-work automation, its inputs from and to
      // WHEN: Ama hands Leo's work to herself, and Leo tries the same
      // THEN: Leo's open tasks and projects are Ama's, his done task stays his, and Leo is answered 404
      await expectWorkHandedOver(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-109: ADM-09 · every guest must enrol a second factor: until she does, the API answers her 404 and every page sends her to /account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where auth.twoFactor.required names the viewer role and /account as its enrolment page
      // WHEN: Noor, a guest with no second factor, signs in
      // THEN: the records answer her 404, Home sends her to /account which says why, and Leo is not held
      await expectGuestsHeldUntilEnrolled(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-108: ADM-08 · the template keeps admin sessions to the office network 10.20.0.0/16 and this machine: from any other address an admin request is answered as one with no session',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where auth.networkAccess lets the admin role in from 10.20.0.0/16, 127.0.0.1 and ::1 only
      // WHEN: Ama signs in from the office and reads the users there and from elsewhere, then signs in from elsewhere
      // THEN: the office read answers 200, the other one as no session, the outside sign-in 401, and Leo is not held
      await expectAdminsOnTheOfficeNetwork(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-ADM-REGRESSION: administration as the template ships it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-PROJECTS-108: admin sessions on the office network', async () => {
        await expectAdminsOnTheOfficeNetwork(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-109: guests held until enrolled', async () => {
        await expectGuestsHeldUntilEnrolled(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-087: people over SCIM', async () => {
        await expectScim(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-088: the claimed domain', async () => {
        await expectDomainClaimed(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-090: the retention sweep', async () => {
        await expectOldMeetingNotesSwept(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-093: work handed over', async () => {
        await expectWorkHandedOver(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-084: the activity log', async () => {
        await expectActivityNamesLeo(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-085: the console overview', async () => {
        await expectConsoleOverview(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-086: SAML sign-in', async () => {
        await expectSamlSignIn(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-089: the admin search', async () => {
        await expectAdminSearchFindsRecords(app.url())
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-PROJECTS-091 and 092
    }
  )
})
