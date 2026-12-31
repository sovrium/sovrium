/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test } from '@/specs/fixtures'
import { makeTestPng } from '@/specs/fixtures/image'
import { tableReference } from '@/specs/fixtures/organizations-core'
import { purgeTriggerHeaders, sqlFor } from '@/specs/helpers/account-erasure'
import { fileTwins, readJson, readText } from '@/specs/helpers/two-organizations'
import {
  mailIdsOf,
  openSigningSession,
  signInSession,
  signingLinkFor,
  signingLinksServedBy,
  signThroughLink,
} from '@/specs/signatures/_signing-app'
import {
  BY_THE_OFFICE,
  fileAgreement,
  printShop,
  sendAgreement,
  signedCopyFor,
  startAccountsTool,
  type AccountsTool,
  type SentAgreement,
} from './_organization-links'
import {
  type Automation,
  DELIVERIES,
  hersOf,
  holdWrites,
  type Organization,
  recast,
  recordsPath,
  rowText,
  studio,
} from './_studio'
import type { AppEncoded } from '@/domain/models/app'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Browser } from '@playwright/test'

/**
 * E2E Tests for what was under way in an organisation when it closes
 *
 * Source: docs/user-stories/as-developer/account/organization-closing.md
 *
 * A customer closes her organisation while sign-ins and invitations wait for an
 * answer, an agreement is out to be signed, messages are queued and jobs run.
 * Each ends or finishes, and the other organisation works on.
 *
 * Two apps, each with a variant: `printShop()`, in `_organization-links.ts`,
 * hands out links, and `shopAtWork()` adds jobs that wait; `studio()`, in
 * `_studio.ts`, and `studioWithNews()`, whose back office tells people about a
 * project.
 *
 * Its own file: a story of its own, beside the one of the lifecycle, whose spec
 * (`organization-lifecycle.spec.ts`) starts as many apps as one should.
 */

// ─── Who was still waiting for an answer ───────────────────────────────────────

/** A sign-in started by a program from the binary: what it holds, and what she types. */
const startSignIn = async (scene: TenantScene) => {
  const started = await scene.visitor.post('/api/auth/device/code', {
    data: { client_id: 'sovrium-cli' },
  })
  expect(started.status(), await started.text()).toBe(200)
  const codes = (await started.json()) as Record<'device_code' | 'user_code', string>
  return {
    /** She opens the page of the code, which makes it hers to decide, then approves it. */
    approve: async ({ request }: ScenePerson, { id }: Organization) => {
      await request.get(`/api/auth/device?user_code=${encodeURIComponent(codes.user_code)}`)
      return request.post('/api/auth/device/approve', {
        data: { userCode: codes.user_code, organization: id },
      })
    },
    /** The program trades the approved code for its key. */
    redeem: () =>
      scene.visitor.post('/api/auth/device/api-key', {
        data: { device_code: codes.device_code, client_id: 'sovrium-cli' },
      }),
  }
}

/** 019. She belongs to both, so the other organisation shows the same roads still open. */
const expectWaitingSignInsEnd = async (scene: TenantScene): Promise<void> => {
  const { ownerA, both } = scene.people
  const { a, b } = scene.organizations
  const approvedForA = await startSignIn(scene)
  const approvedForB = await startSignIn(scene)
  const undecided = await startSignIn(scene)
  for (const [signIn, organization] of [
    [approvedForA, a],
    [approvedForB, b],
  ] as const) {
    const approved = await signIn.approve(both, organization)
    expect(approved.status(), await approved.text()).toBe(200)
  }

  await scene.underTest.close(ownerA, a)

  const refused = await approvedForA.redeem()
  expect(refused.status(), await refused.text()).toBe(400)
  expect(await refused.json()).toMatchObject({ error: 'invalid_grant' })
  const late = await undecided.approve(both, a)
  expect(late.status(), await late.text()).toBe(404)

  const issued = await approvedForB.redeem()
  expect(issued.status(), await issued.text()).toBe(200)
  expect((await undecided.approve(both, b)).status()).toBe(200)
  expect((await undecided.redeem()).status()).toBe(200)
}

/** 020. Invited by both organisations, she joins the one still open. */
const expectWaitingInvitationsEnd = async (scene: TenantScene): Promise<void> => {
  const { ownerA, ownerB, none } = scene.people
  const { a, b } = scene.organizations
  const invitation = { email: none.email, role: 'member' } as const
  const toA = await scene.underTest.invite(ownerA, a, invitation)
  const toB = await scene.underTest.invite(ownerB, b, invitation)

  await scene.underTest.close(ownerA, a)

  const refused = await none.request.post(`/api/organizations/invitations/${toA}/accept`)
  expect(refused.status(), await refused.text()).toBe(404)
  expect((await hersOf(none)).organizations).toEqual([])
  // Nobody joined in silence either: a closed organisation gains no member.
  const joined = { organization_id: a.id, user_id: none.userId }
  expect(await scene.rows('auth.member', joined)).toEqual([])

  await scene.underTest.accept(none, toB)
  expect((await hersOf(none)).organizations.map(({ id }) => id)).toEqual([b.id])
}

// ─── What the links of a closed organisation still open ────────────────────────

/** What the signing criteria use beside the scene: the mails and a browser of the signer's own. */
interface Signing {
  readonly mailpit: ServerFixtures['mailpit']
  readonly browser: Browser
}

const THIRTY_DAYS = 30

const MINUTE_MS = 60_000

const DAY_MS = 24 * 60 * MINUTE_MS

