/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ELISE,
  MARC,
  PAUL,
  SEED_PASSWORD,
  SOFIA,
  apiAs,
  linkKeyAs,
  linkedId,
  linksSentFor,
  listRecords,
  recordBy,
  signIn,
  useSeededTemplate,
  withSeededTemplate,
} from './harbor'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: access and sign-in (area ACC)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-008)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, ACC-01 to ACC-05
 *
 * Each criterion asserts what the template does, FRM-49 (a referral confirmed by
 * a mailed sign-in link) included, and the regression folds each one.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-077 — ACC-01 */
async function expectTwoFactorOffered(browser: Browser, url: string): Promise<void> {
  const context = await browser.newContext()
  const page = await context.newPage()
  try {
    // Marc, a member, opens the template's own Two-step sign-in page
    await signIn(page, url, MARC)
    await page.goto(`${url}/security`)
    await expect(page.getByRole('heading', { level: 1, name: 'Two-step sign-in' })).toBeVisible()
    // He turns it on with his password, and the page gives him the key for his authenticator app
    await page.locator('main input[type="password"]').first().fill(SEED_PASSWORD)
    await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click()
    const code = page.locator('input[autocomplete="one-time-code"], input[name="code"]').first()
    await expect(code).toBeVisible()
    const secret = (await page.locator('main').innerText()).match(/\b([A-Z2-7]{16,})\b/)?.[1] ?? ''
    expect(secret).not.toBe('')
    // The first code from that key confirms it
    await code.fill(totpFromUri(`otpauth://totp/Harbor?secret=${secret}`))
    await page
      .getByRole('button', { name: /verify/i })
      .last()
      .click()
    await expect
      .poll(
        async () =>
          (
            (await (await page.request.get(`${url}/api/auth/get-session`)).json()) as {
              user?: { twoFactorEnabled?: boolean }
            } | null
          )?.user?.twoFactorEnabled,
        { timeout: 15_000 }
      )
      .toBe(true)
  } finally {
    await page.request.post(`${url}/api/auth/two-factor/disable`, {
      data: { password: SEED_PASSWORD },
    })
    await context.close()
  }
}

/** APP-TEMPLATE-HIRING-078 — ACC-03 */
async function expectInterviewNotesForInterviewersOnly(url: string): Promise<void> {
  const elise = await apiAs(url, ELISE)
  const marc = await apiAs(url, MARC)
  // The session read answers null until the session is there: wait for Marc's id
  let marcId = ''
  await expect
    .poll(
      async () =>
        (marcId = String(
          (
            (await (await marc.get(`${url}/api/auth/get-session`)).json()) as {
              user?: { id?: string }
            } | null
          )?.user?.id ?? ''
        )),
      { timeout: 15_000 }
    )
    .not.toBe('')
  const noorNotes = async (): Promise<unknown> =>
    (await listRecords(marc, url, 'candidates')).find(
      (c) => c.fields['full_name'] === 'Noor Haddad'
    )?.fields['interview_notes']
  try {
    // Marc reads the eight candidates, but not the interviewers' notes on them
    expect(await listRecords(marc, url, 'candidates')).toHaveLength(8)
    expect(await noorNotes()).toBeUndefined()
    // Elise puts him in the Interviewers group: the notes are his to read
    const joined = await elise.put(`${url}/api/admin/users/${marcId}/groups`, {
      data: { groups: ['interviewers'] },
    })
    expect(joined.status()).toBe(200)
    expect(String(await noorNotes())).toContain('latte art')
  } finally {
    await elise.put(`${url}/api/admin/users/${marcId}/groups`, { data: { groups: [] } })
    await elise.dispose()
    await marc.dispose()
  }
}

/** APP-TEMPLATE-HIRING-079 — ACC-04 */
async function expectRefereeEmailForAdmins(url: string): Promise<void> {
  const marc = await apiAs(url, MARC)
  try {
    // A member reads the candidates without their referee's address
    const candidates = await listRecords(marc, url, 'candidates')
    expect(candidates).toHaveLength(8)
    for (const candidate of candidates) {
      expect(candidate.fields, String(candidate.fields['full_name'])).not.toHaveProperty(
        'referee_email'
      )
    }
  } finally {
    await marc.dispose()
  }
}

