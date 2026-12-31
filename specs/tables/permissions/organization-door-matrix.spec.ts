/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto'
import { eachDialect, expect, test } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import {
  MISSING_ID,
  expectAccepted,
  expectAnsweredAsMissing,
  expectRefused,
  fileTwins,
  readJson,
  readText,
} from '@/specs/helpers/two-organizations'
import { NOTICES, PRINTER } from './_organization-printer'
import {
  ASKED_BY_HER,
  EVERY_PASSAGE,
  MCP_ON,
  answerForm,
  connectWith,
  fileAs,
  freeTimes,
  recordsOf,
  stored,
  uploadDocument,
} from './_organization-printer-acts'
import type { AppEncoded } from '@/domain/models/app'
import type { AiTestHelper } from '@/specs/fixtures/ai'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the narrower doors onto the records of several organisations
 *
 * User Story: US-TABLES-PERMISSIONS-ORGANIZATION-DOOR-MATRIX
 * Source: docs/user-stories/as-developer/tables/permissions/organization-door-matrix.md
 * Registry: specs/tables/permissions/organization-doors.ts
 *
 * `organization-isolation.spec.ts` asks the wide doors (a list, a write, a
 * search, a file). This file asks the ones a page opens beside them: a printed
 * list, a batch of reads, a copy, a template, a colour, a press, a proposal, a
 * translation. The question is the same at each: a record of the other
 * organisation answers as an id no record holds, and her own answers.
 */

// ─── One helper per criterion ──────────────────────────────────────────────

/** 001 */
const expectPrintHoldsHers = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB, admin } = scene.people
  const { a, b } = await fileTwins(scene, 'jobs.title', 'Poster')
  const path = '/api/tables/jobs/print'
  for (const [person, shown, absent] of [
    [memberA, a.word, b.word],
    [memberB, b.word, a.word],
  ] as const) {
    const document = await readText(person.request, path)
    expect(document, person.name).toContain(shown)
    expect(document, person.name).not.toContain(absent)
  }
  const staff = await readText(admin.request, path)
  expect(staff).toContain(a.word)
  expect(staff).toContain(b.word)
}

/** 002 */
const expectBatchReadsHers = async (scene: TenantScene): Promise<void> => {
  const { request } = scene.people.memberA
  const { a, b } = await fileTwins(scene, 'jobs.title', 'Banner')
  const answer = await request.post('/api/reads', {
    data: {
      reads: [
        { key: 'hers', path: recordsOf('jobs', a.id) },
        { key: 'other', path: recordsOf('jobs', b.id) },
        { key: 'missing', path: recordsOf('jobs', MISSING_ID) },
        { key: 'list', path: recordsOf('jobs'), query: { limit: '100' } },
        { key: 'count', path: '/api/tables/jobs/aggregate', query: { aggregate: 'count' } },
      ],
    },
  })
  const text = await answer.text()
  expect(answer.status(), text).toBe(200)
  const { answers } = JSON.parse(text) as {
    readonly answers: readonly {
      readonly key: string
      readonly status: number
      readonly body: unknown
    }[]
  }
  const about = (key: string) => {
    const { status, body } = answers.find((entry) => entry.key === key) ?? {}
    return { status, body: JSON.stringify(body) }
  }
  expect(about('hers').status).toBe(200)
  expect(about('hers').body).toContain(a.word)
  expect(about('missing').status).toBe(404)
  expect(about('other')).toEqual(about('missing'))
  expect(about('list').body).toContain(a.word)
  expect(about('list').body).toContain('"total":1')
  expect(about('count').body).toMatch(/"count":"?1\b/)
  expect(text).not.toContain(b.word)
}

/** Where the previews of the links in a brief are read. */
const cards = (id: string): string => `${recordsOf('briefs', id)}/link-previews`

/** 003 */
const expectLinkPreviewsOfHers = async (scene: TenantScene): Promise<void> => {
  const { request } = scene.people.memberA
  const { a, b } = await fileTwins(scene, 'briefs.body', 'See https://paper.example/guide')
  await expectAnsweredAsMissing((id) => request.get(cards(id)), b.id, 'the cards')
  await expectAnsweredAsMissing(
    (id) => request.get(`${cards(id)}/${'a'.repeat(64)}`),
    b.id,
    'a picture'
  )
  expect(await readJson(request, cards(a.id))).toHaveProperty('previews')
}

/** 004 */
const expectCopyOfHers = async (scene: TenantScene): Promise<void> => {
  const { request } = scene.people.memberA
  const { a, b } = await fileTwins(scene, 'jobs.title', 'Booklet', { status: 'draft' })
  const copy = (id: string) => request.post(`${recordsOf('jobs', id)}/duplicate`)
  await expectAnsweredAsMissing(copy, b.id, 'a copy')
  expect(await scene.rows('jobs', { title: b.word })).toHaveLength(1)

  const copied = await copy(a.id)
  expect(copied.status(), await copied.text()).toBe(201)
  const hers = await scene.rows('jobs', { title: a.word })
  expect(hers.map((row) => row['organization_id'])).toEqual([
    scene.organizations.a.id,
    scene.organizations.a.id,
  ])
}

/** 005 */
const expectTemplatesFileInside = async (scene: TenantScene): Promise<void> => {
  const { a, b } = scene.organizations
  const { memberA, memberB } = scene.people
  const filed = await memberA.request.post(recordsOf('jobs'), {
    data: { template: 'leaflet', fields: { title: 'Spring leaflet' } },
  })
  expect(filed.status(), await filed.text()).toBe(201)
  expect(await scene.rows('jobs', { title: 'Spring leaflet' })).toMatchObject([
    { organization_id: a.id, status: 'draft' },
  ])
  const proofs = await scene.rows('proofs')
  expect(proofs.map((row) => [row['label'], row['organization_id']]).sort()).toEqual([
    ['Back', a.id],
    ['Front', a.id],
  ])
  expect(await readText(memberB.request, recordsOf('proofs'))).not.toContain('Front')

  // Monday 4 January 2027 at 09:00 in Paris, run twice.
  const due = () =>
    scene.visitor.post('/api/internal/tables/templates-due', {
      headers: INTERNAL_SCHEDULER_HEADERS,
      data: { at: '2027-01-04T08:00:00Z' },
    })
  const ran = await due()
  expect(ran.status(), await ran.text()).toBe(200)
  expect((await due()).status()).toBe(200)
  const weekly = await scene.rows('jobs', { title: 'Weekly stock check' })
  expect(weekly.map((row) => row['organization_id']).sort(), 'one in each').toEqual(
    [a.id, b.id].sort()
  )
  const traces = await scene.rows('system.template_runs')
  expect(traces.map((row) => row['organization_id']).sort()).toEqual([a.id, b.id].sort())
}

/** 006 */
const expectColourOnHers = async (scene: TenantScene): Promise<void> => {
  const { request } = scene.people.memberA
  const { a, b } = await fileTwins(scene, 'jobs.title', 'Sticker')
  const colours = { cellColors: { title: '#fde68a' } }
  const one = (id: string) => request.patch(recordsOf('jobs', id), { data: colours })
  const range = (id: string) =>
    request.patch(`${recordsOf('jobs')}/batch`, { data: { records: [{ id, ...colours }] } })
  await expectAnsweredAsMissing(one, b.id, 'a colour')
  const refused = await range(b.id)
  expect(await refused.text()).not.toContain(b.word)
  expect((await stored(scene, 'jobs', b.id))?.['_cell_colors'] ?? null).toBeNull()

  const coloured = await one(a.id)
  expect(coloured.status(), await coloured.text()).toBe(200)
  expect(await readJson(request, recordsOf('jobs', a.id))).toMatchObject({
    _cellColors: { title: '#fde68a' },
  })
}

/** Wait until a brief's computed field reads one of these states. */
const computed = async (request: APIRequestContext, id: string, field: string, state: string) =>
  expect
    .poll(
      async () =>
        (
          await readJson<{
            readonly _aiCompute?: Readonly<Record<string, { readonly status: string }>>
          }>(request, recordsOf('briefs', id))
        )._aiCompute?.[field]?.status,
      { message: `${field} of brief ${id}`, timeout: 20_000 }
    )
    .toBe(state)

/** 007 */
const expectProposalsOnHers = async (scene: TenantScene, ai: AiTestHelper): Promise<void> => {
  const { memberA, memberB } = scene.people
  await ai.seedResponse('Menu', 'A short word on the menu')
  const { a, b } = await fileTwins(scene, 'briefs.body', 'Menu')
  const proposals = '/api/tables/briefs/proposals'
  const ask = (id: string, request = memberA.request) =>
    request.post(proposals, { data: { field: 'teaser', recordIds: [id] } })
  const dismiss = (id: string) =>
    memberA.request.post(`${proposals}/dismiss`, { data: { field: 'teaser', recordIds: [id] } })

  await expectAnsweredAsMissing((id) => ask(id), b.id, 'asked')
  expect((await ask(b.id, memberB.request)).status(), 'asked by one of its people').toBe(202)
  await computed(memberB.request, b.id, 'teaser', 'proposed')
  await expectAnsweredAsMissing(dismiss, b.id, 'dismissed')
  await computed(memberB.request, b.id, 'teaser', 'proposed')

  expect((await ask(a.id)).status()).toBe(202)
  await computed(memberA.request, a.id, 'teaser', 'proposed')
  expect(await (await dismiss(a.id)).json()).toEqual({ dismissed: 1 })
}

/** 008 */
const expectBulkFormOnHers = async (scene: TenantScene): Promise<void> => {
  const { request } = scene.people.memberA
  const { a, b } = await fileTwins(scene, 'jobs.title', 'Envelope', { status: 'draft' })
  const send = (act: string, ids: readonly string[], data?: object) =>
    request.post(`${recordsOf('jobs')}/${act}`, {
      form: {
        _ids: JSON.stringify(ids),
        ...(data === undefined ? {} : { _data: JSON.stringify(data) }),
      },
    })
  const order = { status: 'ordered' }
  // A selection leaves out what it does not find, as a batch does.
  await expectAnsweredAsMissing((id) => send('bulk-update', [id], order), b.id, 'filled in', 200)
  await expectAnsweredAsMissing((id) => send('bulk-delete', [id]), b.id, 'deleted')
  expect(await stored(scene, 'jobs', b.id)).toMatchObject({ status: 'draft', deleted_at: null })
  expect((await send('bulk-update', [a.id, b.id], order)).status()).toBe(200)
  expect(await stored(scene, 'jobs', b.id), 'named beside hers').toMatchObject({ status: 'draft' })
  expect(await stored(scene, 'jobs', a.id)).toMatchObject({ status: 'ordered' })
  expect((await send('bulk-delete', [a.id])).status()).toBe(200)
  expect((await stored(scene, 'jobs', a.id))?.['deleted_at']).not.toBeNull()
}

/** 009 */
const expectPressOnHers = async (scene: TenantScene): Promise<void> => {
  const { request } = scene.people.memberA
  const { a, b } = await fileTwins(scene, 'jobs.title', 'Calendar', { status: 'draft' })
  const press = (id: string) => request.post(`${recordsOf('jobs', id)}/buttons/send_to_press`)
  await expectAnsweredAsMissing(press, b.id, 'a press')
  const pressed = await press(a.id)
  expect(pressed.status(), await pressed.text()).toBe(200)
  await expect
    .poll(async () => (await stored(scene, 'jobs', a.id))?.['status'], { timeout: 15_000 })
    .toBe('ordered')
  expect(await stored(scene, 'jobs', b.id), "the other's stays").toMatchObject({ status: 'draft' })
}

/** File a job of the first organisation over the records API. */
const fileJob = (request: APIRequestContext, fields: object) =>
  request.post(recordsOf('jobs'), { data: { fields: { title: 'Quartzite order', ...fields } } })

/** 010 */
const expectConflictNamesNothing = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA } = scene.people
  const held = { reference: 'JOB-0412', domain: 'cards.example' }
  const { b } = await fileTwins(scene, 'jobs.title', 'Card')
  await scene.seedRecord('jobs', { title: 'Feldspar order', ...held }, scene.organizations.b)

  // Hers alone decides a reference; the first to file it has a domain.
  expect((await fileJob(memberA.request, { reference: held.reference })).status()).toBe(201)
  const again = await fileJob(ownerA.request, { reference: held.reference })
  expect(again.status(), 'held by a colleague').toBe(409)
  expect(await again.text()).toContain('reference')
  const taken = await fileJob(memberA.request, { domain: held.domain })
  const told = await taken.text()
  expect(taken.status(), told).toBe(409)
  expect(told).toContain('domain')
  for (const word of ['Feldspar', b.word, scene.organizations.b.id, scene.organizations.b.name]) {
    expect(told).not.toContain(word)
  }
}