/** Restart the app with its clock some time ahead: its sweeps run at once. */
const restartLater = async (scene: TenantScene, ms: number): Promise<void> => {
  await scene.restart({ env: { SOVRIUM_DEV_CLOCK: new Date(Date.now() + ms).toISOString() } })
  signingLinksServedBy(new URL(scene.server.url).origin)
}

const requestStatus = async (scene: TenantScene, { requestId }: SentAgreement) =>
  (await scene.rows('system.signature_requests', { id: requestId }))[0]?.['status']

interface SigningEvidence {
  readonly events: readonly {
    readonly type: string
    readonly data?: { readonly reason?: string }
  }[]
}

const evidenceOf = (scene: TenantScene, { requestId }: SentAgreement) =>
  readJson<SigningEvidence>(
    scene.people.admin.request,
    `/api/signatures/requests/${requestId}/evidence`
  )

/** The events stored about a request, its record being there or not. */
const keptEvents = async (scene: TenantScene, { requestId }: SentAgreement) =>
  (await scene.rows('system.signature_evidence', { request_id: requestId })).map((row) =>
    String(row['event_type'])
  )

/** 021 */
const expectOpenSigningsEnd = async (
  scene: TenantScene,
  { mailpit, browser }: Signing
): Promise<void> => {
  const { ownerA, ownerB, admin, adminOwner } = scene.people
  const before = await mailIdsOf(mailpit)
  const hers = await sendAgreement(ownerA, mailpit, { title: 'QuartziteLease', mailbox: 'ada' })
  const theirs = await sendAgreement(ownerB, mailpit, { title: 'FeldsparLease', mailbox: 'grace' })
  const link = await signingLinkFor(mailpit, 'ada', before)
  await signingLinkFor(mailpit, 'grace', before)
  const seen = await mailIdsOf(mailpit)
  // The signer has the page open, her name not typed yet.
  const { context, page } = await openSigningSession(browser, link)
  try {
    await expect(page.getByRole('heading', { name: 'Sign the agreement' })).toBeVisible()

    await scene.underTest.close(ownerA, scene.organizations.a)

    expect(await requestStatus(scene, hers)).toBe('cancelled')
    const late = await signInSession(page, 'Ada Lovelace')
    expect(late.status(), await late.text()).toBe(404)
  } finally {
    await context.close()
  }

  // The link is one nobody was ever given, for her and for staff alike.
  const unknown = `/sign/${'u'.repeat(43)}`
  const askers = { 'the signer': scene.visitor, staff: admin.request, other: adminOwner.request }
  for (const [who, request] of Object.entries(askers)) {
    const [answer, missing] = [await request.get(link), await request.get(unknown)]
    expect(answer.status(), who).toBe(404)
    expect(await answer.text(), who).toBe(await missing.text())
  }
  // The request says why it ended, and its record that it did.
  const cancelled = (await evidenceOf(scene, hers)).events.find(({ type }) => type === 'cancelled')
  expect(cancelled?.data?.reason).toMatch(/clos/i)
  const [record] = await scene.rows('agreements', { id: Number(hers.recordId) })
  expect(record).toMatchObject({ signing_status: 'cancelled', signature: null })

  // An hour later the other organisation's signer is reminded, and signs; she is not.
  await restartLater(scene, 61 * MINUTE_MS)
  const reminder = await signingLinkFor(mailpit, 'grace', seen)
  expect((await signThroughLink(browser, reminder, 'Grace Hopper')).status).toBe(200)
  await expect.poll(() => requestStatus(scene, theirs), { timeout: 20_000 }).toBe('completed')
  const written = (await mailpit.getEmails()).filter(
    ({ ID, To }) => To[0]?.Address === mailpit.email('ada') && !seen.includes(ID)
  )
  expect(written, 'mailed to her since').toEqual([])

  // What was gathered about her signature is kept until its date, past the erasure.
  await scene.moveClosingDateBack(scene.organizations.a, THIRTY_DAYS)
  await scene.underTest.erase(scene.organizations.a)
  expect(await scene.rows('agreements', { id: Number(hers.recordId) })).toEqual([])
  expect(await keptEvents(scene, hers)).toContain('cancelled')
}

/** 022 */
const expectSignedCopiesStay = async (
  scene: TenantScene,
  { mailpit, browser }: Signing
): Promise<void> => {
  const { ownerA } = scene.people
  const { a } = scene.organizations
  const before = await mailIdsOf(mailpit)
  const early = await sendAgreement(ownerA, mailpit, { title: 'QuartziteEarly', mailbox: 'ada' })
  const last = await sendAgreement(ownerA, mailpit, { title: 'QuartziteLast', mailbox: 'grace' })
  const sign = async ({ mailbox }: SentAgreement, name: string) => {
    const signed = await signThroughLink(
      browser,
      await signingLinkFor(mailpit, mailbox, before),
      name
    )
    expect(signed.status, JSON.stringify(signed.body)).toBe(200)
  }
  await sign(early, 'Ada Lovelace')
  const copies = [await signedCopyFor(mailpit, early.mailbox, before)]
  // The last signature is given as the owner closes: nobody waits for its copy.
  await sign(last, 'Grace Hopper')
  await scene.underTest.close(ownerA, a)

  copies.push(await signedCopyFor(mailpit, last.mailbox, before))
  const expectCopies = async (status: number, when: string) => {
    for (const path of copies) {
      const copy = await scene.visitor.get(path)
      expect(copy.status(), `${when}: ${path}`).toBe(status)
      if (status === 200) expect((await copy.body()).subarray(0, 5).toString()).toBe('%PDF-')
    }
  }
  for (const { recordId, requestId } of [early, last]) {
    const [record] = await scene.rows('agreements', { id: Number(recordId) })
    expect(record).toMatchObject({ signing_status: 'completed' })
    expect(await requestStatus(scene, { recordId, requestId, mailbox: '' })).toBe('completed')
  }
  await expectCopies(200, 'once closed')

  await scene.moveClosingDateBack(a, THIRTY_DAYS)
  await scene.underTest.erase(a)

  expect(await scene.rows('agreements', { organization_id: a.id }), 'the records').toEqual([])
  await expectCopies(200, 'once erased')
  for (const agreement of [early, last]) {
    expect(await keptEvents(scene, agreement)).toContain('completed')
  }
  await restartLater(scene, 8 * DAY_MS)
  await expectCopies(404, 'past the date of the link')
}