/** APP-TEMPLATE-HIRING-080 — ACC-05 */
async function expectReferrerFromTheAccount(page: Page, url: string): Promise<void> {
  await signIn(page, url, MARC)
  await page.goto(`${url}/forms/staff-referral`)
  // The referrer's email comes from the account Marc signed in with: a form reads the account's id
  // and email, not its name
  await expect(page.locator('form [name="referrer_email"]')).toHaveValue(MARC)
}

/** APP-TEMPLATE-HIRING-103 — ACC-02 */
async function expectAccountantHeldUntilEnrolled(page: Page, url: string): Promise<void> {
  // Paul, the group's accountant, has no second factor yet, and signs in (through a client of
  // his own, so no earlier session of the page can stand in for his)
  const paul = await apiAs(url, PAUL)
  try {
    // The API answers him as it answers anyone it does not know
    expect((await paul.get(`${url}/api/tables/candidates/records`)).status()).toBe(404)
  } finally {
    await paul.dispose()
  }
  // And every page sends him to the security page to enrol
  await signIn(page, url, PAUL)
  await page.goto(`${url}/`)
  await expect(page).toHaveURL(/\/security$/)
  // While Elise, an admin, is not held
  const elise = await apiAs(url, ELISE)
  try {
    expect((await elise.get(`${url}/api/tables/candidates/records`)).status()).toBe(200)
  } finally {
    await elise.dispose()
  }
}

/** APP-TEMPLATE-HIRING-107 — FRM-49 */
async function expectReferralAfterAMailedLink(
  browser: Browser,
  url: string,
  output: () => string
): Promise<void> {
  // The staff referral form asks a visitor with no session to sign in
  const anonymous = await fetch(`${url}/forms/staff-referral`, { redirect: 'manual' })
  expect(anonymous.status).toBeGreaterThanOrEqual(300)
  expect(anonymous.status).toBeLessThan(400)
  expect(anonymous.headers.get('location') ?? '').toContain('/sign-in')
  // Marc asks for a sign-in link, mailed to his address (written to the log with no mail server)
  const asked = await fetch(`${url}/api/auth/sign-in/magic-link`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: MARC, callbackURL: '/forms/staff-referral' }),
  })
  expect(asked.status).toBe(200)
  let link = ''
  await expect
    .poll(
      () => {
        const at = output().lastIndexOf(`To: ${MARC}`)
        const found = at < 0 ? null : /https?:\/\/\S*magic-link\/verify\S*/.exec(output().slice(at))
        link = found === null ? '' : found[0]
        return link
      },
      { timeout: 30_000 }
    )
    .not.toBe('')
  // The link proves the address is his: it signs him in, onto the referral form. It is
  // followed through the API, on the test server's own address, so no browser port rule applies
  const context = await browser.newContext()
  try {
    const verify = new URL(link)
    const signedIn = await context.request.get(`${url}${verify.pathname}${verify.search}`, {
      maxRedirects: 0,
    })
    expect(signedIn.status()).toBeGreaterThanOrEqual(300)
    expect(signedIn.status()).toBeLessThan(400)
    expect(signedIn.headers()['location'] ?? '').toContain('/forms/staff-referral')
    const form = await context.request.get(`${url}/forms/staff-referral`, { maxRedirects: 0 })
    expect(form.status()).toBe(200)
    expect(await form.text()).toContain('Refer someone you know')
  } finally {
    await context.close()
  }
}

/** A one-time code of the authenticator app, from the secret of an `otpauth://` link (RFC 6238). */
function totpFromUri(uri: string): string {
  const secret = new URL(uri).searchParams.get('secret') ?? ''
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const bits = [...secret.replace(/=+$/, '').toUpperCase()]
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0'))
    .join('')
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)))
  const hmac = createHmac('sha1', key).update(counter).digest()
  const offset = (hmac.at(-1) ?? 0) & 0xf
  const code = (hmac.readUInt32BE(offset) & 0x7f_ff_ff_ff) % 1_000_000
  return String(code).padStart(6, '0')
}

// What each form posts from a link: the key it carried, never a candidate
const offerAnswer = (key: Readonly<Record<string, string>>) => ({
  ...key,
  decision: 'Accept',
  start_date: '2026-12-01',
  uniform_size: 'M',
  signed_name: 'Tomás Ferreira',
})
const referenceAnswer = (key: Readonly<Record<string, string>>, name: string) => ({
  ...key,
  referee_name: name,
  referee_email: 'someone@elsewhere.example',
  relationship: 'Manager',
  reliability: 1,
  would_rehire: 'No',
  rehire_concern: 'Never on time.',
})