/** 011 */
const expectTranslationOfHers = async (scene: TenantScene, ai: AiTestHelper): Promise<void> => {
  const { memberA } = scene.people
  await ai.seedResponse('Quartzite awning', 'Auvent de quartzite')
  await ai.seedResponse('Feldspar awning', 'Auvent de feldspath')
  const brief = (key: 'a' | 'b', name: string) =>
    scene.seedRecord(
      'briefs',
      { body: 'An awning for the shop front', headline: JSON.stringify({ en: `${name} awning` }) },
      scene.organizations[key]
    )
  const hers = String(await brief('a', 'Quartzite'))
  const theirs = String(await brief('b', 'Feldspar'))
  const translate = (id: string) =>
    memberA.request.post('/api/automations/translate-brief/webhook', { data: { id } })

  const missing = await translate(MISSING_ID)
  const other = await translate(theirs)
  expect(other.status(), "the other's, as a missing one").toBe(missing.status())
  expect(await other.text()).not.toMatch(/feldspa/i)
  const kept = async (id: string) =>
    JSON.stringify((await stored(scene, 'briefs', id))?.['headline'])
  expect(await kept(theirs)).not.toContain('Auvent')
  expect(await scene.rows('system.record_translations', { record_id: theirs })).toEqual([])
  const asked = (await ai.getChatRequests()).map((request) => JSON.stringify(request))
  expect(asked.filter((text) => text.includes('Feldspar'))).toEqual([])

  const translated = await translate(hers)
  expect(translated.status(), await translated.text()).toBe(200)
  expect(await kept(hers)).toContain('Auvent de quartzite')
  expect(await scene.rows('system.record_translations', { record_id: hers })).toHaveLength(1)
}

