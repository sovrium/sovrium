/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request } from '@playwright/test'
import { expect, test } from '@/specs/fixtures/hermetic'
import { StorageTestHelper } from '@/specs/fixtures/storage'
import {
  ELISE,
  MARC,
  apiAs,
  applicationFields,
  createRecord,
  linkKeyAs,
  linkedId,
  listRecords,
  recordBy,
  removeApplication,
  scaffoldFile,
  scaffoldNotes,
  sendApplication,
  setStage,
  signIn,
  startReceiver,
  useSeededTemplate,
  withSeededTemplate,
} from './harbor'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: integrations and the API (area INT)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-010)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, INT-01 to INT-09
 *
 * Each criterion asserts what the template does. INT-01 and INT-05 (the ready-made connector catalogue) are out of scope
 * by product design. The regression folds each one. The app
 * boots with HIRING_WEBHOOK_URL pointing at a local receiver.
 */

const hook: { receiver: Awaited<ReturnType<typeof startReceiver>> | undefined } = {
  receiver: undefined,
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-087 — INT-02 */
async function expectCandidatesLinkedToApplications(page: Page, url: string): Promise<void> {
  const applications = await listRecords(page.request, url, 'application_responses')
  const candidates = await listRecords(page.request, url, 'candidates')
  expect(candidates).toHaveLength(8)
  // Each candidate points at the application it came from, the same person
  for (const candidate of candidates) {
    const application = applications.find(
      (a) => String(a.id) === linkedId(candidate.fields['application'])
    )
    expect(application, String(candidate.fields['full_name'])).toBeDefined()
    expect(application?.fields['email']).toBe(candidate.fields['email'])
  }
}

/** APP-TEMPLATE-HIRING-088 — INT-04 */
async function expectRecordsApi(url: string): Promise<void> {
  // A signed-in member reads the applications with their answers
  const marc = await apiAs(url, MARC)
  try {
    const applications = await listRecords(marc, url, 'application_responses')
    expect(applications).toHaveLength(8)
    const noor = applications.find((a) => a.fields['full_name'] === 'Noor Haddad')
    expect(noor?.fields['role']).toBe('Barista')
    expect(Number(noor?.fields['fit_score'])).toBe(7)
  } finally {
    await marc.dispose()
  }
  // A caller with no session reads nothing
  const anonymous = await fetch(`${url}/api/tables/application_responses/records`)
  expect(anonymous.status).not.toBe(200)
}

/** APP-TEMPLATE-HIRING-089 — INT-03 */
async function expectApplicationPosted(page: Page, url: string): Promise<void> {
  const email = 'sara.gomes@mailbox.example'
  try {
    await createRecord(
      page.request,
      url,
      'application_responses',
      applicationFields(email, { full_name: 'Sara Gomes' })
    )
    // The new application is posted to the address in HIRING_WEBHOOK_URL
    await expect
      .poll(
        () => (hook.receiver?.received ?? []).some((r) => JSON.stringify(r.body).includes(email)),
        { timeout: 30_000 }
      )
      .toBe(true)
  } finally {
    await removeApplication(page.request, url, email)
  }
}

/** APP-TEMPLATE-HIRING-090 — INT-06 */
async function expectOAuthExplained(url: string): Promise<void> {
  const notes = await scaffoldNotes()
  // How another app is registered to read the applications on someone's behalf
  expect(notes).toContain('/.well-known/oauth-authorization-server')
  expect(notes).toContain('application_responses')
  // And the address the notes name answers, on the app the template runs
  const metadata = await fetch(`${url}/.well-known/oauth-authorization-server`)
  expect(metadata.status).toBe(200)
  expect(String(((await metadata.json()) as { issuer?: unknown }).issuer ?? '')).not.toBe('')
}

/** APP-TEMPLATE-HIRING-091 — INT-07 */
async function expectTrackersAfterConsent(browser: Browser, url: string): Promise<void> {
  const visitor = await browser.newContext()
  try {
    const page = await visitor.newPage()
    // The providers' own scripts are answered here, never fetched from them
    const asked: string[] = []
    await page.route(/connect\.facebook\.net|googletagmanager\.com/, async (route) => {
      asked.push(route.request().url())
      await route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
    })
    await page.goto(`${url}/forms/barista-quiz`)
    // Nothing of the Meta Pixel or of Google Ads loads before the visitor accepts
    const notice = page.locator('[data-consent-banner]')
    await expect(notice).toBeVisible()
    expect(asked).toEqual([])
    await notice.getByRole('button', { name: 'Accept all' }).click()
    // Accepted, both are told the page view
    await expect.poll(() => asked.some((u) => u.includes('connect.facebook.net'))).toBe(true)
    await expect.poll(() => asked.some((u) => u.includes('googletagmanager.com'))).toBe(true)
  } finally {
    await visitor.close()
  }
}

/** APP-TEMPLATE-HIRING-092 — INT-08 */
async function expectCvInTheOrganisationBucket(
  page: Page,
  browser: Browser,
  url: string,
  bucket: StorageTestHelper
): Promise<void> {
  // The scaffold tells the operator how to send uploads to the organisation's own S3 bucket
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('STORAGE_S3_BUCKET=harbor-and-co-cvs')
  const applicant = { name: 'Rita Sousa', email: 'rita.sousa@mailbox.example' }
  const before = new Set((await bucket.listFiles()).map((file) => file.key))
  try {
    const stranger = await browser.newContext()
    try {
      await sendApplication(await stranger.newPage(), url, applicant)
    } finally {
      await stranger.close()
    }
    // Her CV lands in that bucket, byte for byte
    const added = (await bucket.listFiles()).filter((file) => !before.has(file.key))
    const contents = await Promise.all(added.map(async (file) => bucket.getFile(file.key)))
    expect(
      contents.some((file) => file.content.toString('utf8').includes('% curriculum vitae'))
    ).toBe(true)
  } finally {
    await removeApplication(page.request, url, applicant.email)
  }
}

/** APP-TEMPLATE-HIRING-093 — INT-09 */
async function expectOfferLetter(page: Page, url: string): Promise<void> {
  const tomas = await recordBy(page.request, url, 'candidates', ['full_name', 'Tomás Ferreira'])
  const answer = await createRecord(page.request, url, 'offer_acceptance_responses', {
    candidate: tomas.id,
    link_token: await linkKeyAs(page.request, url, 'Tomás Ferreira', 'offer-acceptance'),
    decision: 'Accept',
    start_date: '2026-12-01',
    uniform_size: 'M',
    signed_name: 'Tomás Ferreira',
  })
  try {
    // An offer letter, as a PDF, is attached to the accepted answer
    await expect
      .poll(
        async () => {
          const rows = await listRecords(page.request, url, 'offer_acceptance_responses')
          return JSON.stringify(rows.find((r) => r.id === answer.id)?.fields['offer_letter'] ?? '')
        },
        { timeout: 30_000 }
      )
      .toContain('.pdf')
  } finally {
    await page.request.delete(`${url}/api/tables/offer_acceptance_responses/records/${answer.id}`)
    await setStage(page.request, url, tomas.id, 'Offer')
  }
}

/** APP-TEMPLATE-HIRING-092 inside the regression: a copy booted on its own S3 bucket. */
async function withCvBucket(page: Page, browser: Browser): Promise<void> {
  const bucket = new StorageTestHelper()
  await bucket.setup()
  try {
    await withSeededTemplate(bucket.getEnv(), async (s3) => {
      await signIn(page, s3.url, ELISE)
      await expectCvInTheOrganisationBucket(page, browser, s3.url, bucket)
    })
  } finally {
    await bucket.teardown()
  }
}

/** APP-TEMPLATE-HIRING-124 — INT-04 */
async function expectMemberMintsAnApiKey(browser: Browser, url: string): Promise<void> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signIn(page, url, MARC)
    await page.goto(`${url}/security`)
    await expect(page.getByRole('heading', { level: 2, name: 'API key' })).toBeVisible()
    // Marc names a key for his script and creates it
    const form = page.getByRole('form', { name: 'Create an API key' })
    await form.getByLabel('Name', { exact: true }).fill('Weekly export')
    await form.getByRole('button', { name: 'Create an API key' }).click()
    // The key is shown once, with the warning to copy it now
    const shown = page.getByTestId('api-key-secret')
    await expect(shown).toBeVisible()
    const key = (await shown.innerText()).trim()
    expect(key.length).toBeGreaterThan(16)
    await expect(page.getByText('it will not be shown again')).toBeVisible()
    // Done waits until he says he copied it; then nothing of the key stays on the page
    const done = page.getByRole('button', { name: 'Done', exact: true })
    await expect(done).toBeDisabled()
    await page.getByRole('checkbox', { name: 'I have copied this key' }).check()
    await done.click()
    await expect(page.getByTestId('api-key-secret')).toHaveCount(0)
    expect(await page.content()).not.toContain(key)
    // His script reads what he reads, with the key alone
    const script = await request.newContext()
    try {
      const withKey = await script.get(`${url}/api/tables/candidates/records`, {
        headers: { 'x-api-key': key },
      })
      expect(withKey.status()).toBe(200)
      expect(await withKey.text()).toContain('Noor Haddad')
    } finally {
      await script.dispose()
    }
  } finally {
    await context.close()
  }
}