/** APP-TEMPLATE-HIRING-117 — ACC-04 */
async function expectForgedLinksChangeNothing(url: string): Promise<void> {
  const elise = await apiAs(url, ELISE)
  const tomas = await recordBy(elise, url, 'candidates', ['full_name', 'Tomás Ferreira'])
  const grace = await recordBy(elise, url, 'candidates', ['full_name', 'Grace Mensah'])
  const post = (form: string, answers: Readonly<Record<string, unknown>>) =>
    fetch(`${url}/api/forms/${form}/submissions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(answers),
    })
  const referencesBy = async (name: string) =>
    (await listRecords(elise, url, 'reference_responses')).filter(
      (r) => r.fields['referee_name'] === name
    )
  const offerAnswers = async () =>
    (await listRecords(elise, url, 'offer_acceptance_responses')).filter(
      (r) => r.fields['signed_name'] === 'Tomás Ferreira'
    )
  try {
    // A stranger who edits a link sends a key that is nobody's, or none, and types a
    // candidate's id in beside it: each is answered as a referee with the real link is
    const forged = [
      await post('offer-acceptance', {
        ...offerAnswer({ link_token: 'not-his-key' }),
        candidate: String(tomas.id),
      }),
      await post('offer-acceptance', offerAnswer({})),
      await post('reference', {
        ...referenceAnswer({ link_token: 'not-her-key' }, 'Mallory Grey'),
        candidate: String(grace.id),
      }),
      await post('reference', {
        ...referenceAnswer({}, 'Trudy Vance'),
        candidate: String(grace.id),
      }),
    ]
    expect(forged.map((response) => response.ok)).toEqual([true, true, true, true])
    // The forged answers are taken out, linked to nobody, and Tomás is still at Offer,
    // with no approval asked for him
    await expect
      .poll(
        async () =>
          [
            ...(await referencesBy('Mallory Grey')),
            ...(await referencesBy('Trudy Vance')),
            ...(await offerAnswers()),
          ].length,
        { timeout: 30_000 }
      )
      .toBe(0)
    expect(
      (await recordBy(elise, url, 'candidates', ['full_name', 'Tomás Ferreira'])).fields['stage']
    ).toBe('Offer')
    const approvals = await elise.get(`${url}/api/automations/approvals?status=pending`)
    expect(JSON.stringify(await approvals.json())).not.toContain('Tomás Ferreira')
    // The links the template sent, carrying the key alone, still work, answered the same way
    const genuine = [
      await post(
        'offer-acceptance',
        offerAnswer({
          link_token: await linkKeyAs(elise, url, 'Tomás Ferreira', 'offer-acceptance'),
        })
      ),
      await post(
        'reference',
        referenceAnswer(
          { link_token: await linkKeyAs(elise, url, 'Grace Mensah', 'reference') },
          'Olivia Brandt'
        )
      ),
    ]
    expect(genuine.map((response) => response.status)).toEqual([
      forged[0]?.status,
      forged[2]?.status,
    ])
    await expect
      .poll(
        async () =>
          (await recordBy(elise, url, 'candidates', ['full_name', 'Tomás Ferreira'])).fields[
            'stage'
          ],
        { timeout: 30_000 }
      )
      .toBe('Hired')
    // Each kept answer is linked to the candidate its key names
    await expect
      .poll(
        async () => ({
          offer: (await offerAnswers()).map((r) => linkedId(r.fields['candidate'])),
          reference: (await referencesBy('Olivia Brandt')).map((r) =>
            linkedId(r.fields['candidate'])
          ),
        }),
        { timeout: 30_000 }
      )
      .toEqual({ offer: [String(tomas.id)], reference: [String(grace.id)] })
  } finally {
    for (const r of await offerAnswers()) {
      await elise.delete(`${url}/api/tables/offer_acceptance_responses/records/${r.id}`)
    }
    for (const r of await referencesBy('Olivia Brandt')) {
      await elise.delete(`${url}/api/tables/reference_responses/records/${r.id}`)
    }
    await elise.patch(`${url}/api/tables/candidates/records/${tomas.id}`, {
      data: { fields: { stage: 'Offer' } },
    })
    await elise.dispose()
  }
}

/** A version-4 UUID: the shape of a key the engine drew at random for a mailed link. */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** APP-TEMPLATE-HIRING-125 — ACC-04 */
async function expectEachLinkKeepsToItsForm(url: string): Promise<void> {
  const elise = await apiAs(url, ELISE)
  const tomas = await recordBy(elise, url, 'candidates', ['full_name', 'Tomás Ferreira'])
  const post = (form: string, answers: Readonly<Record<string, unknown>>) =>
    fetch(`${url}/api/forms/${form}/submissions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(answers),
    })
  const referencesBy = async (name: string) =>
    (await listRecords(elise, url, 'reference_responses')).filter(
      (r) => r.fields['referee_name'] === name
    )
  const offerAnswers = async () =>
    (await listRecords(elise, url, 'offer_acceptance_responses')).filter(
      (r) => r.fields['signed_name'] === 'Tomás Ferreira'
    )
  try {
    // Tomás, at Offer, was mailed a reference link (to his referee) and an offer link (to him)
    const referenceKey = await linkKeyAs(elise, url, 'Tomás Ferreira', 'reference')
    const offerKey = await linkKeyAs(elise, url, 'Tomás Ferreira', 'offer-acceptance')
    expect(referenceKey).not.toBe(offerKey)
    // His referee answers his offer with the key of the reference link, and Tomás writes
    // himself a reference with the key of the offer link: both are acknowledged as any answer is
    expect((await post('offer-acceptance', offerAnswer({ link_token: referenceKey }))).ok).toBe(
      true
    )
    expect(
      (await post('reference', referenceAnswer({ link_token: offerKey }, 'Peter Quince'))).ok
    ).toBe(true)
    // And both are taken out: Tomás stays at Offer, with no reference from Peter Quince
    await expect
      .poll(
        async () => [...(await offerAnswers()), ...(await referencesBy('Peter Quince'))].length,
        {
          timeout: 30_000,
        }
      )
      .toBe(0)
    expect(
      (await recordBy(elise, url, 'candidates', ['full_name', 'Tomás Ferreira'])).fields['stage']
    ).toBe('Offer')
    // While the reference link, used for a reference, still links one to Tomás
    expect(
      (await post('reference', referenceAnswer({ link_token: referenceKey }, 'Viola Hart'))).ok
    ).toBe(true)
    await expect
      .poll(
        async () => (await referencesBy('Viola Hart')).map((r) => linkedId(r.fields['candidate'])),
        { timeout: 30_000 }
      )
      .toEqual([String(tomas.id)])
  } finally {
    for (const r of await offerAnswers()) {
      await elise.delete(`${url}/api/tables/offer_acceptance_responses/records/${r.id}`)
    }
    for (const r of await referencesBy('Viola Hart')) {
      await elise.delete(`${url}/api/tables/reference_responses/records/${r.id}`)
    }
    await elise.patch(`${url}/api/tables/candidates/records/${tomas.id}`, {
      data: { fields: { stage: 'Offer' } },
    })
    await elise.dispose()
  }
}