/** 012 */
const expectComputedFieldsOfHers = async (scene: TenantScene, ai: AiTestHelper): Promise<void> => {
  const { memberA, memberB } = scene.people
  await ai.seedResponse('Quartzite needs', 'Summed up for the first')
  await ai.seedResponse('Feldspar needs', 'Summed up for the second')
  const file = async (request: APIRequestContext, body: string) => {
    const filed = await request.post(recordsOf('briefs'), { data: { fields: { body } } })
    expect(filed.status(), await filed.text()).toBe(201)
    return String(((await filed.json()) as { readonly id: string | number }).id)
  }
  const hers = await file(memberA.request, 'Quartzite needs a hundred flyers')
  const theirs = await file(memberB.request, 'Feldspar needs a thousand flyers')
  await computed(memberA.request, hers, 'summary', 'refined')
  await computed(memberB.request, theirs, 'summary', 'refined')

  const list = await readText(memberA.request, recordsOf('briefs'))
  expect(list).toContain('Summed up for the first')
  expect(list).toContain('"_aiCompute"')
  expect(list).not.toContain('Summed up for the second')
  expect(await readText(memberB.request, recordsOf('briefs', theirs))).toContain(
    'Summed up for the second'
  )
  await expectAnsweredAsMissing(
    (id) => memberA.request.get(recordsOf('briefs', id)),
    theirs,
    'the state of a computed value'
  )
}

/** 018 */
const expectCallsGoWithTheirOrganisation = async (scene: TenantScene): Promise<void> => {
  const owner = await scene.addPerson('paula-slate')
  const studio = await scene.createOrganization('Slate Posters', [[owner, 'owner']])
  await scene.workIn(owner, studio)
  for (const [person, title] of [
    [owner, 'Slate evening menu'],
    [scene.people.ownerB, 'Feldspar evening menu'],
  ] as const) {
    const call = await connectWith(scene, (await scene.underTest.mintKey(person)).key)
    expect(await call('_jobs_create', { title }), title).toContain(title)
  }
  const callsNaming = async (word: string): Promise<readonly string[]> =>
    (await scene.rows('system.ai_tool_calls'))
      .filter((row) => JSON.stringify(row).includes(word))
      .map(({ id }) => String(id))
  for (const word of ['Slate', 'Feldspar']) {
    await expect
      .poll(async () => (await callsNaming(word)).length, { message: `the call naming ${word}` })
      .toBe(1)
  }
  const [erased] = await callsNaming('Slate')
  const [kept] = await callsNaming('Feldspar')

  await scene.underTest.close(owner, studio)
  await scene.underTest.erase(studio)
  // The call itself is gone, not only the words of the record it wrote.
  const calls = (await scene.rows('system.ai_tool_calls')).map(({ id }) => String(id))
  expect(await callsNaming('Feldspar'), 'the call of the other organisation').toEqual([kept])
  expect(calls, 'the call made for the erased one').not.toContain(erased)
}

/** An automation putting the app back to its seed every night, or adding what is missing. */
const seededNightly = (mode: 'reset' | 'if-empty', app: AppEncoded = PRINTER): AppEncoded => ({
  ...app,
  automations: [
    ...(app.automations ?? []),
    {
      name: 'nightly-seed',
      ...(app.auth?.organizations === undefined ? {} : { organizations: 'all' as const }),
      trigger: { type: 'cron', expression: '0 3 * * *', timezone: 'Europe/Paris' },
      actions: [{ name: 'seedAgain', type: 'app', operator: 'seed', props: { mode } }],
    },
  ],
})

/** 021 */
const expectNoResetOverCustomers = async (): Promise<void> => {
  await expectRefused(
    seededNightly('reset'),
    ['nightly-seed', 'seedAgain', 'reset', 'every organisation'],
    'a reset over the records of customers'
  )
  await expectAccepted(seededNightly('if-empty'), 'a seed that deletes nothing')
  const alone: AppEncoded = {
    name: 'print-shop',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'notices',
        fields: [{ id: 1, name: 'text', type: 'single-line-text', required: true }],
        permissions: NOTICES.permissions,
      },
    ],
  }
  await expectAccepted(seededNightly('reset', alone), 'a reset of an app with no customers')
  // Customers sign in, and every table is common to them: nothing in it is theirs.
  const common: AppEncoded = {
    ...alone,
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      organizations: { sharedTables: ['notices'] },
    },
  }
  await expectAccepted(seededNightly('reset', common), 'a reset over shared tables alone')
}

/** One road of an organisation, its id left open. */
const inOrganization = (id: string, road: string): string => `/api/organizations/${id}${road}`

/** 022 */
const expectOrganizationAnswersItsOwner = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, ownerB } = scene.people
  const { a, b } = scene.organizations
  for (const road of ['/members', '/invitations', '/api-keys', '/export']) {
    await expectAnsweredAsMissing(
      (id) => ownerB.request.get(inOrganization(id, road)),
      a.id,
      `reading ${road}`
    )
    const hers = await ownerA.request.get(inOrganization(a.id, road))
    expect(hers.status(), `${road}, read by its owner`).toBe(200)
  }

  // A person of the other, a key working in it, and its closing.
  const { members } = await readJson<{
    readonly members: readonly { readonly id: string; readonly userId: string }[]
  }>(ownerA.request, inOrganization(a.id, '/members'))
  const colleague = members.find(({ userId }) => userId === memberA.userId)
  expect(colleague, 'her colleague is listed to her').toBeDefined()
  const key = await scene.underTest.mintKey(memberA)
  for (const [act, path] of [
    ['removing a person', `/members/${String(colleague?.id)}`],
    ['revoking a key', `/api-keys/${key.id}`],
  ] as const) {
    for (const { id } of [a, b]) {
      const answer = await ownerB.request.delete(inOrganization(id, path))
      expect(answer.status(), `${act}, asked by another owner`).toBe(404)
    }
  }
  await expectAnsweredAsMissing(
    (id) => ownerB.request.post(inOrganization(id, '/close'), { data: { name: a.name } }),
    a.id,
    'closing it'
  )
  expect((await key.request.get(recordsOf('jobs'))).status(), 'the key still reads').toBe(200)
  const revoked = await ownerA.request.delete(inOrganization(a.id, `/api-keys/${key.id}`))
  expect(revoked.status(), await revoked.text()).toBe(200)
  expect((await key.request.get(recordsOf('jobs'))).status(), 'revoked by its owner').toBe(401)
}

/** 023 */
const expectFormsCountHers = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, ownerB, both } = scene.people
  const { a, b } = scene.organizations
  const late = await scene.addPerson('tom-late')
  await scene.addMember(a, late, 'member')
  await scene.workIn(late, a)
  await scene.workIn(both, a)
  const visit = async (person: ScenePerson, slot: 'morning' | 'afternoon', label: string) => {
    const answer = await answerForm(person, 'press-visit', { slot })
    const taken = answer.status() === 201
    expect(taken || (answer.status() >= 400 && answer.status() < 500), await answer.text()).toBe(
      true
    )
    return { label, taken }
  }

  // The first fills its own places: one morning, and three visits in all.
  const visits = [
    await visit(memberA, 'morning', 'the morning of the first'),
    await visit(ownerA, 'morning', 'its morning once more'),
    await visit(ownerA, 'afternoon', 'an afternoon'),
    await visit(both, 'afternoon', 'its third visit'),
    await visit(both, 'afternoon', 'the same person again'),
    await visit(late, 'afternoon', 'a fourth visit'),
  ]
  // The second has all of them left, for the person of both too.
  await scene.workIn(both, b)
  visits.push(
    await visit(both, 'afternoon', 'the same person, in her other organisation'),
    await visit(ownerB, 'morning', 'the morning of the second')
  )
  expect(visits.filter(({ taken }) => !taken).map(({ label }) => label)).toEqual([
    'its morning once more',
    'the same person again',
    'a fourth visit',
  ])

  // What she wrote in the first is offered again there, and nowhere else.
  const paperOrder = () => readText(both.request, '/forms/paper-order')
  await scene.workIn(both, a)
  const ordered = await answerForm(both, 'paper-order', { paper: 'Quartzite laid 120 g' })
  expect(ordered.status(), await ordered.text()).toBe(201)
  expect(await paperOrder(), 'her earlier answer').toContain('Quartzite laid')
  const kept = await both.request.put('/api/forms/paper-order/autosave', {
    data: { data: { paper: 'Quartzite wove 90 g' } },
  })
  expect(kept.status(), await kept.text()).toBe(204)
  expect(await paperOrder(), 'her unfinished answer').toContain('Quartzite wove')
  await scene.workIn(both, b)
  expect(await paperOrder(), 'in her other organisation').not.toContain('Quartzite')
  const answers = await scene.rows('system.form_submissions', {
    submitter_user_id: both.userId,
    form_name: 'paper-order',
  })
  const earlier = answers.find(({ status }) => status !== 'draft')
  expect(earlier, 'the answer she sent is kept').toBeDefined()
  const chosen = `/forms/paper-order?from=${String(earlier?.['id'])}`
  expect(await readText(both.request, chosen), 'chosen by its address').not.toContain('Quartzite')
}