/** 023 */
const expectQueuedMessagesSent = async (
  scene: TenantScene,
  tool: AccountsTool,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { ownerA, admin } = scene.people
  const { a } = scene.organizations
  const outbox = tableReference(scene.dialect, 'system.webhook_outbox')
  const file = async (name: string) => {
    const filed = await ownerA.request.post(recordsPath('projects'), { data: { fields: { name } } })
    expect(filed.status(), await filed.text()).toBe(201)
  }
  const parked = async (name: string) =>
    (await scene.rows('system.webhook_outbox')).find(
      (row) => rowText(row).includes(name) && Number(row['attempt_count']) > 0
    )?.['id']
  /** Ten minutes go by for one message, then the queue is gone through. */
  const sendDue = async (id: unknown) => {
    const { pastErasure: earlier } = sqlFor(scene.dialect)
    await executeQuery(
      `UPDATE ${outbox} SET next_attempt_at = ${earlier} WHERE id = '${String(id)}'`
    )
    const swept = await scene.visitor.post('/api/internal/webhooks/deliver-due', {
      headers: purgeTriggerHeaders,
    })
    expect(swept.status(), await swept.text()).toBe(200)
  }
  const heard = (name: string) => tool.accepted().filter((message) => message.includes(name))

  // Two projects filed while the accounts tool is down.
  await file('QuartziteFirst')
  await file('QuartziteSecond')
  for (const name of ['QuartziteFirst', 'QuartziteSecond']) {
    await expect.poll(() => parked(name), { message: name, timeout: 20_000 }).toBeDefined()
  }
  const [first, second] = [await parked('QuartziteFirst'), await parked('QuartziteSecond')]
  await scene.underTest.close(ownerA, a)
  tool.comeBack()

  await sendDue(first)
  await expect.poll(() => heard('QuartziteFirst').length, { timeout: 20_000 }).toBe(1)
  const { deliveries } = await readJson<{
    readonly deliveries: readonly { readonly id: number; readonly status: string }[]
  }>(admin.request, DELIVERIES)
  const delivered = deliveries.find(({ status }) => status === 'success')
  const resend = () => admin.request.post(`${DELIVERIES}/${delivered?.id}/retry`)
  const resent = await resend()
  expect(resent.status(), await resent.text()).toBe(200)
  await expect.poll(() => heard('QuartziteFirst').length, { timeout: 20_000 }).toBe(2)
  for (const message of heard('QuartziteFirst')) {
    expect(message, 'whose project it was').toContain(`"organization":"${a.id}"`)
  }

  await scene.moveClosingDateBack(a, THIRTY_DAYS)
  await scene.underTest.erase(a)

  expect((await resend()).status(), 'resent once erased').toBe(404)
  await sendDue(second)
  expect(await scene.rows('system.webhook_outbox')).toEqual([])
  expect(heard('QuartziteSecond'), 'sent once erased').toEqual([])
}

/** 024 */
const expectPublicFilesStop = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, ownerB, admin, adminOwner } = scene.people
  const hang = async ({ request }: ScenePerson, name: string) => {
    const hung = await request.post('/api/buckets/posters/files', {
      multipart: { file: { name, mimeType: 'image/png', buffer: makeTestPng(40, 20) } },
    })
    expect(hung.status(), await hung.text()).toBe(201)
    const { key } = (await hung.json()) as { readonly key: string }
    const path = `/api/buckets/posters/files/${encodeURIComponent(key)}`
    return { whole: path, smaller: `${path}?width=10&format=png` }
  }
  const hers = await hang(ownerA, 'quartzite.png')
  const theirs = await hang(ownerB, 'feldspar.png')
  const nobodys = await hang(admin, 'opening-hours.png')
  const statuses = async (request: APIRequestContext, files: typeof hers) => ({
    whole: (await request.get(files.whole)).status(),
    smaller: (await request.get(files.smaller)).status(),
  })
  const served = { whole: 200, smaller: 200 }
  for (const [whose, files] of Object.entries({ hers, theirs, nobodys })) {
    expect(await statuses(scene.visitor, files), `${whose}, before`).toEqual(served)
  }

  await scene.underTest.close(ownerA, scene.organizations.a)

  const stopped = { whole: 404, smaller: 404 }
  for (const [who, request] of [
    ['a visitor', scene.visitor],
    ['a member of it', memberA.request],
    ['an administrator working in the other', adminOwner.request],
  ] as const) {
    expect(await statuses(request, hers), who).toEqual(stopped)
  }
  expect(await statuses(admin.request, hers), 'staff').toEqual(served)
  expect(await statuses(scene.visitor, theirs), 'the other organisation').toEqual(served)
  expect(await statuses(scene.visitor, nobodys), 'of no organisation').toEqual(served)
}