/** APP-TEMPLATE-HIRING-126 — ACC-04 */
async function expectKeysDrawnAtRandom(url: string): Promise<void> {
  const elise = await apiAs(url, ELISE)
  const amara = await recordBy(elise, url, 'candidates', ['full_name', 'Amara Diallo'])
  const lena = await recordBy(elise, url, 'candidates', ['full_name', 'Lena Vogt'])
  const referenceKeysOf = async (id: string | number) =>
    (await linksSentFor(elise, url, String(id)))
      .filter((link) => link.fields['form'] === 'reference')
      .map((link) => String(link.id))
  try {
    // Amara and Lena reach Reference check in the same moment, with no secret configured
    await Promise.all(
      [amara, lena].map((candidate) =>
        elise.patch(`${url}/api/tables/candidates/records/${candidate.id}`, {
          data: { fields: { stage: 'Reference check' } },
        })
      )
    )
    // Each of their referees is mailed a link recorded as sent
    await expect
      .poll(
        async () => [
          (await referenceKeysOf(amara.id)).length,
          (await referenceKeysOf(lena.id)).length,
        ],
        { timeout: 30_000 }
      )
      .toEqual([1, 1])
    const keys = [...(await referenceKeysOf(amara.id)), ...(await referenceKeysOf(lena.id))]
    // Each key is a random identifier the engine drew when the link was sent, owing nothing
    // to the candidate, her application or the moment: two links sent together share none of it
    for (const key of keys) expect(key).toMatch(UUID_V4)
    expect(new Set(keys).size).toBe(2)
  } finally {
    await elise.patch(`${url}/api/tables/candidates/records/${amara.id}`, {
      data: { fields: { stage: 'New' } },
    })
    await elise.patch(`${url}/api/tables/candidates/records/${lena.id}`, {
      data: { fields: { stage: 'Screening' } },
    })
    for (const id of [amara.id, lena.id]) {
      for (const link of await linksSentFor(elise, url, String(id))) {
        await elise.delete(`${url}/api/tables/candidate_links/records/${link.id}`)
      }
    }
    await elise.dispose()
  }
}