/** The status a person is given at an address. */
const opened = async ({ request }: ScenePerson, path: string): Promise<number> =>
  (await request.get(path)).status()

/** 024 */
const expectAnswerLinksStayInside = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB, admin } = scene.people
  const billed = await answerForm(memberA, 'bill', { number: 'F-2026-501' })
  expect(billed.status(), await billed.text()).toBe(201)
  const { editUrl } = (await billed.json()) as { readonly editUrl: string }
  const graded = await answerForm(memberA, 'paper-quiz', { poster_paper: 'gloss' })
  expect(graded.status(), await graded.text()).toBe(201)
  const { resultUrl } = (await graded.json()) as { readonly resultUrl: string }

  for (const [link, address] of [
    ['her answer to change', new URL(editUrl, 'http://shop.example').pathname],
    ['her result', new URL(resultUrl, 'http://shop.example').pathname],
  ] as const) {
    const token = address.split('/').at(-1) ?? ''
    const never = address.replace(token, 'A'.repeat(token.length))
    expect(await opened(memberA, address), `${link}, opened by her`).toBe(200)
    expect(await opened(admin, address), `${link}, opened by staff`).toBe(200)
    expect(await opened(memberB, never), `${link}, a link that never existed`).toBe(404)
    expect(await opened(memberB, address), `${link}, opened from the other`).toBe(404)
  }

  const token = editUrl.split('/').at(-1) ?? ''
  const changed = await memberB.request.put(`/api/forms/bill/submissions/edit/${token}`, {
    data: { number: 'F-2026-999' },
  })
  expect(changed.status(), await changed.text()).toBe(404)
  expect(await scene.rows('invoices', { number: 'F-2026-501' })).toHaveLength(1)
}

/** 025 */
const expectFeedsListNoCustomer = async (scene: TenantScene): Promise<void> => {
  const { memberA, admin } = scene.people
  await scene.seedRecord(
    'jobs',
    { title: 'Quartzite almanac', reference: 'quartzite-almanac' },
    scene.organizations.a
  )
  await scene.seedRecord('notices', { headline: 'Closed on Friday', slug: 'closed-on-friday' })
  for (const [who, request] of Object.entries({
    'a visitor': scene.visitor,
    'a member': memberA.request,
    staff: admin.request,
  })) {
    const feed = await request.get('/news/jobs/feed.xml')
    expect(await feed.text(), `the jobs, for ${who}`).not.toMatch(/quartzite-almanac/i)
    expect(await readText(request, '/news/notices/feed.xml'), `the notices, for ${who}`).toContain(
      'closed-on-friday'
    )
  }
}

/** Hold two live connections in the page of a person, and answer every message they carry. */
const listenFromPage = async (
  page: Page
): Promise<() => Promise<Readonly<Record<string, string>>>> => {
  await page.evaluate(async () => {
    const carried: Record<string, string> = {}
    Object.assign(globalThis, { carried })
    const roads = {
      table: '/api/tables/jobs/subscribe',
      page: '/api/realtime/connection?page=%2Fjobs',
    }
    await Promise.all(
      Object.entries(roads).map(
        ([name, road]) =>
          new Promise<void>((resolve, reject) => {
            const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}${road}`)
            carried[name] = ''
            socket.addEventListener('open', () => resolve())
            socket.addEventListener('error', () => reject(new Error(`${road} did not open`)))
            socket.addEventListener('message', ({ data }) => {
              carried[name] += `${String(data)}\n`
            })
          })
      )
    )
  })
  return () =>
    page.evaluate(() => (globalThis as unknown as { carried: Record<string, string> }).carried)
}

/** File a job and its brief, as a person; answers the id of each. */
const orderTimetable = async (person: ScenePerson, word: string) => ({
  job: await fileAs(person, 'jobs', { title: `${word} timetable` }),
  brief: await fileAs(person, 'briefs', { body: `${word} timetable, on thin paper` }),
})

/** 026 */
const expectConnectionsCarryHers = async (scene: TenantScene, page: Page): Promise<void> => {
  const { memberA, ownerA, ownerB } = scene.people
  await scene.showPageAs(memberA)
  await page.goto('/jobs')
  const carried = await listenFromPage(page)
  const theirs = await orderTimetable(ownerB, 'Feldspar')
  const hers = await orderTimetable(ownerA, 'Quartzite')
  for (const [connection, record] of [
    ['table', 'job'],
    ['page', 'brief'],
  ] as const) {
    const named = async () =>
      [...((await carried())[connection] ?? '').matchAll(/"recordId":"?(\d+)/g)].map(([, id]) => id)
    await expect.poll(named, { message: `${connection}: her own change` }).toContain(hers[record])
    expect(await named(), `${connection}: the other's`).not.toContain(theirs[record])
    expect((await carried())[connection], connection).not.toContain('Feldspar')
  }
}

/** 027 */
const expectMeaningOfHers = async (scene: TenantScene, ai: AiTestHelper): Promise<void> => {
  const { memberA, memberB, admin } = scene.people
  await ai.seedEmbedding('endpaper', [0.2, 0.7, 0.1])
  for (const [{ request }, label] of [
    [memberA, 'Quartzite endpaper'],
    [memberB, 'Feldspar endpaper'],
  ] as const) {
    const filed = await request.post(recordsOf('proofs'), { data: { fields: { label } } })
    expect(filed.status(), await filed.text()).toBe(201)
  }
  // On SQLite the assistant learns new records when staff ask it to.
  const learnt = await admin.request.post('/api/ai/rag/rebuild', { data: {} })
  expect(learnt.status(), await learnt.text()).toBe(200)
  const found = async ({ request }: ScenePerson): Promise<string> => {
    const answer = await request.post('/api/ai/rag/search', {
      data: { query: 'which endpaper did we print', agent: 'archivist' },
    })
    expect(answer.status(), await answer.text()).toBe(200)
    return answer.text()
  }
  for (const word of ['Quartzite', 'Feldspar']) {
    await expect.poll(() => found(admin), { message: 'found by staff' }).toContain(word)
  }
  expect(await found(memberA)).toContain('Quartzite endpaper')
  expect(await found(memberA)).not.toContain('Feldspar')
  expect(await found(memberB)).toContain('Feldspar endpaper')
  expect(await found(memberB)).not.toContain('Quartzite')
}

/** 028 */
const expectConversationWhereSheHadIt = async (
  scene: TenantScene,
  ai: AiTestHelper
): Promise<void> => {
  const { both } = scene.people
  const { a, b } = scene.organizations
  await scene.workIn(both, a)
  await ai.seedResponse('Quartzite calendar', 'It leaves the press on Tuesday')
  const asked = await both.request.post('/api/ai/chat', {
    data: {
      message: 'Is the Quartzite calendar ready?',
      agent: 'front-desk',
      sessionId: 'calendar-talk',
    },
  })
  expect(asked.status(), await asked.text()).toBe(200)
  const sent = await both.request.post('/api/ai/chat/attachments?chat=desk-chat', {
    multipart: {
      file: {
        name: 'dates.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Quartzite dates: 4 May, 9 June'),
      },
    },
  })
  expect(sent.status(), await sent.text()).toBe(201)
  const { attachmentId } = (await sent.json()) as { readonly attachmentId: string }
  const talk = (id: string) => both.request.get(`/api/ai/conversations/${id}`)
  const file = (id: string) => both.request.get(`/api/ai/chat/attachments/${id}`)
  expect(await (await talk('calendar-talk')).text()).toContain('Quartzite calendar')
  expect(await (await file(attachmentId)).text()).toContain('9 June')

  await scene.workIn(both, b)
  expect(await readText(both.request, '/api/ai/conversations')).not.toContain('Quartzite')
  await expectAnsweredAsMissing(talk, 'calendar-talk', 'the conversation')
  await expectAnsweredAsMissing(file, attachmentId, 'the file given to it')

  await scene.workIn(both, a)
  expect(await readText(both.request, '/api/ai/conversations')).toContain('calendar-talk')
}

/** Where a word is looked for among the jobs. */
const searchJobs = (word: string): string => `/api/search/records?q=${word}&tables=jobs`

/** 029 */
const expectWholeAppForStaffAlone = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, admin } = scene.people
  const { a, b } = scene.organizations
  await scene.seedRecord('jobs', { title: 'Gutenberg facsimile' }, b)
  await scene.seedRecord('jobs', { title: 'Letterpress sampler' }, a)
  const sheet = await uploadDocument(ownerA, 'A delivery note')
  await fileAs(ownerA, 'invoices', { number: 'F-2026-601', document: sheet })

  for (const [road, shown] of [
    ['/api/admin/tables/overview', 'invoices'],
    ['/api/admin/buckets/documents/files', sheet],
  ] as const) {
    expect(await readText(admin.request, road), `${road}, for staff`).toContain(shown)
    for (const { request, name } of [memberA, ownerA]) {
      expect((await request.get(road)).status(), `${road}, for ${name}`).toBe(404)
    }
  }

  expect(await readText(admin.request, searchJobs('gutenbreg'))).toContain('facsimile')
  expect(await readText(memberA.request, searchJobs('gutenbreg'))).not.toContain('facsimile')
  expect(await readText(memberA.request, searchJobs('letterpres'))).toContain('sampler')
}

/** 031 */
const expectBookingsTakeHerTimes = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, memberB } = scene.people
  const [first = '', ...others] = await freeTimes(memberB)
  expect(others.length, 'the day has several times').toBeGreaterThan(0)
  const book = (person: ScenePerson, email: string) =>
    answerForm(person, 'workshop-visit', { email, slot: { start: first } })

  const booked = await book(memberA, 'visits@orchard.example')
  expect(booked.status(), await booked.text()).toBe(201)
  expect(await freeTimes(ownerA), 'taken for her colleague').toEqual(others)
  expect(await freeTimes(memberB), 'free for the other').toEqual([first, ...others])
  const taken = await book(ownerA, 'office@orchard.example')
  expect(taken.status(), 'booked again by her colleague').not.toBe(201)
  const theirs = await book(memberB, 'visits@harbour.example')
  expect(theirs.status(), await theirs.text()).toBe(201)
  expect(await freeTimes(memberB), 'taken by its own booking').toEqual(others)
}