/** The three private links a person of the shop may hold, each as its path. */
const privateLinksOf = async (scene: TenantScene, person: ScenePerson, word: string) => {
  const { request } = person
  const uploaded = await request.post('/api/buckets/documents/files', {
    multipart: {
      file: { name: `${word}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`${word} letter`) },
    },
  })
  expect(uploaded.status(), await uploaded.text()).toBe(201)
  const { key } = (await uploaded.json()) as { readonly key: string }
  const sign = async (data: Readonly<Record<string, string>>) => {
    const signed = await request.post('/api/buckets/documents/sign', { data })
    expect(signed.status(), await signed.text()).toBe(200)
    const { signedUrl } = (await signed.json()) as { readonly signedUrl: string }
    const { pathname, search } = new URL(signedUrl, scene.server.url)
    return `${pathname}${search}`
  }
  const ordered = await request.post('/api/forms/print-order/submissions', {
    data: { title: `${word} menu` },
  })
  expect(ordered.status(), await ordered.text()).toBe(201)
  const { editUrl } = (await ordered.json()) as { readonly editUrl: string }
  return {
    download: await sign({ path: key, operation: 'download' }),
    upload: await sign({
      path: `letters/${word}.txt`,
      operation: 'upload',
      contentType: 'text/plain',
    }),
    answer: editUrl,
    change: `/api/forms/print-order/submissions/edit/${editUrl.split('/').at(-1)}`,
  }
}

/** Change an answer through its private link. */
const change = ({ request }: ScenePerson, path: string) =>
  request.put(path, { data: { title: 'Another title' } })

/** Put a file where an upload link says. */
const upload = (request: APIRequestContext, path: string) =>
  request.put(path, { data: 'A late letter', headers: { 'Content-Type': 'text/plain' } })

/** 025 */
const expectStaffReadLinksOnly = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, memberB, admin, adminOwner } = scene.people
  const hers = await privateLinksOf(scene, memberA, 'Quartzite')
  const theirs = await privateLinksOf(scene, memberB, 'Feldspar')
  expect(await readText(scene.visitor, hers.download), 'before').toBe('Quartzite letter')
  expect(await readText(memberA.request, hers.answer), 'before').toContain('Quartzite menu')

  await scene.underTest.close(ownerA, scene.organizations.a)

  // Staff read what each link opens.
  expect(await readText(admin.request, hers.download), 'staff').toBe('Quartzite letter')
  expect(await readText(admin.request, hers.answer), 'staff').toContain('Quartzite menu')
  // Nobody else does, an administrator at work in her own organisation included.
  for (const [who, request] of [
    ['a visitor', scene.visitor],
    ['the person who held them', memberA.request],
    ['an administrator working in the other', adminOwner.request],
  ] as const) {
    expect((await request.get(hers.download)).status(), `${who}, the file`).toBe(404)
    expect((await request.get(hers.answer)).status(), `${who}, the answer`).toBe(404)
  }
  // And nobody changes a thing, staff included.
  for (const person of [admin, adminOwner, memberA]) {
    expect((await change(person, hers.change)).status(), `${person.name}, a change`).toBe(404)
    expect((await upload(person.request, hers.upload)).status(), `${person.name}, a file`).toBe(404)
  }
  expect((await upload(scene.visitor, hers.upload)).status(), 'a visitor, a file').toBe(404)
  expect((await scene.rows('orders')).map(({ title }) => title)).toContain('Quartzite menu')

  // The other organisation's links open as they did.
  expect(await readText(scene.visitor, theirs.download)).toBe('Feldspar letter')
  expect((await change(memberB, theirs.change)).status()).toBe(200)
  expect((await upload(scene.visitor, theirs.upload)).status()).toBe(200)
}

/** 026 */
const expectCancellationHeardByTheOffice = async (
  scene: TenantScene,
  { mailpit }: Pick<Signing, 'mailpit'>
): Promise<void> => {
  const { ownerA, ownerB } = scene.people
  await sendAgreement(ownerA, mailpit, { title: 'QuartziteLease', mailbox: 'ada' })
  const theirs = await sendAgreement(ownerB, mailpit, { title: 'FeldsparLease', mailbox: 'grace' })
  const logged = async () =>
    (await scene.rows('office_log'))
      .map(({ line }) => String(line))
      .filter((line) => line.startsWith('cancelled'))
  const planned = async () => (await scene.rows('projects')).map(({ name }) => String(name))

  // Withdrawn by a person at work, it is logged for the office and starts the next one.
  const withdrawn = await ownerB.request.post('/api/automations/withdraw-agreement/webhook', {
    data: { agreement: theirs.recordId },
  })
  expect(withdrawn.status(), await withdrawn.text()).toBeLessThan(300)
  await expect.poll(logged, { timeout: 20_000 }).toEqual(['cancelled: FeldsparLease'])
  await expect.poll(planned, { timeout: 20_000 }).toEqual(['Again: FeldsparLease'])

  await scene.underTest.close(ownerA, scene.organizations.a)

  // Withdrawn by the closure, it is logged too, and starts nothing inside the closed one.
  await expect
    .poll(logged, { timeout: 20_000 })
    .toEqual(['cancelled: FeldsparLease', 'cancelled: QuartziteLease'])
  const starts = (await scene.rows('system.automation_runs')).map(rowText)
  expect(
    starts.filter((run) => run.includes('QuartziteLease') && run.includes('plan-another'))
  ).toEqual([])
  expect(await planned()).toEqual(['Again: FeldsparLease'])
}

/** One step of the print shop writing a record. */
const filing = (
  name: string,
  table: string,
  data: Readonly<Record<string, string>>,
  organization?: string
) => ({
  name,
  type: 'record',
  operator: 'create',
  props: { table, data, ...(organization === undefined ? {} : { organization }) },
})

/**
 * The print shop with work going on: a reprint in two parts a day apart, a note
 * to the team on each change of an agreement, a word of thanks for each order,
 * and the office's last bill, which serves every organisation.
 */
const shopAtWork = (): AppEncoded => {
  const shop = printShop()
  const added = [
    {
      name: 'reprint',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [
        filing('first', 'orders', { title: '{{trigger.data.title}} first' }),
        { name: 'pause', type: 'delay', operator: 'wait', props: { duration: '24h' } },
        filing('second', 'orders', { title: '{{trigger.data.title}} second' }),
      ],
    },
    {
      name: 'note-the-change',
      trigger: { type: 'record', table: 'agreements', events: ['update'] },
      actions: [
        filing('note', 'projects', {
          name: 'Noted {{trigger.data.record.signing_status}}: {{trigger.data.record.title}}',
        }),
      ],
    },
    {
      name: 'thank-for-the-order',
      trigger: { type: 'record', table: 'orders', events: ['create'] },
      actions: [filing('thank', 'projects', { name: 'Thanks for {{trigger.data.record.title}}' })],
    },
    {
      name: 'last-bill',
      organizations: 'all',
      trigger: {
        type: 'record',
        table: 'agreements',
        events: ['update'],
        condition: {
          conditions: [{ field: 'signing_status', operator: 'equals', value: 'cancelled' }],
        },
      },
      actions: [
        filing(
          'bill',
          'orders',
          { title: 'Last bill for {{trigger.data.record.title}}' },
          '{{trigger.organization}}'
        ),
      ],
    },
  ] as unknown as readonly Automation[]
  return { ...shop, automations: [...(shop.automations ?? []), ...added] }
}

/** 027 */
const expectNoWorkInAClosedOne = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn,
  { mailpit }: Pick<Signing, 'mailpit'>
): Promise<void> => {
  const { ownerA, ownerB } = scene.people
  const { a, b } = scene.organizations
  const planned = async () => (await scene.rows('projects')).map(({ name }) => String(name))
  const ordersOf = async ({ id }: Organization) =>
    (await scene.rows('orders', { organization_id: id })).map(({ title }) => String(title)).sort()

  // Each organisation has a reprint half done, and an agreement waiting for its signer.
  for (const [owner, word, mailbox] of [
    [ownerA, 'Quartzite', 'ada'],
    [ownerB, 'Feldspar', 'grace'],
  ] as const) {
    const started = await owner.request.post('/api/automations/reprint/webhook', {
      data: { title: `${word}Reprint` },
    })
    expect(started.status(), await started.text()).toBeLessThan(300)
    await expect.poll(planned, { timeout: 20_000 }).toContain(`Thanks for ${word}Reprint first`)
    await sendAgreement(owner, mailpit, { title: `${word}Lease`, mailbox })
  }
  const waiting = async () => scene.rows('system.automation_runs', { status: 'waiting-delay' })
  await expect.poll(async () => (await waiting()).length, { timeout: 20_000 }).toBe(2)
  const hers = (await waiting()).find((run) => run['organization_id'] === a.id)
  expect(hers, 'the run of the first organisation').toBeDefined()

  await scene.underTest.close(ownerA, a)

  // The office's own automation starts on what the closing wrote, and writes there.
  await expect
    .poll(() => ordersOf(a), { timeout: 20_000, message: 'the last bill in the closed one' })
    .toEqual(['Last bill for QuartziteLease', 'QuartziteReprint first'])

  // A day later both runs are due: the open one goes on, the closed one has ended.
  const { sys, pastErasure: yesterday } = sqlFor(scene.dialect)
  await executeQuery(
    `UPDATE ${sys('automation_runs')} SET resume_at = ${yesterday} WHERE status = 'waiting-delay'`
  )
  const swept = await scene.visitor.post('/api/internal/automations/resume-delayed-runs', {
    headers: purgeTriggerHeaders,
  })
  expect(swept.status(), await swept.text()).toBe(200)
  await expect
    .poll(() => ordersOf(b), { timeout: 20_000 })
    .toEqual(['FeldsparReprint first', 'FeldsparReprint second'])
  await expect.poll(planned, { timeout: 20_000 }).toContain('Thanks for FeldsparReprint second')
  const [ended] = await scene.rows('system.automation_runs', { id: String(hers?.['id']) })
  expect(ended?.['status'], 'the run of the closed one').toBe('cancelled')
  expect(rowText(ended ?? {}), 'and says why').toMatch(/organi[sz]ation[^|]*closed/i)
  expect(await ordersOf(a), 'what it had written stays').toEqual([
    'Last bill for QuartziteLease',
    'QuartziteReprint first',
  ])

  // Nothing of the app's customers started there: not on the closing's write, nor on the bill.
  const names = await planned()
  expect(names).not.toContain('Noted cancelled: QuartziteLease')
  expect(names).not.toContain('Thanks for Last bill for QuartziteLease')
  const alerts = (await mailpit.getEmails()).filter(({ Subject }) => Subject.includes('reprint'))
  expect(alerts, 'nobody is alerted').toEqual([])
}

/** 034 */
const expectRecordCatchesUp = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn,
  mailpit: MailpitHelper
): Promise<void> => {
  const { ownerA, ownerB } = scene.people
  const hers = await sendAgreement(ownerA, mailpit, { title: 'QuartziteLease', mailbox: 'ada' })
  const theirs = await sendAgreement(ownerB, mailpit, { title: 'FeldsparLease', mailbox: 'grace' })
  const recordStatus = async ({ recordId }: SentAgreement) =>
    (await scene.rows('agreements', { id: Number(recordId) }))[0]?.['signing_status']
  const waiting = await recordStatus(theirs)
  expect(await recordStatus(hers), 'sent, not signed').toBe(waiting)

  const records = holdWrites(scene.dialect, 'UPDATE', 'agreements')
  for (const statement of records.hold) await executeQuery(statement)
  await scene.underTest.close(ownerA, scene.organizations.a)
  expect(await requestStatus(scene, hers)).toBe('cancelled')
  expect(await recordStatus(hers), 'its record took no change').toBe(waiting)
  for (const statement of records.release) await executeQuery(statement)

  await scene.restart()
  await expect.poll(() => recordStatus(hers), { timeout: 20_000 }).toBe('cancelled')
  expect(await requestStatus(scene, theirs)).toBe('pending')
  expect(await recordStatus(theirs)).toBe(waiting)
}

/** How long the sending is held halfway, for the closing to come in between. */
const HELD_SECONDS = 6

/** 035 */
const expectNoSigningLeftByAClosing = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn,
  mailpit: MailpitHelper
): Promise<void> => {
  const { ownerA, memberA, ownerB } = scene.people
  const { a, b } = scene.organizations
  const theirs = await sendAgreement(ownerB, mailpit, { title: 'FeldsparLease', mailbox: 'grace' })
  const agreement = await fileAgreement(memberA, mailpit, {
    title: 'QuartziteLease',
    mailbox: 'ada',
  })
  const waitingFor = async (what: 'relation' | 'advisory') => {
    const { rows } = await executeQuery(
      `SELECT count(*)::int AS "waiting" FROM pg_locks WHERE locktype = '${what}' AND NOT granted
       AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`
    )
    return Number(rows[0]?.['waiting'])
  }

  // The request is written and its signer not yet: the sending waits there. The office sends it:
  // its job belongs to no organisation, so the closing does not stop it as it stops their own.
  const held = executeQuery(
    `DO $$ BEGIN LOCK TABLE system.signature_signers IN SHARE MODE;
     PERFORM pg_sleep(${HELD_SECONDS}); END $$`
  )
  const sending = scene.visitor.post('/api/automations/send-for-a-shop/webhook', {
    data: { agreement },
    headers: BY_THE_OFFICE,
  })
  await expect.poll(() => waitingFor('relation'), { message: 'the sending waits' }).toBe(1)

  // The closing comes in between: it ends now, or waits for the sending.
  const progress = { closed: false }
  const closing = ownerA.request
    .post(`/api/organizations/${a.id}/close`, { data: { name: a.name } })
    .finally(() => {
      progress.closed = true
    })
  await expect
    .poll(async () => progress.closed || (await waitingFor('advisory')) === 1, {
      message: 'the closing ends or waits',
    })
    .toBe(true)
  await held
  const closed = await closing
  expect(closed.status(), await closed.text()).toBe(200)
  expect((await sending).status(), 'the call of the office is heard').toBeLessThan(300)
  // Its run is over, whatever it came to, once nothing of it is under way.
  await expect
    .poll(async () => {
      const runs = await scene.people.admin.request.get(
        '/api/admin/automations/runs?automationName=send-for-a-shop'
      )
      expect(runs.status(), await runs.text()).toBe(200)
      const { items } = (await runs.json()) as {
        readonly items: readonly { readonly status: string }[]
      }
      return items.map(({ status }) => ['completed', 'failed'].includes(status))
    })
    .toEqual([true])

  const openIn = async (organization: Organization) =>
    (await scene.rows('system.signature_requests', { organization_id: organization.id }))
      .filter(({ status }) => status === 'pending')
      .map(({ record_id: record }) => String(record))
  expect(await openIn(b), 'the other organisation').toEqual([theirs.recordId])
  expect(await openIn(a), 'the closed one').toEqual([])
}

/** The studio whose back office tells people about a project, whosever it is. */
const tellingAboutAProject = (name: string, serving: object) => ({
  name,
  ...serving,
  trigger: { type: 'manual', requiredRole: 'admin' },
  actions: [
    {
      name: 'tell',
      type: 'notification',
      operator: 'create',
      props: {
        kind: 'news',
        recipients: '{{trigger.input.people}}',
        source: { table: 'projects', recordId: '{{trigger.input.project}}' },
        title: '{{trigger.input.title}}',
      },
    },
  ],
})

/** News of a project, sent by a job serving every organisation and by a run staff start themselves. */
const studioWithNews = (extra: Partial<AppEncoded> = {}): AppEncoded =>
  studio({
    ...extra,
    notifications: { kinds: [{ name: 'news', label: 'News', channels: { inApp: true } }] },
    automations: [
      ...studio().automations!,
      tellingAboutAProject('tell-about-project', { organizations: 'all' }),
      tellingAboutAProject('tell-from-the-office', {}),
    ] as unknown as readonly Automation[],
  })

/** 037 */
const expectNoNewsOfAClosedOne = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, memberB, admin } = scene.people
  const { a: hers, b: theirs } = await fileTwins(scene, 'projects.name', 'Orangery')
  /** The job tells them, then staff do with a run of their own, each under its title. */
  const tell = async (project: string, title: string, people: readonly ScenePerson[]) => {
    for (const [automation, by] of [
      ['tell-about-project', 'a job'],
      ['tell-from-the-office', 'staff'],
    ] as const) {
      const started = await admin.request.post(`/api/automations/${automation}/trigger`, {
        data: { project, title: `${title}, by ${by}`, people: people.map(({ userId }) => userId) },
      })
      expect(started.status(), await started.text()).toBeLessThan(300)
    }
  }
  const told = async ({ userId }: ScenePerson, title: string) =>
    (await scene.rows('system.notifications', { recipient_id: userId, title })).length
  await tell(hers.id, 'The site is open', [memberA])
  for (const by of ['a job', 'staff']) {
    await expect
      .poll(() => told(memberA, `The site is open, by ${by}`), { message: `while open, by ${by}` })
      .toBe(1)
  }

  await scene.underTest.close(ownerA, scene.organizations.a)
  await tell(hers.id, 'The site is quiet', [memberA, ownerA, admin])
  await tell(theirs.id, 'The site is quiet', [memberB])
  for (const by of ['a job', 'staff']) {
    const title = `The site is quiet, by ${by}`
    for (const person of [admin, memberB]) {
      await expect.poll(() => told(person, title), { message: `${person.name}, by ${by}` }).toBe(1)
    }
    for (const person of [memberA, ownerA]) {
      expect(await told(person, title), `${person.name}, once closed, by ${by}`).toBe(0)
    }
  }
}

// ─── What was under way as it closed ───────────────────────────────────────────

eachDialect('US-ACCOUNT-ORGANIZATION-CLOSING: What was under way', (dialect) => {
  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-019: a sign-in from the binary started before the closure is neither approved nor redeemed after it',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: a person of both organisations, and three sign-ins of a program: one approved for each, one undecided
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'both'],
      })
      // WHEN: the first organisation is closed
      // THEN: the one approved for it gives no key, the undecided one cannot be approved for it, and the other organisation's work
      await expectWaitingSignInsEnd(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-020: an invitation sent before the closure cannot be accepted after it',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: a person of no organisation, invited by both
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'ownerB', 'none'],
      })
      // WHEN: the first organisation is closed
      // THEN: its invitation answers as a missing one, and the other's is accepted
      await expectWaitingInvitationsEnd(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-021: the signing link of a request still open answers as an unknown one from closure on, and the request reads cancelled',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, mailpit, browser }) => {
      // GIVEN: an agreement of each organisation sent to be signed, the first open on its signer's screen
      const scene = await startTenantApp(printShop(), {
        databaseEngine: dialect,
        people: ['ownerA', 'ownerB', 'admin', 'adminOwner'],
      })
      // WHEN: the first organisation is closed
      // THEN: its link opens nothing to anybody, she is not reminded, and its evidence outlives the erasure, while the other's signer signs
      await expectOpenSigningsEnd(scene, { mailpit, browser })
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-022: a request every signer signed before the closure completes, and each opens her signed copy until the date of its link',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, mailpit, browser }) => {
      // GIVEN: an agreement signed and delivered, and one signed as the owner closes
      const scene = await startTenantApp(printShop(), {
        databaseEngine: dialect,
        people: ['ownerA', 'admin'],
      })
      // WHEN: the organisation is closed, then erased
      // THEN: both copies open after each, their evidence is kept, and the links end at their date
      await expectSignedCopiesStay(scene, { mailpit, browser })
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-023: a webhook delivery queued before the closure is sent after it and may be resent, until the organisation is erased',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: two projects filed while the tool told of them is down
      const tool = await startAccountsTool()
      try {
        const scene = await startTenantApp(printShop(tool.url), {
          databaseEngine: dialect,
          people: ['ownerA', 'admin'],
          env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
        })
        // WHEN: the organisation is closed and the tool comes back, then it is erased
        // THEN: the first is sent, and once more by staff; the second, still waiting, never is
        await expectQueuedMessagesSent(scene, tool, executeQuery)
      } finally {
        await tool.stop()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-024: a file of a public bucket answers 404 from the closure of its organisation on, resized or not, except to staff',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: a poster of each organisation and one of none, each served to anyone
      const scene = await startTenantApp(printShop(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB', 'admin', 'adminOwner'],
      })
      // WHEN: the first organisation is closed
      // THEN: its poster is served to staff alone, and the two others to anyone
      await expectPublicFilesStop(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-025: staff open the signed download links and private form links of a closed organisation and change nothing through them',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: a person of each organisation holding a link to a file, one to upload, and one to her answer
      const scene = await startTenantApp(printShop(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'memberB', 'admin', 'adminOwner'],
      })
      // WHEN: the first organisation is closed
      // THEN: staff read the file and the answer, anyone else gets 404, and no link changes a thing
      await expectStaffReadLinksOnly(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-026: the cancelled status a closure writes in the record starts the automation declaring organizations: all, and the cancelled event none inside the organisation',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, mailpit }) => {
      // GIVEN: an agreement of each organisation waiting for its signer, and one automation logging each status, one waiting for a cancelled agreement
      const scene = await startTenantApp(printShop(), {
        databaseEngine: dialect,
        people: ['ownerA', 'ownerB'],
      })
      // WHEN: the second is withdrawn by its owner, and the first organisation is closed
      // THEN: both are logged for the office, and only the withdrawal starts the one inside the organisation
      await expectCancellationHeardByTheOffice(scene, { mailpit })
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-027: no automation works inside a closed organisation, but one declaring organizations: all',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery, mailpit }) => {
      test.setTimeout(120_000)
      // GIVEN: a reprint half done and an agreement to sign in each organisation
      const scene = await startTenantApp(shopAtWork(), {
        databaseEngine: dialect,
        people: ['ownerA', 'ownerB'],
      })
      // WHEN: the first is closed, and a day passes
      // THEN: its reprint ends cancelled, nothing of its own starts, and the office files its last bill there
      await expectNoWorkInAClosedOne(scene, executeQuery, { mailpit })
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-034: a record the closing could not mark reads cancelled soon after, with nobody asking',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery, mailpit }) => {
      // GIVEN: an agreement of each organisation sent to be signed, and records that take no change for now
      const scene = await startTenantApp(printShop(), {
        databaseEngine: dialect,
        people: ['ownerA', 'ownerB', 'admin'],
      })
      // WHEN: the first organisation is closed, and the app starts again once records take changes
      // THEN: the record of its agreement reads cancelled, and the other's still waits
      await expectRecordCatchesUp(scene, executeQuery, mailpit)
    }
  )

  // Two connections writing at once: SQLite writes one transaction at a time.
  if (dialect === 'postgres') {
    test(
      'API-ACCOUNT-ORGANIZATION-LIFECYCLE-035: no agreement sent to be signed while its organisation closes stays open',
      { tag: ['@spec', '@domain:account'] },
      async ({ startTenantApp, executeQuery, mailpit }) => {
        // GIVEN: an agreement of the first organisation, ready to be sent
        const scene = await startTenantApp(printShop(), {
          databaseEngine: dialect,
          people: ['ownerA', 'memberA', 'ownerB', 'admin'],
        })
        // WHEN: the office has it sent and the owner closes the organisation before it is written
        // THEN: the closing succeeds, and no request of that organisation waits for a signature
        await expectNoSigningLeftByAClosing(scene, executeQuery, mailpit)
      }
    )
  }
})

eachDialect('US-ACCOUNT-ORGANIZATION-CLOSING: News of a closed one', (dialect) => {
  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-037: nobody of a closed organisation is told about its records',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: a job telling people about a project, and a member told while her organisation is open
      const scene = await startTenantApp(studioWithNews(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'memberB', 'admin'],
      })
      // WHEN: it closes, and the job tells of its project, then of the other organisation's
      // THEN: staff hear of the first and the other's member of the second; its own people of nothing
      await expectNoNewsOfAClosedOne(scene)
    }
  )
})

// ============================================================================
// REGRESSION TEST (exactly one)
// ============================================================================

eachDialect('API-ACCOUNT-ORGANIZATION-CLOSING-REGRESSION', (dialect) => {
  test(
    'API-ACCOUNT-ORGANIZATION-CLOSING-REGRESSION: organisations close with links handed out, messages queued, jobs waiting and people invited, and each ends or finishes while the others work on',
    { tag: ['@regression', '@domain:account'] },
    async ({ startTenantApp, executeQuery, mailpit, browser }) => {
      test.setTimeout(480_000)

      // First, on the database of the test: two of its steps move the clock of the shop, and a
      // restart keeps the database the test began with, not one started afresh.
      const shop =
        await test.step('Setup: the print shop, its signing links, files and forms', () =>
          startTenantApp(printShop(), {
            databaseEngine: dialect,
            env: { RATE_LIMIT_WINDOW_SECONDS: '1' },
          }))

      const { adminOwner } = shop.people

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-026: who hears of a cancelled request', async () => {
        await expectCancellationHeardByTheOffice(shop, { mailpit })
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-024: files served to anyone', async () => {
        await expectPublicFilesStop(await recast(shop, 'posters', { adminOwner }))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-025: private links', async () => {
        await expectStaffReadLinksOnly(await recast(shop, 'links', { adminOwner }))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-021: requests still open', async () => {
        const signing = await recast(shop, 'signing', { adminOwner })
        await expectOpenSigningsEnd(signing, { mailpit, browser })
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-022: copies already signed', async () => {
        await expectSignedCopiesStay(await recast(shop, 'copies'), { mailpit, browser })
      })

      // Two connections writing at once: SQLite writes one transaction at a time.
      if (dialect === 'postgres') {
        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-035: one sent while it closes', async () => {
          await expectNoSigningLeftByAClosing(await recast(shop, 'race'), executeQuery, mailpit)
        })
      }

      // Last on the shop: it starts the app again.
      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-034: a record held as it closes', async () => {
        await expectRecordCatchesUp(await recast(shop, 'late'), executeQuery, mailpit)
      })

      const scene = await test.step('Setup: the studio telling people about its projects', () =>
        startTenantApp(studioWithNews(), {
          databaseEngine: dialect,
          freshDatabase: true,
          people: ['admin'],
          env: { RATE_LIMIT_WINDOW_SECONDS: '1' },
        }))

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-019: sign-ins waiting', async () => {
        await expectWaitingSignInsEnd(await recast(scene, 'sign-ins'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-020: invitations waiting', async () => {
        await expectWaitingInvitationsEnd(await recast(scene, 'invited'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-037: news of a closed one', async () => {
        await expectNoNewsOfAClosedOne(await recast(scene, 'news'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-023: messages waiting to be sent', async () => {
        const tool = await startAccountsTool()
        try {
          const shop = await startTenantApp(printShop(tool.url), {
            databaseEngine: dialect,
            freshDatabase: true,
            people: ['ownerA', 'admin'],
            env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
          })
          await expectQueuedMessagesSent(shop, tool, executeQuery)
        } finally {
          await tool.stop()
        }
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-027: work under way in a closed one', async () => {
        const atWork = await startTenantApp(shopAtWork(), {
          databaseEngine: dialect,
          freshDatabase: true,
          people: ['ownerA', 'ownerB'],
        })
        await expectNoWorkInAClosedOne(atWork, executeQuery, { mailpit })
      })
    }
  )
})