/** APP-TEMPLATE-HIRING-118 — ACC-04 */
async function expectAccountantReadsNewHiresOnly(page: Page, url: string): Promise<void> {
  // Paul, the accountant, enrols his second factor
  await signIn(page, url, PAUL)
  const enabled = await page.request.post(`${url}/api/auth/two-factor/enable`, {
    data: { password: SEED_PASSWORD },
  })
  expect(enabled.status()).toBe(200)
  const uri = String(((await enabled.json()) as { totpURI?: string }).totpURI ?? '')
  const verified = await page.request.post(`${url}/api/auth/two-factor/verify-totp`, {
    data: { code: totpFromUri(uri) },
  })
  expect(verified.ok()).toBe(true)
  try {
    // He reads no application, no reference and no candidate: payroll needs none of them
    for (const table of ['application_responses', 'reference_responses', 'candidates']) {
      const response = await page.request.get(`${url}/api/tables/${table}/records`)
      expect(response.status(), table).toBe(404)
    }
    // He reads the answers to the offers, Mateo Rossi's acceptance among them
    const offers = await page.request.get(`${url}/api/tables/offer_acceptance_responses/records`)
    expect(offers.status()).toBe(200)
    expect(await offers.text()).toContain('Mateo Rossi')
    // And his landing is the new hires, with no applicant's address on it
    await page.goto(`${url}/new-hires`)
    await expect(page.getByRole('heading', { level: 1, name: 'New hires' })).toBeVisible()
    await expect(page.locator('main')).toContainText('Mateo Rossi')
    await expect(page.locator('main')).not.toContainText('mailbox.example')
  } finally {
    await page.request.post(`${url}/api/auth/two-factor/disable`, {
      data: { password: SEED_PASSWORD },
    })
  }
}

/** Sign the page in as Paul and enrol his second factor; `run` reads as him; he is disabled again after. */
async function asEnrolledAccountant(
  page: Page,
  url: string,
  run: () => Promise<void>
): Promise<void> {
  await signIn(page, url, PAUL)
  const enabled = await page.request.post(`${url}/api/auth/two-factor/enable`, {
    data: { password: SEED_PASSWORD },
  })
  expect(enabled.status()).toBe(200)
  const uri = String(((await enabled.json()) as { totpURI?: string }).totpURI ?? '')
  const verified = await page.request.post(`${url}/api/auth/two-factor/verify-totp`, {
    data: { code: totpFromUri(uri) },
  })
  expect(verified.ok()).toBe(true)
  try {
    await run()
  } finally {
    await page.request.post(`${url}/api/auth/two-factor/disable`, {
      data: { password: SEED_PASSWORD },
    })
  }
}