/** What is left of the time of the press test, as a person opens its page. */
const timeLeft = async ({ request }: ScenePerson): Promise<number> => {
  const page = await readText(request, '/forms/press-test')
  return Number(/data-form-remaining="(\d+)"/.exec(page)?.[1])
}

/** 032 */
const expectClockOfEach = async (scene: TenantScene): Promise<void> => {
  const { both } = scene.people
  await scene.workIn(both, scene.organizations.a)
  const opened = await timeLeft(both)
  expect(opened, 'close to her twenty minutes').toBeGreaterThan(19 * 60_000)
  await expect
    .poll(() => timeLeft(both), { message: 'her time runs on across reloads' })
    .toBeLessThan(opened - 2000)
  await scene.workIn(both, scene.organizations.b)
  expect(await timeLeft(both), 'a full time in the other').toBeGreaterThan(opened - 2000)
  await scene.workIn(both, scene.organizations.a)
  expect(await timeLeft(both), 'the first still runs').toBeLessThan(opened - 2000)
}

/** 033 */
const expectActivityUnderARule = async (scene: TenantScene): Promise<void> => {
  const { both, ownerA } = scene.people
  const { a, b } = scene.organizations
  await scene.workIn(both, b)
  const elsewhere = await fileAs(both, 'remarks', { body: 'Feldspar comes in reams' })
  await scene.workIn(both, a)
  const hers = await fileAs(both, 'remarks', { body: 'Quartzite comes in rolls' })
  const colleagues = await fileAs(ownerA, 'remarks', { body: 'Quartzite is late again' })
  const seen = async (query: string) =>
    (
      await readJson<{ readonly activities: readonly { readonly recordId: string }[] }>(
        both.request,
        `/api/activity${query}`
      )
    ).activities.map(({ recordId }) => String(recordId))

  // Her remark in the other passes the rule of the table: only the organisation holds it back.
  const inFirst = await seen('?tableName=remarks')
  expect(inFirst, 'her own').toContain(hers)
  expect(inFirst, "her colleague's, under the rule").not.toContain(colleagues)
  expect(inFirst, 'her own, written in the other').not.toContain(elsewhere)
  await scene.workIn(both, b)
  expect(await seen('?tableName=remarks'), 'in the other').toEqual([elsewhere])
}

/** 034 */
const expectStepsKeptWhereAnswered = async (scene: TenantScene): Promise<void> => {
  const { both } = scene.people
  const { a, b } = scene.organizations
  const step = '/api/forms/quote-request/steps/product'
  await scene.workIn(both, a)
  const advanced = await both.request.post(`${step}/advance`, {
    data: { product: 'Quartzite leaflet' },
  })
  expect(advanced.status(), await advanced.text()).toBe(200)
  expect(await readText(both.request, step), 'the way back').toContain('Quartzite leaflet')
  await scene.workIn(both, b)
  expect(await readText(both.request, step), 'in the other').not.toContain('Quartzite')
  await scene.workIn(both, a)
  expect(await readText(both.request, step), 'in the first again').toContain('Quartzite leaflet')
}

/** The shop, with a button on a page that files a brief from what it is sent. */
const WITH_A_PRESS: AppEncoded = {
  ...PRINTER,
  automations: [
    ...(PRINTER.automations ?? []),
    {
      name: 'ask-for-brief',
      trigger: { type: 'manual', requiredRole: 'member' },
      actions: [
        {
          name: 'file',
          type: 'record',
          operator: 'create',
          props: { table: 'briefs', data: { body: '{{trigger.data.input.body}}' } },
        },
      ],
    },
  ],
  pages: [
    ...(PRINTER.pages ?? []),
    {
      name: 'desk',
      path: '/desk',
      access: 'authenticated',
      meta: { lang: 'en-GB', title: 'Desk', description: 'Ask the shop for a brief' },
      components: [
        {
          type: 'button',
          content: 'Ask for a brief',
          action: { type: 'automation', name: 'ask-for-brief', await: true },
        },
      ],
    },
  ],
}