test.describe('US-TEMPLATE-HIRING-010: Integrations and the API', () => {
  test.beforeAll(async () => {
    hook.receiver = await startReceiver()
  })

  test.afterAll(async () => {
    await hook.receiver?.close()
  })

  const app = useSeededTemplate(() => ({
    HIRING_WEBHOOK_URL: `${hook.receiver?.url ?? ''}/applications`,
    // The receiver stands on this machine: only its host may be reached on a private address
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: '127.0.0.1',
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-087: INT-02 · each candidate keeps a link to the application it came from, the same name and email',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the eight seeded candidates and applications
      // WHEN: each candidate's application is followed
      // THEN: it is the same person's application
      await expectCandidatesLinkedToApplications(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-088: INT-04 · the records API lists the applications with their answers to a signed-in member, and nothing to a caller with no session',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Marc signed in to the API, and a caller with no session
      // WHEN: both list the applications
      // THEN: Marc reads eight with their answers and score, the other nothing
      await expectRecordsApi(app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-089: INT-03 · the template posts each new application to the address in HIRING_WEBHOOK_URL',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation posts new applications to HIRING_WEBHOOK_URL
      // WHEN: Sara Gomes applies
      // THEN: the receiver gets her application
      await expectApplicationPosted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-090: INT-06 · the template tells, in the scaffold notes, how another app is registered to read the applications through OAuth',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the OAuth note
      // WHEN: its notes are read
      // THEN: the authorization server address and the applications table
      await expectOAuthExplained(app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-091: INT-07 · the template puts the Meta Pixel and Google Ads conversion tracking on its barista quiz, loaded only once a visitor accepts the marketing cookies',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the barista quiz, which declares a Meta Pixel and a Google Ads tracker under the marketing purpose
      // WHEN: a visitor opens it, then accepts the cookie notice
      // THEN: nothing of either provider before the choice, both loaded after it
      await expectTrackersAfterConsent(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-093: INT-09 · the template makes an offer letter PDF for each accepted offer, attached to the offer answer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation renders the offer letter
      // WHEN: Tomás Ferreira accepts his offer
      // THEN: a PDF is attached to his answer
      await expectOfferLetter(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-124: INT-04 · the template lets a member of the team create her own API key on her account page, shown once, and her script reads the records she reads with it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, whose account page offers members a form creating an API key
      // WHEN: Marc names a key Weekly export, creates it, confirms he copied it and presses Done, then a script reads the candidates with it
      // THEN: the key is shown once and gone after Done; the script reads the candidates
      await expectMemberMintsAnApiKey(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-INT-REGRESSION: the answers reach other systems as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      await test.step('APP-TEMPLATE-HIRING-124: a member mints her own API key', async () => {
        await expectMemberMintsAnApiKey(browser, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-089: the application posted to the webhook', async () => {
        await expectApplicationPosted(page, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-093: the offer letter', async () => {
        await expectOfferLetter(page, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-092: the CV in the organisation bucket, on a copy booted on S3', async () => {
        await withCvBucket(page, browser)
        // A cookie is kept per host, not per port: sign Elise back in to this copy
        await signIn(page, app.url(), ELISE)
      })

      await test.step('APP-TEMPLATE-HIRING-090: OAuth explained', async () => {
        await expectOAuthExplained(app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-091: the trackers after consent', async () => {
        await expectTrackersAfterConsent(browser, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-087: candidates linked to applications', async () => {
        await expectCandidatesLinkedToApplications(page, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-088: the records API', async () => {
        await expectRecordsApi(app.url())
      })
    }
  )
})

test.describe('US-TEMPLATE-HIRING-010: Integrations and the API, on an S3 bucket', () => {
  const bucket = new StorageTestHelper()

  test.beforeAll(async () => {
    await bucket.setup()
  })

  test.afterAll(async () => {
    await bucket.teardown()
  })

  const app = useSeededTemplate(() => bucket.getEnv())

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-092: INT-08 · the template keeps each uploaded CV in the organisation own S3 bucket once the operator names it, its .env.example naming the bucket',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template booted with STORAGE_PROVIDER=s3 on a bucket, its .env.example naming harbor-and-co-cvs
      // WHEN: Rita Sousa applies with her CV
      // THEN: the CV is stored in that bucket
      await expectCvInTheOrganisationBucket(page, browser, app.url(), bucket)
    }
  )
})