/** APP-TEMPLATE-HIRING-120 — ACC-04 */
async function expectAccountantReadsAcceptedOffersOnly(page: Page, url: string): Promise<void> {
  await asEnrolledAccountant(page, url, async () => {
    // The records API answers him the accepted offers only: Mateo Rossi's, not Yuki Tanaka's decline
    const rows = await listRecords(page.request, url, 'offer_acceptance_responses')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.map((row) => row.fields['signed_name'])).toContain('Mateo Rossi')
    for (const row of rows) {
      expect(row.fields['decision'] ?? 'Accept').toBe('Accept')
      // What the payroll needs, and no reason, signature or link key
      expect(Object.keys(row.fields)).not.toContain('decline_reason')
      expect(Object.keys(row.fields)).not.toContain('offer_signature')
      expect(Object.keys(row.fields)).not.toContain('link_token')
    }
    expect(JSON.stringify(rows)).not.toContain('Yuki Tanaka')
    // A declined offer asked for by its id is not his either
    const elise = await apiAs(url, ELISE)
    try {
      const declined = await recordBy(elise, url, 'offer_acceptance_responses', [
        'signed_name',
        'Yuki Tanaka',
      ])
      const direct = await page.request.get(
        `${url}/api/tables/offer_acceptance_responses/records/${declined.id}`
      )
      expect(direct.status()).toBe(404)
    } finally {
      await elise.dispose()
    }
    // And New hires offers him no Declined tab and no decline
    await page.goto(`${url}/new-hires`)
    await expect(page.getByRole('heading', { level: 1, name: 'New hires' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Declined' })).toHaveCount(0)
    await expect(page.locator('main')).not.toContainText('Yuki Tanaka')
    await expect(page.locator('main')).not.toContainText('closer to home')
  })
}

/** APP-TEMPLATE-HIRING-121 — ACC-04 */
async function expectAccountantHomeLeadsToNewHires(page: Page, url: string): Promise<void> {
  await asEnrolledAccountant(page, url, async () => {
    // The app's address takes him to his own page, not to a page he may not read
    await page.goto(`${url}/`)
    await expect(page).toHaveURL(/\/new-hires$/)
    await expect(page.getByRole('heading', { level: 1, name: 'New hires' })).toBeVisible()
  })
}

/** APP-TEMPLATE-HIRING-123 — ACC-04 */
async function expectViewerReadsCommentsButWritesNone(url: string): Promise<void> {
  const elise = await apiAs(url, ELISE)
  const sofia = await apiAs(url, SOFIA)
  const noor = await recordBy(elise, url, 'candidates', ['full_name', 'Noor Haddad'])
  const thread = `${url}/api/tables/candidates/records/${noor.id}/comments`
  const posted = await elise.post(thread, {
    data: { content: 'Strong on latte art; ask about her weekend availability.' },
  })
  expect(posted.status()).toBe(201)
  const commentId = String(
    ((await posted.json()) as { comment: { id: string | number } }).comment.id
  )
  try {
    // The café owner reads the team's comments on a candidate she may read, with each author's name only
    const read = await sofia.get(thread)
    expect(read.status()).toBe(200)
    const body = (await read.json()) as {
      comments: readonly { content: string; user?: Readonly<Record<string, unknown>> }[]
    }
    const comment = body.comments.find((c) => c.content.startsWith('Strong on latte art'))
    expect(comment).toBeDefined()
    expect(Object.keys(comment?.user ?? {}).toSorted()).toEqual(['id', 'name'])
    expect(JSON.stringify(body)).not.toContain('@harborandco.example')
    // But she writes none: a viewer edits nothing in the pipeline, its discussion included
    const attempt = await sofia.post(thread, { data: { content: 'Hire her.' } })
    expect(attempt.ok()).toBe(false)
    const after = (await (await elise.get(thread)).json()) as {
      comments: readonly { content: string }[]
    }
    expect(after.comments.map((c) => c.content)).not.toContain('Hire her.')
  } finally {
    await elise.delete(`${thread}/${commentId}`)
    await elise.dispose()
    await sofia.dispose()
  }
}

/** APP-TEMPLATE-HIRING-119 — ACC-04 */
async function expectViewerReadsTheApplicationsAndPipeline(url: string): Promise<void> {
  const sofia = await apiAs(url, SOFIA)
  try {
    // A café owner reads the applications and the pipeline
    for (const table of ['application_responses', 'candidates']) {
      expect((await sofia.get(`${url}/api/tables/${table}/records`)).status(), table).toBe(200)
    }
    // The references, the offer answers, the interviews and the tasks stay with the hiring team
    for (const table of [
      'reference_responses',
      'offer_acceptance_responses',
      'interviews',
      'tasks',
    ]) {
      expect((await sofia.get(`${url}/api/tables/${table}/records`)).status(), table).toBe(404)
    }
  } finally {
    await sofia.dispose()
  }
}

test.describe('US-TEMPLATE-HIRING-008: Access and sign-in', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-HIRING-077: ACC-01 · the template lets a member turn on two-step sign-in herself on its Two-step sign-in page, with a key for an authenticator app and its first code',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, its auth declaring two-factor sign-in and a /security page for every signed-in person
      // WHEN: Marc, a member, opens /security, turns it on with his password and types the first code from the key shown
      // THEN: his account has two-step sign-in on
      await expectTwoFactorOffered(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-078: ACC-03 · the template adds an Interviewers group, and only its members read the interview notes on a candidate: Marc reads them once Elise puts him in the group',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where the candidates' interview notes are read by admins and the Interviewers group alone
      // WHEN: Marc, a member outside the group, lists the candidates, then Elise adds him to it
      // THEN: eight candidates without notes, then Noor Haddad's notes his to read
      await expectInterviewNotesForInterviewersOnly(app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-079: ACC-04 · the template shows the referee email to admins only, a member reads the candidates without it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the candidates, whose referee email is readable by admins only
      // WHEN: Marc, a member, lists them
      // THEN: eight candidates, none with a referee email
      await expectRefereeEmailForAdmins(app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-080: ACC-05 · the template fills the staff referral form with the email of the account signed in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the staff referral form, which reads the signed-in account
      // WHEN: Marc opens it signed in
      // THEN: his email already in the form
      await expectReferrerFromTheAccount(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-103: ACC-02 · the template requires the accountant role to enrol a second factor: until Paul does, the API answers him 404 and every page sends him to /security',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where auth.twoFactor.required names the accountant role and a /security page, and Paul Girard is seeded as accountant
      // WHEN: Paul, with no second factor, signs in, and Elise reads the candidates
      // THEN: Paul's records answer 404 and the home page sends him to /security; Elise is not held
      await expectAccountantHeldUntilEnrolled(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-107: FRM-49 · the template takes a staff referral only from a member signed in with a link mailed to her address, so the referral is confirmed by her address',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the staff referral form asks for a sign-in and sign-in links are turned on
      // WHEN: a visitor with no session opens the form, then Marc asks for a sign-in link and opens it
      // THEN: the visitor is sent to sign in; the mailed link signs Marc in, onto the referral form
      await expectReferralAfterAMailedLink(browser, app.url(), app.output)
    }
  )

  test(
    "APP-TEMPLATE-HIRING-117: ACC-04 · the template links an answer to the reference or the offer form to a candidate only through the key its link carries: an answer whose key is nobody's, or that carries none, is taken out and changes nothing, whatever id is typed beside it; every answer is acknowledged alike; the link the template sent still works",
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, whose reference and offer forms carry the candidate's key and no candidate, and an automation finds the candidate by that key
      // WHEN: a stranger, not signed in, sends an offer acceptance and two references with a key that is nobody's or none, a candidate's id typed beside it; then the real links are used
      // THEN: every post is acknowledged alike; the forged answers are removed, Tomás stays at Offer with no approval; with the keys, he moves to Hired and each answer is linked to its candidate
      await expectForgedLinksChangeNothing(app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-125: ACC-04 · the template mails each link with a key of its own: the reference link and the offer link of one candidate carry different keys, and an answer to one form sent with the key of the other is taken out and moves nobody',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Tomás Ferreira at Offer, a reference link and an offer link recorded as mailed for him
      // WHEN: his offer is answered with the reference link's key, and a reference is sent with the offer link's key
      // THEN: the two keys differ; both answers are acknowledged, then removed, and Tomás stays at Offer; the reference link still links a reference to him
      await expectEachLinkKeepsToItsForm(app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-126: ACC-04 · the template draws the key of each mailed link at random when it sends the link, with no secret to configure: two referees mailed in the same moment get two unrelated random keys',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template with no link secret in its environment, Amara Diallo at New and Lena Vogt at Screening
      // WHEN: Elise moves both to Reference check at once
      // THEN: one reference link is recorded for each, its key a random version-4 UUID, and the two keys differ
      await expectKeysDrawnAtRandom(app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-118: ACC-04 · the template gives the accountant the answers to the offers and a New hires page, and no application, reference or candidate',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the accountant role reads the offer answers alone and lands on /new-hires
      // WHEN: Paul enrols his second factor and reads the tables and his landing
      // THEN: 404 on applications, references and candidates; Mateo Rossi's acceptance on the offers and on New hires
      // Paul's second factor cannot be turned off while it is required, so he enrols on a
      // fresh copy: the copy this worker shares with the other criteria keeps him unenrolled
      await withSeededTemplate({}, (fresh) => expectAccountantReadsNewHiresOnly(page, fresh.url))
    }
  )

  test(
    'APP-TEMPLATE-HIRING-119: ACC-04 · the template lets a café owner read the applications and the pipeline, while the references, the offer answers, the interviews and the tasks stay with the hiring team',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where those four tables leave the viewer role out of their read
      // WHEN: Sofia, a viewer, lists each table
      // THEN: 200 on applications and candidates, 404 on the four others
      await expectViewerReadsTheApplicationsAndPipeline(app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-120: ACC-04 · the template gives the accountant the accepted offers only: the API answers him no declined offer and no reason, signature or link key, and New hires has no Declined tab',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the offer answers carry a row rule giving the accountant the accepted ones, and field rules on the reason, the signature and the link key
      // WHEN: Paul enrols his second factor, lists the offer answers, asks for Yuki Tanaka's decline by its id and opens New hires
      // THEN: Mateo Rossi's acceptance alone, without those three fields; 404 on the decline; no Declined tab and no decline on the page
      // Paul's second factor cannot be turned off while it is required, so he enrols on a
      // fresh copy: the copy this worker shares with the other criteria keeps him unenrolled
      await withSeededTemplate({}, (fresh) =>
        expectAccountantReadsAcceptedOffersOnly(page, fresh.url)
      )
    }
  )

  test(
    "APP-TEMPLATE-HIRING-121: ACC-04 · the template takes the accountant from the app's address to his New hires page, never to a page he may not read",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where / leads the accountant on to /new-hires
      // WHEN: Paul, enrolled, opens the app's address
      // THEN: he is on /new-hires, under the heading New hires
      // Paul's second factor cannot be turned off while it is required, so he enrols on a
      // fresh copy: the copy this worker shares with the other criteria keeps him unenrolled
      await withSeededTemplate({}, (fresh) => expectAccountantHomeLeadsToNewHires(page, fresh.url))
    }
  )

  test(
    "APP-TEMPLATE-HIRING-123: ACC-04 · the template lets a café owner read the team's comments on a candidate, each author shown by name only, and write none",
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, its candidates readable by the viewer and discussed in comments, where the viewer may not post one
      // WHEN: Elise comments on Noor Haddad, then Sofia, a viewer, reads the thread and tries to add a comment
      // THEN: Sofia reads Elise's comment with its author's id and name only; her own comment is refused and not stored
      await expectViewerReadsCommentsButWritesNone(app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-ACC-REGRESSION: the team signs in and reads what its role and group allow',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      const url = app.url()

      await test.step('APP-TEMPLATE-HIRING-123: comments read, not written', async () => {
        await expectViewerReadsCommentsButWritesNone(url)
      })

      await test.step('APP-TEMPLATE-HIRING-117: forged links change nothing', async () => {
        await expectForgedLinksChangeNothing(url)
      })

      await test.step('APP-TEMPLATE-HIRING-125: each link keeps to its form', async () => {
        await expectEachLinkKeepsToItsForm(url)
      })

      await test.step('APP-TEMPLATE-HIRING-126: keys drawn at random', async () => {
        await expectKeysDrawnAtRandom(url)
      })

      await test.step('APP-TEMPLATE-HIRING-119: what a café owner reads', async () => {
        await expectViewerReadsTheApplicationsAndPipeline(url)
      })

      await test.step('APP-TEMPLATE-HIRING-077: two-factor sign-in', async () => {
        await expectTwoFactorOffered(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-078: notes for interviewers', async () => {
        await expectInterviewNotesForInterviewersOnly(url)
      })

      await test.step('APP-TEMPLATE-HIRING-079: referee emails for admins', async () => {
        await expectRefereeEmailForAdmins(url)
      })

      await test.step('APP-TEMPLATE-HIRING-107: a referral after a mailed link', async () => {
        await expectReferralAfterAMailedLink(browser, url, app.output)
      })

      // The two steps that sign the page in as another account come last
      await test.step('APP-TEMPLATE-HIRING-080: the referrer from the account', async () => {
        await expectReferrerFromTheAccount(page, url)
      })

      await test.step('APP-TEMPLATE-HIRING-103: the accountant held until he enrols', async () => {
        await expectAccountantHeldUntilEnrolled(page, url)
      })

      await test.step('APP-TEMPLATE-HIRING-118: the accountant reads the new hires only', async () => {
        await withSeededTemplate({}, (fresh) => expectAccountantReadsNewHiresOnly(page, fresh.url))
      })

      // Paul cannot enrol twice on one copy (the second factor stays on while it is required),
      // so each of the two next steps enrols him on a fresh copy of the template
      await test.step('APP-TEMPLATE-HIRING-120: the accepted offers only', async () => {
        await withSeededTemplate({}, (fresh) =>
          expectAccountantReadsAcceptedOffersOnly(page, fresh.url)
        )
      })

      await test.step('APP-TEMPLATE-HIRING-121: the home leads to New hires', async () => {
        await withSeededTemplate({}, (fresh) =>
          expectAccountantHomeLeadsToNewHires(page, fresh.url)
        )
      })
    }
  )
})