/** 055. What she sends again under one key is sent again within an organisation alone. */
const expectAnsweredOnceInEach = async (scene: TenantScene): Promise<void> => {
  const { both } = scene.people
  const { a, b } = scene.organizations
  const roads = {
    'the answer to a form': {
      path: '/api/forms/bill/submissions',
      data: { number: 'QF-2071' },
      filed: 'invoices',
    },
    'a press on a page': {
      path: '/api/automations/ask-for-brief/form-action',
      data: { inputData: { body: 'Two hundred folded menus' } },
      filed: 'briefs',
    },
  }
  for (const [road, { path, data, filed }] of Object.entries(roads)) {
    const headers = { 'Idempotency-Key': `desk-${randomUUID()}` }
    const send = async () => {
      const sent = await both.request.post(path, { data, headers })
      expect(sent.ok(), `${road}: ${await sent.text()}`).toBe(true)
      return sent.headers()['idempotency-replayed'] === 'true'
    }
    const inEach = async () => [
      (await scene.rows(filed, { organization_id: a.id })).length,
      (await scene.rows(filed, { organization_id: b.id })).length,
    ]
    await scene.workIn(both, a)
    expect(await send(), `${road}, in the first`).toBe(false)
    expect(await send(), `${road}, in the first again`).toBe(true)
    await expect.poll(inEach, { message: road }).toEqual([1, 0])

    await scene.workIn(both, b)
    expect(await send(), `${road}, in the second`).toBe(false)
    expect(await send(), `${road}, in the second again`).toBe(true)
    await expect.poll(inEach, { message: road }).toEqual([1, 1])
  }
}

const BY_A_MEMBER = { approvers: ['member'] } as const

/** The shop, where some work waits for the word of a member. */
const WITH_APPROVALS: AppEncoded = {
  ...PRINTER,
  automations: [
    ...(PRINTER.automations ?? []),
    {
      name: 'close-the-month',
      trigger: ASKED_BY_HER,
      actions: [
        {
          name: 'ask',
          type: 'approval',
          operator: 'request',
          props: {
            ...BY_A_MEMBER,
            message: 'Close the jobs of {{trigger.data.month}}',
            tables: { names: ['jobs'], lock: true },
          },
        },
      ],
    },
    {
      name: 'answer-notice',
      trigger: ASKED_BY_HER,
      actions: [
        {
          name: 'ask',
          type: 'approval',
          operator: 'request',
          props: {
            ...BY_A_MEMBER,
            message: '{{trigger.data.answer}}',
            record: { table: 'notices', id: '{{trigger.data.notice}}', lock: false },
          },
        },
      ],
    },
    {
      name: 'file-brief',
      trigger: { type: 'record', table: 'proofs', events: ['create'] },
      concurrency: { floodProtection: { runs: 2, withinSeconds: 3600, ...BY_A_MEMBER } },
      actions: [
        {
          name: 'file',
          type: 'record',
          operator: 'create',
          props: { table: 'briefs', data: { body: '{{trigger.data.record.label}}' } },
        },
      ],
    },
  ],
}

interface WaitingRequest {
  readonly runId: string
  readonly approvalId: string
  readonly automationName: string
}

const ask = ({ request }: ScenePerson, automation: string, data: object) =>
  request.post(`/api/automations/${automation}/webhook`, { data })

/** The requests of one automation a person may decide, once there are as many as expected. */
const waitingFor = async (
  { request }: ScenePerson,
  automation: string,
  count: number
): Promise<readonly WaitingRequest[]> => {
  const path = '/api/automations/approvals?status=pending'
  const read = async () =>
    (
      await readJson<{ readonly approvals: readonly WaitingRequest[] }>(request, path)
    ).approvals.filter(({ automationName }) => automationName === automation)
  await expect
    .poll(async () => (await read()).length, { message: automation, timeout: 15_000 })
    .toBe(count)
  return read()
}

const decide = async (
  { request }: ScenePerson,
  waiting: WaitingRequest | undefined,
  decision: 'approve' | 'reject'
): Promise<void> => {
  const path = `/api/automations/runs/${waiting?.runId}/approvals/${waiting?.approvalId}/${decision}`
  const answer = await request.post(path, { data: {} })
  expect(answer.status(), await answer.text()).toBe(200)
}

/** 041 */
const expectFreezeOfHersAlone = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, memberB, ownerB } = scene.people
  const file = async ({ request }: ScenePerson, title: string): Promise<number> =>
    (await request.post(recordsOf('jobs'), { data: { fields: { title } } })).status()

  expect((await ask(memberA, 'close-the-month', { month: 'November' })).status()).toBeLessThan(300)
  const [hers] = await waitingFor(ownerA, 'close-the-month', 1)
  expect(await file(ownerA, 'Quartzite poster'), 'while hers waits').toBe(409)
  expect(await file(memberB, 'Feldspar poster'), 'in the other organisation').toBe(201)

  // The other closes its own month meanwhile, and each word frees its own jobs.
  expect((await ask(memberB, 'close-the-month', { month: 'December' })).status()).toBeLessThan(300)
  await waitingFor(ownerB, 'close-the-month', 1)
  await decide(ownerA, hers, 'approve')
  await expect
    .poll(() => file(ownerA, 'Quartzite poster'), { message: 'once hers is approved' })
    .toBe(201)
  expect(await file(memberB, 'Feldspar banner'), "while the other's waits").toBe(409)
}

/** 042 */
const expectBurstOfHersAlone = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, memberB, ownerB } = scene.people
  const filed = async () => (await scene.rows('briefs')).map(({ body }) => String(body)).sort()
  const held = () => scene.rows('system.automation_runs', { status: 'held' })
  // A brief is filed for each proof, past the number once someone says so.
  const prove = async ({ request }: ScenePerson, label: string, outcome: object) => {
    const answer = await request.post(recordsOf('proofs'), { data: { fields: { label } } })
    expect(answer.status(), await answer.text()).toBe(201)
    await expect
      .poll(async () => ({ filed: (await filed()).length, held: (await held()).length }), {
        message: label,
        timeout: 15_000,
      })
      .toEqual(outcome)
  }

  // One organisation sends too many: its third waits, and the first two of the other do not.
  await prove(memberA, 'Quartzite leaflet', { filed: 1, held: 0 })
  await prove(memberA, 'Quartzite menu', { filed: 2, held: 0 })
  await prove(memberA, 'Quartzite sign', { filed: 2, held: 1 })
  await prove(memberB, 'Feldspar leaflet', { filed: 3, held: 1 })
  await prove(memberB, 'Feldspar menu', { filed: 4, held: 1 })
  await prove(memberB, 'Feldspar sign', { filed: 4, held: 2 })

  // Each is asked about its own, and settles nothing else.
  const [hers] = await waitingFor(ownerA, 'file-brief', 1)
  const [theirs] = await waitingFor(ownerB, 'file-brief', 1)
  await decide(ownerB, theirs, 'approve')
  const released = [
    'Feldspar leaflet',
    'Feldspar menu',
    'Feldspar sign',
    'Quartzite leaflet',
    'Quartzite menu',
  ]
  await expect.poll(filed, { timeout: 15_000 }).toEqual(released)
  expect(await held(), 'hers still waits').toHaveLength(1)
  await decide(ownerA, hers, 'reject')
  await expect.poll(async () => (await held()).length, { timeout: 15_000 }).toBe(0)
  expect(await filed(), 'what she refused was never filed').toEqual(released)
}

/** 043 */
const expectAnswersToANoticeOfHers = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, ownerB, admin } = scene.people
  const notice = String(await scene.seedRecord('notices', { headline: 'New prices in January' }))
  const list = ({ request }: ScenePerson) =>
    readText(request, `${recordsOf('notices', notice)}/approvals`)
  const asked = await ask(memberA, 'answer-notice', { notice, answer: 'Quartzite accepts them' })
  expect(asked.status(), await asked.text()).toBeLessThan(300)
  const [hers] = await waitingFor(ownerA, 'answer-notice', 1)
  await decide(ownerA, hers, 'approve')

  for (const reader of [ownerA, admin]) {
    const read = await list(reader)
    expect(read, reader.name).toContain('Quartzite accepts them')
    expect(read, 'who decided').toContain(ownerA.name)
  }
  const other = await list(ownerB)
  expect(other).not.toContain('Quartzite')
  expect(other).not.toContain(ownerA.name)
  expect(JSON.parse(other)).toMatchObject({ approvals: [] })
}

// ─── The doors ─────────────────────────────────────────────────────────────

eachDialect('US-TABLES-PERMISSIONS-ORGANIZATION-DOOR-MATRIX: Doors', (dialect) => {
  test(
    'APP-TABLES-ORGANIZATION-DOOR-001: a printed list holds the records of her organisation only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a job filed in each organisation
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'admin'],
      })
      // WHEN: a member of each and staff open the list to print
      // THEN: each document holds her own job, and that of staff both
      await expectPrintHoldsHers(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-002: several reads sent together answer each for her organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a job filed in each organisation
      const scene = await startTenantApp(PRINTER, { databaseEngine: dialect, people: ['memberA'] })
      // WHEN: a member reads both, an id no record holds, the list and the count in one request
      // THEN: the other's is answered as missing, and the list and count hold hers alone
      await expectBatchReadsHers(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-003: the previews of the links of a record answer for hers only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a brief naming an address, filed in each organisation
      const scene = await startTenantApp(PRINTER, { databaseEngine: dialect, people: ['memberA'] })
      // WHEN: a member asks for the cards and a picture of each
      // THEN: the other's answer as missing, and hers answers
      await expectLinkPreviewsOfHers(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-004: a copy is made of her own record, into her organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a job filed in each organisation
      const scene = await startTenantApp(PRINTER, { databaseEngine: dialect, people: ['memberA'] })
      // WHEN: a member duplicates each
      // THEN: the other's answers as missing and is not copied, and the copy of hers is hers
      await expectCopyOfHers(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-005: a record template files into one organisation, and a repeating one once into each',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a template with two proofs, and one repeating on Mondays
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'memberB'],
      })
      // WHEN: a member files from the first, and the Monday of the second comes twice
      // THEN: the job and its proofs are hers, and each organisation has one weekly job
      await expectTemplatesFileInside(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-006: a cell is coloured on her own record only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a job filed in each organisation
      const scene = await startTenantApp(PRINTER, { databaseEngine: dialect, people: ['memberA'] })
      // WHEN: a member colours a cell of each, alone and in a batch
      // THEN: the other's answers as missing and keeps no colour, and hers has it
      await expectColourOnHers(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-007: a proposal is asked for and dismissed on her own records only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, ai }) => {
      // GIVEN: a brief filed in each organisation, with a field an assistant proposes
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'memberB'],
      })
      // WHEN: a member asks for a proposal on each, then dismisses each
      // THEN: the other's answers as missing and its proposal still waits
      await expectProposalsOnHers(scene, ai)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-008: the forms changing several records at once change hers only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a job filed in each organisation
      const scene = await startTenantApp(PRINTER, { databaseEngine: dialect, people: ['memberA'] })
      // WHEN: a member fills in and deletes with a selection naming the other's job
      // THEN: the whole form answers as for a missing record and writes nothing
      await expectBulkFormOnHers(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-009: a button is pressed on her own record only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a draft job in each organisation, with a button that orders it
      const scene = await startTenantApp(PRINTER, { databaseEngine: dialect, people: ['memberA'] })
      // WHEN: a member presses it on each
      // THEN: the other's answers as missing and stays a draft, and hers is ordered
      await expectPressOnHers(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-010: a value taken in another organisation is refused without a word on who holds it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a job of the other organisation, with a reference and a domain
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA'],
      })
      // WHEN: a member files the reference, a colleague files it again, and she files the domain
      // THEN: the reference is hers, the colleague is refused, and the domain is only said to be taken
      await expectConflictNamesNothing(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-011: a record is translated for its own organisation only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, ai }) => {
      // GIVEN: an English headline in each organisation, and an automation translating one
      const scene = await startTenantApp(PRINTER, { databaseEngine: dialect, people: ['memberA'] })
      // WHEN: a member starts it on each
      // THEN: the other's text is not sent, translated or remembered, and hers is
      await expectTranslationOfHers(scene, ai)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-012: a value an assistant computes, and its state, are read with her records only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, ai }) => {
      // GIVEN: a brief filed by a member of each organisation, both summed up
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'memberB'],
      })
      // WHEN: each reads her briefs, and one reads the other's
      // THEN: each finds her own summary and its state, and nothing of the other's
      await expectComputedFieldsOfHers(scene, ai)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-018: what an assistant was asked to do for an organisation is erased with it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: an assistant connected by an owner of each organisation, which files a job
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['ownerB'],
        env: MCP_ON,
      })
      // WHEN: one of the two is closed and erased
      // THEN: nothing is left of the call made for it, and the other one stays
      await expectCallsGoWithTheirOrganisation(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-021: an automation never puts an app holding customers back to its seed',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a nightly automation, in the shop and in an app with no customers
      // WHEN: it resets the app to its seed, or only fills empty tables
      // THEN: the reset is refused over the records of customers, and accepted elsewhere
      await expectNoResetOverCustomers()
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-022: an organisation answers its owner, and nobody else of another',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: an organisation with an owner, a member and a key
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB'],
      })
      // WHEN: the owner of another reads its people, invitations, keys and export, removes, revokes and closes
      // THEN: she is answered as for one that does not exist, and its own owner is served
      await expectOrganizationAnswersItsOwner(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-023: a form counts its places and keeps its drafts for each organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a form with three places, one of them in the morning, and one answer per account
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB', 'both'],
      })
      // WHEN: the people of both answer it, one of them in each of her organisations
      // THEN: each organisation fills its own places, and her draft and earlier answers stay where she wrote them
      await expectFormsCountHers(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-024: the private links of an answer open in its organisation and for staff',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: an answer she may change and a graded quiz, each with its private link
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'admin'],
      })
      // WHEN: she, staff and a member of the other organisation open them
      // THEN: she and staff read them, and the other is answered as for a link that never existed
      await expectAnswerLinksStayInside(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-025: a feed lists the records of a shared table and of no customer',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a page with a feed over the jobs of customers, and one over the notices to all
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'admin'],
      })
      // WHEN: a visitor, a member and staff read both feeds
      // THEN: the notices are listed to each, and no job to anyone
      await expectFeedsListNoCustomer(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-026: the live connections of a page carry the changes of her organisation only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: a member with the jobs open, holding the connection of a table and that of the page
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'ownerB'],
      })
      // WHEN: each organisation files a job and a brief
      // THEN: both connections name hers, and never the other's
      await expectConnectionsCarryHers(scene, page)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-027: a search by meaning finds the records of her organisation only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, ai }) => {
      // GIVEN: a proof of each organisation, in what an assistant knows
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'admin'],
        env: EVERY_PASSAGE,
      })
      // WHEN: a member of each and staff search the same words
      // THEN: each finds her own, and staff both
      await expectMeaningOfHers(scene, ai)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-028: a conversation and its files stay in the organisation she had it in',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, ai }) => {
      // GIVEN: a person of two organisations who asked the assistant in the first, and gave it a file
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['both'],
      })
      // WHEN: she works in the second, then in the first again
      // THEN: the second answers as for a conversation nobody had, and the first shows it
      await expectConversationWhereSheHadIt(scene, ai)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-029: the figures of the console, the stored files and a mistyped search answer staff everything, a member nothing of another organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: jobs in each organisation and a stored document
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'admin'],
      })
      // WHEN: staff and the people of the first read the figures and the files, and search a mistyped word
      // THEN: staff read everything, the others are refused or find their own alone
      await expectWholeAppForStaffAlone(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-031: a booking takes a time from its own organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a form where the people of a customer book a visit
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB'],
      })
      // WHEN: a member of the first books a time, and both organisations look at what is left
      // THEN: the time is taken for her colleague, and free for the other, which books it too
      await expectBookingsTakeHerTimes(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-032: the time of a timed form runs apart in each organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a form of twenty minutes, and a person of two organisations
      const scene = await startTenantApp(PRINTER, { databaseEngine: dialect, people: ['both'] })
      // WHEN: she opens it in the first, then in the second, then in the first again
      // THEN: the second starts her full time, and the first still runs
      await expectClockOfEach(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-033: the activity under a row rule holds nothing she wrote elsewhere',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: remarks each person reads alone, one of hers in each organisation
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['both', 'ownerA'],
      })
      // WHEN: she reads the activity in each
      // THEN: she is shown what she wrote there, and nothing else
      await expectActivityUnderARule(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-034: the answered steps of a form stay in the organisation she answered in',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a form of two steps, the first answered in one organisation
      const scene = await startTenantApp(PRINTER, { databaseEngine: dialect, people: ['both'] })
      // WHEN: she opens it in the other, then in the first again
      // THEN: the other holds none of her answers, and the first still does
      await expectStepsKeptWhereAnswered(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-041: a table waiting for the approval of one organisation still takes the records of the other',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a month one organisation closes, its jobs waiting for a word
      const scene = await startTenantApp(WITH_APPROVALS, {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB', 'ownerB'],
      })
      // WHEN: both file a job, and the other closes its own month
      // THEN: each waits for its own word alone
      await expectFreezeOfHersAlone(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-042: too many runs in one organisation hold up nothing of the other',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: an automation that holds what comes past its second run
      const scene = await startTenantApp(WITH_APPROVALS, {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB', 'ownerB'],
      })
      // WHEN: both organisations print three proofs, and each settles its own
      // THEN: the briefs of the first two of each are filed at once, and each word settles its own
      await expectBurstOfHersAlone(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-043: what an organisation is asked about a record all share is read by its people and staff',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a notice of the shop, and the answer one organisation approved
      const scene = await startTenantApp(WITH_APPROVALS, {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'ownerB', 'admin'],
      })
      // WHEN: each reads what was asked about the notice
      // THEN: her people and staff read it, and the other organisation finds nothing
      await expectAnswersToANoticeOfHers(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-055: what a person sends again under one key is answered once in each organisation she works in',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a person of two organisations, a form and a button that starts an automation
      const scene = await startTenantApp(WITH_A_PRESS, {
        databaseEngine: dialect,
        people: ['both'],
      })
      // WHEN: she sends the same answer twice under one key in the first, then twice in the second
      // THEN: each organisation holds it once, and only the second sending of each is a repeat
      await expectAnsweredOnceInEach(scene)
    }
  )
})

// ============================================================================
// REGRESSION TEST (exactly one)
// ============================================================================

test(
  'APP-TABLES-ORGANIZATION-DOOR-REGRESSION: a day in a print shop whose two customers meet at no door',
  { tag: ['@regression', '@domain:tables'] },
  async ({ startTenantApp, ai, page }) => {
    test.setTimeout(540_000)

    const scene = await test.step('Setup: the shop, its two customers and staff', () =>
      startTenantApp(PRINTER, {
        people: ['memberA', 'ownerA', 'memberB', 'ownerB', 'both', 'admin'],
        env: { ...EVERY_PASSAGE, ...MCP_ON },
      }))

    // First, the two that count what the app holds or what the assistant was asked.
    await test.step('APP-TABLES-ORGANIZATION-DOOR-002: several reads sent together', async () => {
      await expectBatchReadsHers(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-011: a translation', async () => {
      await expectTranslationOfHers(scene, ai)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-001: a printed list', async () => {
      await expectPrintHoldsHers(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-003: previews of links', async () => {
      await expectLinkPreviewsOfHers(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-004: a copy', async () => {
      await expectCopyOfHers(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-005: record templates', async () => {
      await expectTemplatesFileInside(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-006: a colour set by hand', async () => {
      await expectColourOnHers(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-007: proposals of an assistant', async () => {
      await expectProposalsOnHers(scene, ai)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-008: forms over several records', async () => {
      await expectBulkFormOnHers(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-009: a button pressed', async () => {
      await expectPressOnHers(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-010: a value already taken', async () => {
      await expectConflictNamesNothing(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-012: a value an assistant computes', async () => {
      await expectComputedFieldsOfHers(scene, ai)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-023: places, drafts and earlier answers of a form', async () => {
      await expectFormsCountHers(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-024: the private links of an answer', async () => {
      await expectAnswerLinksStayInside(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-025: the feeds of two pages', async () => {
      await expectFeedsListNoCustomer(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-026: live connections', async () => {
      await expectConnectionsCarryHers(scene, page)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-027: a search by meaning', async () => {
      await expectMeaningOfHers(scene, ai)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-028: a conversation and its file', async () => {
      await expectConversationWhereSheHadIt(scene, ai)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-029: what is for staff alone', async () => {
      await expectWholeAppForStaffAlone(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-031: the times of a booking', async () => {
      await expectBookingsTakeHerTimes(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-032: the time of a timed form', async () => {
      await expectClockOfEach(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-033: the activity under a rule', async () => {
      await expectActivityUnderARule(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-034: the answered steps of a form', async () => {
      await expectStepsKeptWhereAnswered(scene)
    })

    await test.step("APP-TABLES-ORGANIZATION-DOOR-022: an organisation and another's owner", async () => {
      await expectOrganizationAnswersItsOwner(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-018: calls of an assistant, erased with the organisation', async () => {
      await expectCallsGoWithTheirOrganisation(scene)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-021: no reset over customers', async () => {
      await expectNoResetOverCustomers()
    })

    const asking = await test.step('Setup: the shop again, where some work waits for a word', () =>
      startTenantApp(WITH_APPROVALS, {
        people: ['memberA', 'ownerA', 'memberB', 'ownerB', 'admin'],
        freshDatabase: true,
      }))

    await test.step('APP-TABLES-ORGANIZATION-DOOR-041: a table waiting for an approval', async () => {
      await expectFreezeOfHersAlone(asking)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-042: too many runs at once', async () => {
      await expectBurstOfHersAlone(asking)
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-043: the approvals of a shared record', async () => {
      await expectAnswersToANoticeOfHers(asking)
    })

    const pressing = await test.step('Setup: the shop again, where a page asks for a brief', () =>
      startTenantApp(WITH_A_PRESS, { people: ['both'], freshDatabase: true }))

    await test.step('APP-TABLES-ORGANIZATION-DOOR-055: the same key in two organisations', async () => {
      await expectAnsweredOnceInEach(pressing)
    })
  }
)
