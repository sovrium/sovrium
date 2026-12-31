/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E specs for AI field values a person reviews (`review: true`).
 *
 * Source story: docs/user-stories/as-developer/tables/field-types/ai/ai-review.md
 *   → US-TABLES-FIELD-TYPES-AI-AI-REVIEW (DEC-1569)
 *
 * A reviewed AI field is never written by the engine. What the model computes
 * is held as a proposal beside the record (`_aiCompute.<field>` reads
 * `proposed` and carries `proposal`), and only a person who may write the
 * field stores it, through the ordinary record update. She may also ask for
 * proposals on rows that already exist, and dismiss them.
 *
 * Every model call goes to the AI mock (`ai` fixture); none of these specs
 * reaches a real provider. The seeds are matched in seed order against the
 * request's message, so a criterion seeds the most specific pattern first:
 * the editor's notes (only `briefing` sends them), then the teaser prompt
 * (only `teaser` uses it), then the article's body (every field sends it).
 */

test.use({ serverMode: 'inprocess' })

const APP_NAME = 'ai-review-app'

/** The reviewed article table every criterion but the narrowed one boots. */
const reviewApp = {
  name: APP_NAME,
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'body', type: 'long-text' },
        // Only admins read or write it: `briefing` reads it as a source.
        { id: 3, name: 'editor_notes', type: 'long-text' },
        {
          id: 4,
          name: 'summary',
          type: 'ai-summary',
          sourceFields: ['body'],
          computeOn: 'both',
          review: true,
        },
        {
          id: 5,
          name: 'briefing',
          type: 'ai-summary',
          sourceFields: ['body', 'editor_notes'],
          computeOn: 'both',
          review: true,
        },
        {
          id: 6,
          name: 'teaser',
          type: 'ai-generate',
          sourceFields: ['body'],
          prompt: 'Write a teaser for this article: {{body}}',
          computeOn: 'both',
          review: true,
        },
        // Proposed only when a person asks: no write computes a manual field.
        {
          id: 7,
          name: 'digest',
          type: 'ai-summary',
          sourceFields: ['body'],
          computeOn: 'manual',
          review: true,
        },
        // An AI field that is not reviewed: no proposal can be asked for it.
        {
          id: 8,
          name: 'excerpt',
          type: 'ai-summary',
          sourceFields: ['body'],
          computeOn: 'manual',
        },
        {
          id: 9,
          name: 'topic',
          type: 'ai-categorize',
          sourceFields: ['title'],
          categories: ['harbour', 'weather', 'events'],
          computeOn: 'update',
          review: true,
        },
        { id: 10, name: 'created_by', type: 'created-by' },
      ],
      permissions: {
        read: 'authenticated',
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
        fields: [
          { field: 'editor_notes', read: ['admin'], write: ['admin'] },
          { field: 'teaser', read: ['admin', 'member'], write: ['admin'] },
        ],
      },
    },
  ],
  pages: [
    {
      id: 'articles',
      name: 'articles',
      path: '/articles',
      meta: { lang: 'en-US', title: 'Articles', description: 'Articles and their summaries' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'articles' },
          columns: [
            { field: 'title', label: 'Title' },
            { field: 'summary', label: 'Summary' },
            { field: 'teaser', label: 'Teaser' },
            // A member may read the briefing but not one of its sources: no text, no buttons.
            { field: 'briefing', label: 'Briefing' },
          ],
        },
      ],
    },
  ],
  automations: [
    // A run nobody signed in started (a webhook): it reads and lists an article, then writes
    // into its summary the text the caller sends. What a step sees of a waiting proposal.
    {
      name: 'relay-summary',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'readArticle',
          type: 'record',
          operator: 'read',
          props: { table: 'articles', id: '{{trigger.data.body.id}}' },
        },
        {
          name: 'listArticles',
          type: 'record',
          operator: 'list',
          props: {
            table: 'articles',
            filter: {
              conditions: [
                { field: 'title', operator: 'equals', value: '{{trigger.data.body.title}}' },
              ],
            },
          },
        },
        {
          name: 'writeSummary',
          type: 'record',
          operator: 'update',
          props: {
            table: 'articles',
            data: { summary: '{{trigger.data.body.summary}}' },
            filter: {
              conditions: [
                { field: 'title', operator: 'equals', value: '{{trigger.data.body.title}}' },
              ],
            },
          },
        },
        respondWithStepOutput({ read: '{{steps.readArticle}}', list: '{{steps.listArticles}}' }),
      ],
    },
  ],
} as const

/** The same app after the topic list lost `events`: what an accepted topic is checked against. */
const narrowedApp = {
  ...reviewApp,
  tables: [
    {
      ...reviewApp.tables[0],
      fields: reviewApp.tables[0].fields.map((field) =>
        field.name === 'topic' ? { ...field, categories: ['harbour', 'weather'] } : field
      ),
    },
  ],
} as const

/** The reviewed article table opened to everyone for reading: a public table. */
const publicReviewApp = {
  ...reviewApp,
  name: APP_NAME,
  tables: [
    {
      ...reviewApp.tables[0],
      permissions: { ...reviewApp.tables[0].permissions, read: 'all' as const },
    },
  ],
} as const

/**
 * The reviewed article table where each person reads only the articles she wrote, and an
 * article may be shared with someone else: the row rule and the share at the proposal doors.
 */
const ownArticlesReviewApp = {
  ...reviewApp,
  name: APP_NAME,
  tables: [
    {
      ...reviewApp.tables[0],
      permissions: { ...reviewApp.tables[0].permissions, share: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'created_by', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
  ],
} as const

const HARBOUR_BODY =
  'The harbour reopens on Monday after three weeks of repairs to the north quay and its lights.'
const HARBOUR_PROPOSAL = 'The harbour reopens Monday once the north quay repairs end.'
const STORM_BODY = 'A storm warning holds every ferry in port until Thursday evening.'
const STORM_PROPOSAL = 'Ferries stay in port until Thursday evening because of the storm.'
const EDITOR_NOTES = 'Embargoed until the mayor speaks; do not name the contractor.'
const BRIEFING_PROPOSAL = 'Briefing: harbour reopening, embargoed until the mayor speaks.'
const TEASER_PROPOSAL = 'Teaser: the lights come back on at the north quay.'

/** The fixtures every criterion uses, so a @spec and its regression step share one body. */
type ReviewFixtures = Pick<
  ServerFixtures,
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedViewer'
  | 'signOut'
  | 'executeQuery'
  | 'ai'
> & { readonly request: APIRequestContext; readonly page: Page }

interface AiComputeEntry {
  readonly status: string
  readonly error?: string
  readonly proposal?: string
}

interface ReadRecord {
  readonly id: number | string
  readonly fields: Record<string, unknown>
  readonly _aiCompute?: Record<string, AiComputeEntry>
}

// ─────────────────────────────────────────────────────────────────────────────
// Requests
// ─────────────────────────────────────────────────────────────────────────────

async function createArticle(
  request: APIRequestContext,
  fields: Record<string, unknown>
): Promise<string> {
  const response = await request.post('/api/tables/articles/records', { data: { fields } })
  expect(response.status(), `create ${JSON.stringify(fields)}`).toBe(201)
  return String(((await response.json()) as { id: number | string }).id)
}

async function readArticle(request: APIRequestContext, id: string): Promise<ReadRecord> {
  const response = await request.get(`/api/tables/articles/records/${id}`)
  expect(response.status()).toBe(200)
  return (await response.json()) as ReadRecord
}

async function listArticles(request: APIRequestContext): Promise<readonly ReadRecord[]> {
  const response = await request.get('/api/tables/articles/records')
  expect(response.status()).toBe(200)
  return ((await response.json()) as { records: ReadRecord[] }).records
}

/**
 * Poll one field's `_aiCompute` entry until its status is one of `until`.
 * Polls the explicit status, never the stored value: a proposal is by
 * definition not in the stored value.
 */
async function pollEntry(
  request: APIRequestContext,
  id: string,
  field: string,
  until: readonly string[]
): Promise<AiComputeEntry> {
  const deadline = Date.now() + (process.env.CI ? 15_000 : 8000)
  let lastSeen = 'absent'
  while (Date.now() < deadline) {
    const entry = (await readArticle(request, id))._aiCompute?.[field]
    if (entry !== undefined) {
      lastSeen = entry.status
      if (until.includes(entry.status)) return entry
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(
    `articles.${field} of record ${id} did not reach [${until.join(', ')}]; last seen '${lastSeen}'`
  )
}

const askProposals = (
  request: APIRequestContext,
  field: string,
  recordIds: readonly (string | number)[]
) => request.post('/api/tables/articles/proposals', { data: { field, recordIds } })

const dismissProposals = (
  request: APIRequestContext,
  field: string,
  recordIds: readonly (string | number)[]
) => request.post('/api/tables/articles/proposals/dismiss', { data: { field, recordIds } })

/** The column as the database holds it: what a proposal must never be. */
async function storedValue(
  executeQuery: ExecuteQueryFn,
  id: string,
  field: string
): Promise<unknown> {
  const result = await executeQuery(`SELECT ${field} AS value FROM articles WHERE id = $1`, [
    Number(id),
  ])
  return result.rows[0]?.value ?? null
}

/** The newest update entry of the activity log for one article. */
async function latestUpdate(
  executeQuery: ExecuteQueryFn,
  id: string
): Promise<{ readonly userId: string | null; readonly changes: Record<string, unknown> }> {
  const result = await executeQuery(
    `SELECT user_id, changes FROM system.activity_logs
      WHERE table_name = 'articles' AND record_id = $1 AND action = 'update'
      ORDER BY created_at DESC, seq DESC LIMIT 1`,
    [id]
  )
  const row = result.rows[0]
  expect(row, `an update entry for article ${id}`).toBeDefined()
  const changes = typeof row.changes === 'string' ? JSON.parse(row.changes) : row.changes
  return { userId: row.user_id ?? null, changes: (changes ?? {}) as Record<string, unknown> }
}

/** The chat requests the mock received whose message holds `text`. */
async function chatRequestsMentioning(ai: ReviewFixtures['ai'], text: string): Promise<number> {
  return (await ai.getChatRequests()).filter((r) => (r.userMessage ?? '').includes(text)).length
}

/** Seed the three answers, most specific first (the mock answers the first seed that matches). */
async function seedArticleAnswers(ai: ReviewFixtures['ai']): Promise<void> {
  await ai.reset()
  await ai.seedResponse('Embargoed until the mayor speaks', BRIEFING_PROPOSAL)
  await ai.seedResponse('Write a teaser', TEASER_PROPOSAL)
  await ai.seedResponse('three weeks of repairs', HARBOUR_PROPOSAL)
  await ai.seedResponse('storm warning holds every ferry', STORM_PROPOSAL)
}

// ─────────────────────────────────────────────────────────────────────────────
// Criteria — each named expect*, shared by its @spec and its regression step
// ─────────────────────────────────────────────────────────────────────────────

async function expectProposalHeldThenAccepted(fx: ReviewFixtures): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedMember } = fx
  await seedArticleAnswers(ai)

  // GIVEN: a member who writes an article with a body
  const member = await createAuthenticatedMember({ email: 'review-001-writer@example.com' })
  const id = await createArticle(request, { title: 'Harbour reopening', body: HARBOUR_BODY })

  // WHEN: the reviewed summary has been computed
  const proposed = await pollEntry(request, id, 'summary', ['proposed', 'failed', 'refined'])

  // THEN: the model's answer waits as a proposal, and the record holds nothing for it
  expect(proposed.status).toBe('proposed')
  expect(proposed.proposal).toBe(HARBOUR_PROPOSAL)
  expect((await readArticle(request, id)).fields['summary'] ?? null).toBeNull()
  expect(await storedValue(executeQuery, id, 'summary')).toBeNull()

  // WHEN: she accepts it by writing its value with the ordinary update
  const accept = await request.patch(`/api/tables/articles/records/${id}`, {
    data: { fields: { summary: HARBOUR_PROPOSAL } },
  })

  // THEN: the value is stored, the field reads refined, and the proposal is gone
  expect(accept.status()).toBe(200)
  const after = await readArticle(request, id)
  expect(after.fields['summary']).toBe(HARBOUR_PROPOSAL)
  expect(after._aiCompute?.['summary']?.status).toBe('refined')
  expect(after._aiCompute?.['summary']?.proposal).toBeUndefined()
  expect(await storedValue(executeQuery, id, 'summary')).toBe(HARBOUR_PROPOSAL)

  // AND: the activity log records the update as hers, the summary coming from a proposal
  const entry = await latestUpdate(executeQuery, id)
  expect(entry.userId).toBe(member.user.id)
  expect(entry.changes['acceptedProposals']).toEqual(['summary'])
}

async function expectSourceEditProposesReplacement(fx: ReviewFixtures): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedMember } = fx
  await seedArticleAnswers(ai)

  // GIVEN: an existing article whose summary a member accepted
  const member = await createAuthenticatedMember({ email: 'review-002-writer@example.com' })
  const id = await createArticle(request, { title: 'Harbour works', body: HARBOUR_BODY })
  await pollEntry(request, id, 'summary', ['proposed'])
  const accept = await request.patch(`/api/tables/articles/records/${id}`, {
    data: { fields: { summary: HARBOUR_PROPOSAL } },
  })
  expect(accept.status()).toBe(200)

  // WHEN: she edits the article's body
  const edit = await request.patch(`/api/tables/articles/records/${id}`, {
    data: { fields: { body: STORM_BODY } },
  })
  expect(edit.status()).toBe(200)

  // THEN: a replacement is proposed, and the field keeps the value she accepted
  const replacement = await pollEntry(request, id, 'summary', ['proposed'])
  expect(replacement.proposal).toBe(STORM_PROPOSAL)
  expect((await readArticle(request, id)).fields['summary']).toBe(HARBOUR_PROPOSAL)
  expect(await storedValue(executeQuery, id, 'summary')).toBe(HARBOUR_PROPOSAL)

  // WHEN: she writes a summary of her own instead
  const typed = await request.patch(`/api/tables/articles/records/${id}`, {
    data: { fields: { summary: 'Ferries wait out the storm; the quay reopens next week.' } },
  })
  expect(typed.status()).toBe(200)

  // THEN: her value is stored, the proposal is gone, and nothing is recorded as accepted
  const after = await readArticle(request, id)
  expect(after.fields['summary']).toBe('Ferries wait out the storm; the quay reopens next week.')
  expect(after._aiCompute?.['summary']?.status).toBe('skipped')
  expect(after._aiCompute?.['summary']?.proposal).toBeUndefined()
  const entry = await latestUpdate(executeQuery, id)
  expect(entry.userId).toBe(member.user.id)
  expect(entry.changes['acceptedProposals']).toBeUndefined()
}

async function expectProposalsAskedForExistingRows(fx: ReviewFixtures): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedMember } = fx
  await seedArticleAnswers(ai)

  // GIVEN: a member wrote two articles before anyone asked for a digest
  await createAuthenticatedMember({ email: 'review-003-editor@example.com' })
  const quay = await createArticle(request, { title: 'Quay repairs', body: HARBOUR_BODY })
  const ferry = await createArticle(request, { title: 'Ferry delays', body: STORM_BODY })

  // GIVEN: the writes' own proposals have settled (summary, briefing and teaser compute on
  // every write), so every model request from here on is one the digest request started
  for (const id of [quay, ferry]) {
    for (const field of ['summary', 'briefing', 'teaser']) {
      await pollEntry(request, id, field, ['proposed'])
    }
  }
  const requestsBeforeAsking = (await ai.getChatRequests()).length

  // GIVEN: their manual digest has never been computed (the control)
  expect((await readArticle(request, quay))._aiCompute?.['digest']).toBeUndefined()
  expect((await readArticle(request, ferry))._aiCompute?.['digest']).toBeUndefined()

  // WHEN: she asks for digest proposals on both
  const asked = await askProposals(request, 'digest', [quay, ferry])

  // THEN: the request is accepted for both, and each record gets its own proposal
  expect(asked.status()).toBe(202)
  expect(await asked.json()).toEqual({ requested: 2 })
  expect((await pollEntry(request, quay, 'digest', ['proposed'])).proposal).toBe(HARBOUR_PROPOSAL)
  expect((await pollEntry(request, ferry, 'digest', ['proposed'])).proposal).toBe(STORM_PROPOSAL)
  expect(await storedValue(executeQuery, quay, 'digest')).toBeNull()
  expect(await storedValue(executeQuery, ferry, 'digest')).toBeNull()

  // AND: asking sent exactly one model request per record, and nothing else
  expect(await ai.getChatRequests()).toHaveLength(requestsBeforeAsking + 2)

  // WHEN: she dismisses the proposal on the second
  const dismissed = await dismissProposals(request, 'digest', [ferry])

  // THEN: it is removed, the field keeps what it held, and the first still waits
  expect(dismissed.status()).toBe(200)
  expect(await dismissed.json()).toEqual({ dismissed: 1 })
  const second = await readArticle(request, ferry)
  expect(second._aiCompute?.['digest']?.status).toBe('skipped')
  expect(second._aiCompute?.['digest']?.proposal).toBeUndefined()
  expect(second.fields['digest'] ?? null).toBeNull()
  expect((await readArticle(request, quay))._aiCompute?.['digest']?.proposal).toBe(HARBOUR_PROPOSAL)
}

async function expectProposalTextFollowsSourceReads(fx: ReviewFixtures): Promise<void> {
  const { request, ai, createAuthenticatedAdmin, createAuthenticatedMember } = fx
  const { createAuthenticatedViewer, signOut } = fx
  await seedArticleAnswers(ai)

  // GIVEN: an admin writes an article with its editor's notes, and every proposal arrives
  await createAuthenticatedAdmin({ email: 'review-004-admin@example.com' })
  const id = await createArticle(request, {
    title: 'Harbour embargo',
    body: HARBOUR_BODY,
    editor_notes: EDITOR_NOTES,
  })
  expect((await pollEntry(request, id, 'briefing', ['proposed'])).proposal).toBe(BRIEFING_PROPOSAL)
  expect((await pollEntry(request, id, 'teaser', ['proposed'])).proposal).toBe(TEASER_PROPOSAL)
  expect((await pollEntry(request, id, 'summary', ['proposed'])).proposal).toBe(HARBOUR_PROPOSAL)
  await signOut()

  // WHEN: a member, who may not read the editor's notes, reads the article
  await createAuthenticatedMember({ email: 'review-004-member@example.com' })
  const memberRead = await readArticle(request, id)
  const memberList = await listArticles(request)
  const memberRaw = await (await request.get(`/api/tables/articles/records/${id}`)).text()
  const memberListRaw = await (await request.get('/api/tables/articles/records')).text()

  // THEN: she sees the summary's proposal (the control) and that a briefing waits, without its text
  expect(memberRead._aiCompute?.['summary']?.proposal).toBe(HARBOUR_PROPOSAL)
  expect(memberRead._aiCompute?.['briefing']?.status).toBe('proposed')
  expect(memberRead._aiCompute?.['briefing']?.proposal).toBeUndefined()
  const memberListed = memberList.find((record) => String(record.id) === id)
  expect(memberListed?._aiCompute?.['briefing']?.proposal).toBeUndefined()
  expect(memberRaw).not.toContain(BRIEFING_PROPOSAL)
  expect(memberListRaw).not.toContain(BRIEFING_PROPOSAL)
  await signOut()

  // WHEN: a viewer, who may not read the teaser, reads the article
  await createAuthenticatedViewer({ email: 'review-004-viewer@example.com' })
  const viewerRead = await readArticle(request, id)
  const viewerRaw = await (await request.get(`/api/tables/articles/records/${id}`)).text()
  const viewerListRaw = await (await request.get('/api/tables/articles/records')).text()

  // THEN: the teaser's entry and its text reach her nowhere, and the summary's still does
  expect(viewerRead._aiCompute?.['teaser']).toBeUndefined()
  expect(viewerRaw).not.toContain(TEASER_PROPOSAL)
  expect(viewerListRaw).not.toContain(TEASER_PROPOSAL)
  expect(viewerRead._aiCompute?.['summary']?.proposal).toBe(HARBOUR_PROPOSAL)
}

async function expectRefusalsAskNoModel(fx: ReviewFixtures): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedAdmin, createAuthenticatedMember } = fx
  const { signOut } = fx
  await seedArticleAnswers(ai)

  // GIVEN: an article whose teaser and briefing proposals wait, written by an admin
  await createAuthenticatedAdmin({ email: 'review-005-admin@example.com' })
  const id = await createArticle(request, {
    title: 'Harbour refusals',
    body: HARBOUR_BODY,
    editor_notes: EDITOR_NOTES,
  })
  await pollEntry(request, id, 'teaser', ['proposed'])
  await pollEntry(request, id, 'briefing', ['proposed'])
  await pollEntry(request, id, 'summary', ['proposed'])
  await signOut()
  const chatRequestsBefore = (await ai.getChatRequests()).length

  // WHEN: someone without a session asks or dismisses
  const anonymousAsk = await askProposals(request, 'summary', [id])
  const anonymousDismiss = await dismissProposals(request, 'summary', [id])

  // THEN: both answer 401
  expect(anonymousAsk.status()).toBe(401)
  expect(anonymousDismiss.status()).toBe(401)

  // WHEN: a member, who may read the teaser but not write it, accepts, asks and dismisses
  await createAuthenticatedMember({ email: 'review-005-member@example.com' })
  const acceptTeaser = await request.patch(`/api/tables/articles/records/${id}`, {
    data: { fields: { teaser: TEASER_PROPOSAL } },
  })
  const askTeaser = await askProposals(request, 'teaser', [id])
  const dismissTeaser = await dismissProposals(request, 'teaser', [id])

  // THEN: each answers 404
  expect(acceptTeaser.status()).toBe(404)
  expect(askTeaser.status()).toBe(404)
  expect(dismissTeaser.status()).toBe(404)

  // WHEN: she asks for a briefing, whose editor's notes she may not read
  const askBriefing = await askProposals(request, 'briefing', [id])
  const dismissBriefing = await dismissProposals(request, 'briefing', [id])

  // THEN: 404, as for a field that is not reviewed
  expect(askBriefing.status()).toBe(404)
  expect(dismissBriefing.status()).toBe(404)
  expect((await askProposals(request, 'excerpt', [id])).status()).toBe(404)

  // AND: no model was asked, and the teaser and briefing are untouched
  expect(await ai.getChatRequests()).toHaveLength(chatRequestsBefore)
  expect(await storedValue(executeQuery, id, 'teaser')).toBeNull()
  expect((await readArticle(request, id))._aiCompute?.['teaser']?.proposal).toBe(TEASER_PROPOSAL)
  expect((await readArticle(request, id))._aiCompute?.['briefing']?.status).toBe('proposed')
}

async function expectAcceptCheckedAsTyped(
  fx: ReviewFixtures,
  rebootNarrowed: () => Promise<void>
): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedAdmin } = fx
  await ai.reset()
  await ai.seedResponse('Lantern parade', 'events')

  // GIVEN: an admin asks for a topic proposal on an article about a festival
  const admin = { email: 'review-006-admin@example.com', password: 'TestPassword123!' }
  await createAuthenticatedAdmin(admin)
  const id = await createArticle(request, { title: 'Lantern parade on the events calendar' })
  expect((await askProposals(request, 'topic', [id])).status()).toBe(202)
  expect((await pollEntry(request, id, 'topic', ['proposed'])).proposal).toBe('events')

  // GIVEN: the app's topic list then drops `events`
  await rebootNarrowed()
  await createAuthenticatedAdmin({ email: 'review-006-admin-again@example.com' })

  // WHEN: she accepts the waiting proposal
  const accept = await request.patch(`/api/tables/articles/records/${id}`, {
    data: { fields: { topic: 'events' } },
  })

  // THEN: the value is refused as a typed one would be, and the proposal still waits
  expect(accept.status()).toBe(400)
  expect(await storedValue(executeQuery, id, 'topic')).toBeNull()
  const after = await readArticle(request, id)
  expect(after._aiCompute?.['topic']?.status).toBe('proposed')
  expect(after._aiCompute?.['topic']?.proposal).toBe('events')

  // AND: a category still in the list is accepted (the control)
  const typed = await request.patch(`/api/tables/articles/records/${id}`, {
    data: { fields: { topic: 'harbour' } },
  })
  expect(typed.status()).toBe(200)
}

async function expectGridShowsProposalAsText(fx: ReviewFixtures): Promise<void> {
  const { page, request, executeQuery, ai, signOut } = fx
  const { createAuthenticatedMember, createAuthenticatedViewer } = fx
  const MARKUP = '<b>Quay</b> reopens <img src="x" onerror="window.__proposalRan=1">'
  await ai.reset()
  await ai.seedResponse('Write a teaser', TEASER_PROPOSAL)
  await ai.seedResponse('three weeks of repairs', MARKUP)
  await ai.seedResponse('storm warning holds every ferry', STORM_PROPOSAL)

  // GIVEN: a member's three articles whose summaries wait as proposals, the first one holding
  // markup; on the first, the teaser (she may read it, not write it) and the briefing (she may
  // read it, not its editor's notes) wait too
  const member = await createAuthenticatedMember({ email: 'review-007-member@example.com' })
  const quay = await createArticle(request, { title: 'GRID-QUAY', body: HARBOUR_BODY })
  const storm = await createArticle(request, { title: 'GRID-STORM', body: STORM_BODY })
  const gone = await createArticle(request, { title: 'GRID-GONE', body: STORM_BODY })
  for (const id of [quay, storm, gone]) await pollEntry(request, id, 'summary', ['proposed'])
  await pollEntry(request, quay, 'teaser', ['proposed'])
  expect((await pollEntry(request, quay, 'briefing', ['proposed'])).proposal).toBeUndefined()
  const cellOf = (title: string, field: string) =>
    page.getByRole('row').filter({ hasText: title }).locator(`[data-field="${field}"]`)
  const quayCell = cellOf('GRID-QUAY', 'summary')
  const stormCell = cellOf('GRID-STORM', 'summary')

  // WHEN: the member opens the articles page
  await page.goto('/articles')
  await expect(page.getByRole('table')).toBeVisible()

  // THEN: the proposal shows as the characters the model wrote, never as markup
  await expect(quayCell).toContainText('<b>Quay</b> reopens')
  await expect(quayCell.locator('b')).toHaveCount(0)
  await expect(quayCell.locator('img[src="x"]')).toHaveCount(0)
  expect(await page.evaluate(() => (window as { __proposalRan?: number }).__proposalRan)).toBe(
    undefined
  )

  // AND: where she reads the proposal in full, may write the field and may update the record,
  // she gets two real buttons, each named and described by the proposal it acts on
  const quayAccept = quayCell.getByRole('button', { name: 'Accept suggestion' })
  const quayDismiss = quayCell.getByRole('button', { name: 'Dismiss suggestion' })
  await expect(quayAccept).toBeVisible()
  await expect(quayAccept).toHaveAccessibleDescription(MARKUP)
  await expect(quayDismiss).toHaveAccessibleDescription(MARKUP)
  await expect(stormCell.getByRole('button', { name: 'Accept suggestion' })).toBeVisible()

  // AND: the teaser, a field she may read but not write, shows its proposal without either button
  const teaserCell = cellOf('GRID-QUAY', 'teaser')
  await expect(teaserCell).toContainText(TEASER_PROPOSAL)
  await expect(teaserCell.getByRole('button', { name: 'Accept suggestion' })).toHaveCount(0)
  await expect(teaserCell.getByRole('button', { name: 'Dismiss suggestion' })).toHaveCount(0)

  // AND: the briefing, whose proposal she may not read in full, shows neither its text nor a button
  const briefingCell = cellOf('GRID-QUAY', 'briefing')
  await expect(briefingCell).not.toContainText('reopens')
  await expect(briefingCell.getByRole('button', { name: 'Accept suggestion' })).toHaveCount(0)
  await expect(briefingCell.getByRole('button', { name: 'Dismiss suggestion' })).toHaveCount(0)

  // WHEN: she accepts the first, and the update is still on its way
  let releaseAccept: () => void = () => undefined
  const acceptHeld = new Promise<void>((resolve) => {
    releaseAccept = resolve
  })
  const quayRecordUrl = `**/api/tables/articles/records/${quay}`
  await page.route(quayRecordUrl, async (route) => {
    if (route.request().method() === 'PATCH') await acceptHeld
    await route.continue()
  })
  await quayAccept.click()

  // THEN: both of its buttons are disabled and the cell says the suggestion is being saved
  await expect(quayAccept).toBeDisabled()
  await expect(quayDismiss).toBeDisabled()
  await expect(quayCell).toContainText('Saving…')

  // WHEN: the update arrives
  releaseAccept()
  await page.unroute(quayRecordUrl)

  // THEN: the value is stored as written, as her update from a proposal, and the buttons are gone
  await expect.poll(async () => (await readArticle(request, quay)).fields['summary']).toBe(MARKUP)
  await expect(quayCell.getByRole('button', { name: 'Accept suggestion' })).toHaveCount(0)
  const accepted = await latestUpdate(executeQuery, quay)
  expect(accepted.userId).toBe(member.user.id)
  expect(accepted.changes['acceptedProposals']).toEqual(['summary'])

  // WHEN: she dismisses the second from the keyboard
  await stormCell.getByRole('button', { name: 'Dismiss suggestion' }).focus()
  await page.keyboard.press('Enter')

  // THEN: the proposal is gone and the field keeps nothing
  await expect
    .poll(async () => (await readArticle(request, storm))._aiCompute?.['summary']?.status)
    .toBe('skipped')
  expect((await readArticle(request, storm)).fields['summary'] ?? null).toBeNull()

  // GIVEN: the third article is removed after the page drew its buttons, so the page is stale
  const goneAccept = cellOf('GRID-GONE', 'summary').getByRole('button', {
    name: 'Accept suggestion',
  })
  await expect(goneAccept).toBeVisible()
  await executeQuery('DELETE FROM articles WHERE id = $1', [Number(gone)])

  // WHEN: she presses its Accept
  const goneAnswer = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' &&
      new URL(response.url()).pathname === `/api/tables/articles/records/${gone}`
  )
  await goneAccept.click()

  // THEN: the server refuses it, the page says nothing was changed, and nothing is stored or
  // recorded as accepted
  expect((await goneAnswer).status()).toBe(404)
  await expect(page.locator('[data-toast-message]')).toHaveText(
    'Nothing was changed. Reload the page and try again.'
  )
  const left = await executeQuery('SELECT COUNT(*)::int AS n FROM articles WHERE id = $1', [
    Number(gone),
  ])
  expect(left.rows[0]?.n).toBe(0)
  const loggedAsAccepted = await executeQuery(
    `SELECT COUNT(*)::int AS n FROM system.activity_logs
      WHERE table_name = 'articles' AND record_id = $1 AND changes::text LIKE '%acceptedProposals%'`,
    [gone]
  )
  expect(loggedAsAccepted.rows[0]?.n).toBe(0)
  await signOut()

  // GIVEN: a new proposal waits on another article
  await createAuthenticatedMember({ email: 'review-007-second@example.com' })
  const later = await createArticle(request, { title: 'GRID-LATER', body: STORM_BODY })
  await pollEntry(request, later, 'summary', ['proposed'])
  await signOut()

  // WHEN: a viewer, who may read the summary but not update articles, opens the page
  await createAuthenticatedViewer({ email: 'review-007-viewer@example.com' })
  await page.goto('/articles')
  const laterCell = cellOf('GRID-LATER', 'summary')

  // THEN: she reads the proposal's text, and is offered neither button
  await expect(laterCell).toContainText(STORM_PROPOSAL)
  await expect(laterCell.getByRole('button', { name: 'Accept suggestion' })).toHaveCount(0)
  await expect(laterCell.getByRole('button', { name: 'Dismiss suggestion' })).toHaveCount(0)
}

async function expectRestoreNeverAccepts(fx: ReviewFixtures): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedMember } = fx
  await seedArticleAnswers(ai)

  // GIVEN: a member accepted an article's summary, then wrote a summary of her own
  await createAuthenticatedMember({ email: 'review-016-writer@example.com' })
  const id = await createArticle(request, { title: 'Quay versions', body: HARBOUR_BODY })
  await pollEntry(request, id, 'summary', ['proposed'])
  const accept = await request.patch(`/api/tables/articles/records/${id}`, {
    data: { fields: { summary: HARBOUR_PROPOSAL } },
  })
  expect(accept.status()).toBe(200)
  const typed = await request.patch(`/api/tables/articles/records/${id}`, {
    data: { fields: { summary: 'The north quay is open again.' } },
  })
  expect(typed.status()).toBe(200)

  // GIVEN: she asked again, and the very text she had accepted waits as a proposal
  expect((await askProposals(request, 'summary', [id])).status()).toBe(202)
  expect((await pollEntry(request, id, 'summary', ['proposed'])).proposal).toBe(HARBOUR_PROPOSAL)

  // WHEN: she restores the version in which she had accepted it
  const historyUrl = `/api/tables/articles/records/${id}/history`
  const before = (await (await request.get(historyUrl)).json()) as {
    history: readonly { readonly id?: string; readonly action: string }[]
  }
  expect(before.history.map((entry) => entry.action)).toEqual(['create', 'update', 'update'])
  const acceptedVersion = String(before.history[1]?.id)
  const restored = await request.post(`${historyUrl}/${acceptedVersion}/restore`)
  expect(restored.status()).toBe(200)
  expect((await restored.json()) as { restoredFields: readonly string[] }).toMatchObject({
    restoredFields: expect.arrayContaining(['summary']),
  })

  // THEN: the value is back, as a write that ended the proposal, never as an acceptance
  const after = await readArticle(request, id)
  expect(after.fields['summary']).toBe(HARBOUR_PROPOSAL)
  expect(after._aiCompute?.['summary']?.status).toBe('skipped')
  expect(after._aiCompute?.['summary']?.proposal).toBeUndefined()
  const entry = await latestUpdate(executeQuery, id)
  expect(entry.changes['acceptedProposals']).toBeUndefined()
  const history = (await (await request.get(historyUrl)).json()) as {
    history: readonly { readonly restoredFrom?: string }[]
  }
  expect(history.history.at(-1)?.restoredFrom).toBe(acceptedVersion)
}

async function expectRequestSizeRefusedBeforeModel(fx: ReviewFixtures): Promise<void> {
  const { request, ai, createAuthenticatedAdmin } = fx
  await ai.reset()

  // GIVEN: an admin and an existing article
  await createAuthenticatedAdmin({ email: 'review-008-admin@example.com' })
  const id = await createArticle(request, { title: 'Sizes' })
  const before = (await ai.getChatRequests()).length

  // WHEN: she asks naming no record, then 101 records
  const none = await askProposals(request, 'digest', [])
  const tooMany = await askProposals(
    request,
    'digest',
    Array.from({ length: 101 }, () => id)
  )

  // THEN: both are refused with 400 and no model is asked
  expect(none.status()).toBe(400)
  expect(tooMany.status()).toBe(400)
  expect(await ai.getChatRequests()).toHaveLength(before)
}

async function expectCeilingSendsNothing(fx: ReviewFixtures): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedAdmin } = fx
  await seedArticleAnswers(ai)

  // GIVEN: an app whose operator allows one waiting proposal per field, and an admin's
  // first article, whose own proposals (summary, briefing, teaser) and digest all wait
  await createAuthenticatedAdmin({ email: 'review-008-ceiling@example.com' })
  const first = await createArticle(request, {
    title: 'First under the ceiling',
    body: HARBOUR_BODY,
  })
  for (const field of ['summary', 'briefing', 'teaser']) {
    await pollEntry(request, first, field, ['proposed'])
  }
  expect((await askProposals(request, 'digest', [first])).status()).toBe(202)
  expect((await pollEntry(request, first, 'digest', ['proposed'])).proposal).toBe(HARBOUR_PROPOSAL)

  // GIVEN: a second article, written while every reviewed field is at its ceiling
  const second = await createArticle(request, {
    title: 'Second over the ceiling',
    body: STORM_BODY,
  })
  const secondSummary = await pollEntry(request, second, 'summary', ['failed', 'proposed'])
  expect(secondSummary.status).toBe('failed')

  // WHEN: she asks for a digest proposal on the second while the first waits
  expect((await askProposals(request, 'digest', [second])).status()).toBe(202)

  // THEN: nothing is sent for it, and the field reads failed, naming the ceiling
  const digest = await pollEntry(request, second, 'digest', ['failed', 'proposed'])
  expect(digest.status).toBe('failed')
  expect(digest.error).toMatch(/ceiling|AI_PROPOSALS_MAX_PER_FIELD/i)
  expect(digest.proposal).toBeUndefined()
  expect(await storedValue(executeQuery, second, 'digest')).toBeNull()

  // AND: no model request ever carried the second article's body, from its write or the ask
  expect(await chatRequestsMentioning(ai, 'storm warning holds every ferry')).toBe(0)
}

async function expectExpiredProposalGone(fx: ReviewFixtures): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedMember } = fx
  await seedArticleAnswers(ai)

  // A proposal's age is read from its status row's updated_at, the time it was proposed.
  // GIVEN: an article whose summary proposal is 31 days old
  await createAuthenticatedMember({ email: 'review-009-writer@example.com' })
  const id = await createArticle(request, { title: 'Old quay news', body: HARBOUR_BODY })
  expect((await pollEntry(request, id, 'summary', ['proposed'])).proposal).toBe(HARBOUR_PROPOSAL)
  await executeQuery(
    `UPDATE system.ai_compute_status SET updated_at = NOW() - INTERVAL '31 days'
      WHERE app_id = $1 AND table_name = 'articles' AND record_id = $2 AND field_name = 'summary'`,
    [APP_NAME, id]
  )

  // WHEN: the article is read
  const read = await readArticle(request, id)

  // THEN: the old proposal is neither shown nor waiting
  expect(read._aiCompute?.['summary']?.proposal).toBeUndefined()
  expect(read._aiCompute?.['summary']?.status).not.toBe('proposed')

  // WHEN: she writes the same text into the summary
  const write = await request.patch(`/api/tables/articles/records/${id}`, {
    data: { fields: { summary: HARBOUR_PROPOSAL } },
  })

  // THEN: it is stored as a value she typed, not as an accepted proposal
  expect(write.status()).toBe(200)
  expect((await latestUpdate(executeQuery, id)).changes['acceptedProposals']).toBeUndefined()
  expect((await readArticle(request, id))._aiCompute?.['summary']?.status).toBe('skipped')
}

async function expectNoProviderNoProposal(fx: ReviewFixtures): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedMember } = fx
  await ai.reset()

  // GIVEN: an app with reviewed fields and no AI provider, and a member's new article
  await createAuthenticatedMember({ email: 'review-010-writer@example.com' })
  const id = await createArticle(request, { title: 'No provider', body: HARBOUR_BODY })

  // WHEN: the article is read
  const read = await readArticle(request, id)

  // THEN: the reviewed summary reads failed, naming the missing provider, with no proposal
  expect(read._aiCompute?.['summary']?.status).toBe('failed')
  expect(read._aiCompute?.['summary']?.error).toEqual(
    expect.stringContaining('AI provider not configured')
  )
  expect(read._aiCompute?.['summary']?.proposal).toBeUndefined()
  expect(await storedValue(executeQuery, id, 'summary')).toBeNull()

  // WHEN: she asks for a digest proposal
  const asked = await askProposals(request, 'digest', [id])

  // THEN: 503, and nothing is asked for
  expect(asked.status()).toBe(503)
  expect((await readArticle(request, id))._aiCompute?.['digest']?.status).not.toBe('pending')
  expect(await ai.getChatRequests()).toHaveLength(0)
}

async function expectExportAndErasureCoverProposals(fx: ReviewFixtures): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedMember } = fx
  await seedArticleAnswers(ai)

  // GIVEN: a member's own article whose summary proposal waits
  const member = await createAuthenticatedMember({ email: 'review-011-author@example.com' })
  const id = await createArticle(request, { title: 'Export the quay', body: HARBOUR_BODY })
  await pollEntry(request, id, 'summary', ['proposed'])

  // WHEN: she exports her data
  const exported = await request.get('/api/account/export')
  expect(exported.status()).toBe(200)
  const body = (await exported.json()) as {
    authoredRecords: readonly {
      readonly recordId: string
      readonly fields: Record<string, unknown>
      readonly proposals?: Record<string, string>
    }[]
  }

  // THEN: her article carries the waiting proposal beside its fields, never inside them
  const article = body.authoredRecords.find((record) => record.recordId === id)
  expect(article?.proposals?.['summary']).toBe(HARBOUR_PROPOSAL)
  expect(article?.fields['summary'] ?? null).toBeNull()

  // GIVEN: the proposal row exists before erasure (the control)
  const statusRows = `SELECT COUNT(*)::int AS n FROM system.ai_compute_status
     WHERE app_id = $1 AND table_name = 'articles' AND record_id = $2`
  expect((await executeQuery(statusRows, [APP_NAME, id])).rows[0]?.n).toBeGreaterThan(0)

  // WHEN: she deletes her account and the erasure runs
  const scheduled = await request.post('/api/account/delete', { data: { confirm: true } })
  expect(scheduled.status()).toBe(202)
  await executeQuery(
    `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
    [member.user.id]
  )
  const purge = await request.post('/api/account/purge-due', {
    headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
  })
  expect(purge.status()).toBe(200)

  // THEN: no status row of her article, and so no proposal, is left
  expect((await executeQuery(statusRows, [APP_NAME, id])).rows[0]?.n).toBe(0)
}

async function expectBatchAcceptRecordedPerRecord(fx: ReviewFixtures): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedAdmin, createAuthenticatedMember } = fx
  const { signOut } = fx
  await seedArticleAnswers(ai)

  // GIVEN: an admin wrote two articles, the first with editor's notes; their proposals wait
  await createAuthenticatedAdmin({ email: 'review-012-admin@example.com' })
  const quay = await createArticle(request, {
    title: 'Batch quay',
    body: HARBOUR_BODY,
    editor_notes: EDITOR_NOTES,
  })
  const storm = await createArticle(request, { title: 'Batch storm', body: STORM_BODY })
  expect((await pollEntry(request, quay, 'summary', ['proposed'])).proposal).toBe(HARBOUR_PROPOSAL)
  expect((await pollEntry(request, quay, 'briefing', ['proposed'])).proposal).toBe(
    BRIEFING_PROPOSAL
  )
  expect((await pollEntry(request, storm, 'summary', ['proposed'])).proposal).toBe(STORM_PROPOSAL)
  await signOut()

  // WHEN: a member, who may not read the editor's notes, writes both articles in one batch
  // update: the first gets its summary's and its briefing's proposed values, the second her own
  const member = await createAuthenticatedMember({ email: 'review-012-member@example.com' })
  const batch = await request.patch('/api/tables/articles/records/batch', {
    data: {
      records: [
        { id: Number(quay), fields: { summary: HARBOUR_PROPOSAL, briefing: BRIEFING_PROPOSAL } },
        { id: Number(storm), fields: { summary: 'Ferries wait for Thursday evening.' } },
      ],
    },
  })
  expect(batch.status()).toBe(200)

  // THEN: the first article's log entry is hers and records the summary, which she could
  // read in full, as accepted; the briefing, whose source she may not read, is a typed value
  const quayEntry = await latestUpdate(executeQuery, quay)
  expect(quayEntry.userId).toBe(member.user.id)
  expect(quayEntry.changes['acceptedProposals']).toEqual(['summary'])
  expect(await storedValue(executeQuery, quay, 'summary')).toBe(HARBOUR_PROPOSAL)
  const quayAfter = await readArticle(request, quay)
  expect(quayAfter._aiCompute?.['summary']?.status).toBe('refined')
  expect(quayAfter._aiCompute?.['briefing']?.status).toBe('skipped')

  // AND: the second article's entry is hers with nothing accepted, and its proposal is gone
  const stormEntry = await latestUpdate(executeQuery, storm)
  expect(stormEntry.userId).toBe(member.user.id)
  expect(stormEntry.changes['acceptedProposals']).toBeUndefined()
  const stormAfter = await readArticle(request, storm)
  expect(stormAfter._aiCompute?.['summary']?.status).toBe('skipped')
  expect(stormAfter._aiCompute?.['summary']?.proposal).toBeUndefined()
}

async function expectAutomationSeesNoProposalText(fx: ReviewFixtures): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedMember } = fx
  await seedArticleAnswers(ai)

  // GIVEN: a member's article whose summary proposal waits
  await createAuthenticatedMember({ email: 'review-013-writer@example.com' })
  const id = await createArticle(request, { title: 'Relay quay', body: HARBOUR_BODY })
  expect((await pollEntry(request, id, 'summary', ['proposed'])).proposal).toBe(HARBOUR_PROPOSAL)

  // WHEN: a webhook starts a run nobody signed in started: it reads and lists the article,
  // then writes into its summary the text the caller sends, here the text the model proposed
  const posted = await request.post('/api/automations/relay-summary/webhook', {
    data: { id, title: 'Relay quay', summary: HARBOUR_PROPOSAL },
  })
  expect(posted.status()).toBe(200)
  const output = (
    (await posted.json()) as {
      output: {
        read: { record?: ReadRecord }
        list: { records: readonly ReadRecord[] }
      }
    }
  ).output

  // THEN: the read and list steps see that a summary waits, and never its text
  expect(output.read.record?._aiCompute?.['summary']?.status).toBe('proposed')
  expect(output.read.record?._aiCompute?.['summary']?.proposal).toBeUndefined()
  const listed = output.list.records.find((record) => String(record.id) === id)
  expect(listed?._aiCompute?.['summary']?.status).toBe('proposed')
  expect(listed?._aiCompute?.['summary']?.proposal).toBeUndefined()
  expect(JSON.stringify(output)).not.toContain(HARBOUR_PROPOSAL)

  // AND: the update step's value is an ordinary write by the run, never an acceptance: it is
  // stored, it ends the proposal, and no entry records an accepted proposal, though it matches
  const after = await readArticle(request, id)
  expect(after.fields['summary']).toBe(HARBOUR_PROPOSAL)
  expect(after._aiCompute?.['summary']?.status).toBe('skipped')
  expect(after._aiCompute?.['summary']?.proposal).toBeUndefined()
  const accepted = await executeQuery(
    `SELECT COUNT(*)::int AS n FROM system.activity_logs
      WHERE table_name = 'articles' AND record_id = $1 AND changes::text LIKE '%acceptedProposals%'`,
    [id]
  )
  expect(accepted.rows[0]?.n).toBe(0)
}

async function expectRecordIdsResolvedToTheirRow(fx: ReviewFixtures): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedAdmin } = fx
  await seedArticleAnswers(ai)

  // GIVEN: an admin's two articles, whose own proposals have settled, the second then trashed
  await createAuthenticatedAdmin({ email: 'review-014-admin@example.com' })
  const quay = await createArticle(request, { title: 'Canonical quay', body: HARBOUR_BODY })
  const trashed = await createArticle(request, { title: 'Trashed ferry', body: STORM_BODY })
  for (const id of [quay, trashed]) {
    for (const field of ['summary', 'briefing', 'teaser']) {
      await pollEntry(request, id, field, ['proposed'])
    }
  }
  const deleted = await request.delete(`/api/tables/articles/records/${trashed}`)
  expect(deleted.ok(), 'the second article moves to the trash').toBe(true)
  const before = (await ai.getChatRequests()).length

  // WHEN: she names the first article three times, its id written three ways
  const asked = await askProposals(request, 'digest', [quay, `0${quay}`, `00${quay}`])

  // THEN: it is asked for once, and one model request is sent
  expect(asked.status()).toBe(202)
  expect(await asked.json()).toEqual({ requested: 1 })
  expect((await pollEntry(request, quay, 'digest', ['proposed'])).proposal).toBe(HARBOUR_PROPOSAL)
  await new Promise((resolve) => setTimeout(resolve, 1000))
  expect(await ai.getChatRequests()).toHaveLength(before + 1)

  // AND: one status row holds the digest, under the article's own id
  const rows = await executeQuery(
    `SELECT record_id FROM system.ai_compute_status
      WHERE app_id = $1 AND table_name = 'articles' AND field_name = 'digest'
        AND record_id IN ($2, $3, $4)`,
    [APP_NAME, quay, `0${quay}`, `00${quay}`]
  )
  expect(rows.rows.map((row) => String(row.record_id))).toEqual([quay])

  // WHEN: she names a trashed article, one that does not exist beside a live one, or a text
  // that is no id of the table
  for (const ids of [[trashed], [quay, '999999'], ['harbour']]) {
    const refusedAsk = await askProposals(request, 'digest', ids)
    const refusedDismiss = await dismissProposals(request, 'digest', ids)

    // THEN: the whole request answers 404, on ask and on dismiss
    expect(refusedAsk.status(), `ask ${JSON.stringify(ids)}`).toBe(404)
    expect(refusedDismiss.status(), `dismiss ${JSON.stringify(ids)}`).toBe(404)
  }

  // AND: no model was asked, and the live article's digest still waits
  expect(await ai.getChatRequests()).toHaveLength(before + 1)
  expect((await readArticle(request, quay))._aiCompute?.['digest']?.proposal).toBe(HARBOUR_PROPOSAL)
}

async function expectOverlongAnswerNotHeld(fx: ReviewFixtures): Promise<void> {
  const { request, executeQuery, ai, createAuthenticatedAdmin } = fx
  // 35,000 bytes of text: over the 32,768-byte limit of a proposal
  const OVERLONG = 'The quay lights flicker. '.repeat(1400)
  await seedArticleAnswers(ai)

  // GIVEN: an admin's article whose own proposals have settled
  await createAuthenticatedAdmin({ email: 'review-015-admin@example.com' })
  const id = await createArticle(request, { title: 'Overlong quay', body: HARBOUR_BODY })
  for (const field of ['summary', 'briefing', 'teaser']) {
    await pollEntry(request, id, field, ['proposed'])
  }

  // WHEN: she asks for a digest, and the model answers with an over-long text
  await ai.reset()
  await ai.seedResponse('three weeks of repairs', OVERLONG)
  expect((await askProposals(request, 'digest', [id])).status()).toBe(202)

  // THEN: nothing is held, and the field reads failed, naming the limit
  const digest = await pollEntry(request, id, 'digest', ['failed', 'proposed'])
  expect(digest.status).toBe('failed')
  expect(digest.error).toMatch(/size|too long|32/i)
  expect(digest.proposal).toBeUndefined()
  expect(await storedValue(executeQuery, id, 'digest')).toBeNull()
  const held = await executeQuery(
    `SELECT proposal FROM system.ai_compute_status
      WHERE app_id = $1 AND table_name = 'articles' AND record_id = $2 AND field_name = 'digest'`,
    [APP_NAME, id]
  )
  expect(held.rows[0]?.proposal ?? null).toBeNull()
}

async function expectRowRuleRefusedRecordAnswers404(fx: ReviewFixtures): Promise<void> {
  const { request, ai, createAuthenticatedMember } = fx
  await seedArticleAnswers(ai)

  // GIVEN: Nadia's article, whose own proposals have settled
  await createAuthenticatedMember({ email: 'review-018-nadia@example.com' })
  const hers = await createArticle(request, { title: 'Nadia quay', body: HARBOUR_BODY })
  for (const field of ['summary', 'teaser']) {
    await pollEntry(request, hers, field, ['proposed'])
  }

  // AND: Omar, another member, with an article of his own; the row rule hides Nadia's from him
  await createAuthenticatedMember({ email: 'review-018-omar@example.com' })
  const his = await createArticle(request, { title: 'Omar ferry', body: STORM_BODY })
  await pollEntry(request, his, 'summary', ['proposed'])
  expect((await request.get(`/api/tables/articles/records/${hers}`)).status()).toBe(404)
  const before = (await ai.getChatRequests()).length

  // WHEN: Omar names Nadia's article, alone and beside his own, to ask and to dismiss
  for (const ids of [[hers], [his, hers]]) {
    const asked = await askProposals(request, 'digest', ids)
    const dismissed = await dismissProposals(request, 'summary', ids)

    // THEN: the whole request answers 404, as for a record that does not exist
    expect(asked.status(), `ask ${JSON.stringify(ids)}`).toBe(404)
    expect(dismissed.status(), `dismiss ${JSON.stringify(ids)}`).toBe(404)
  }

  // AND: no model was asked, and his own summary still waits
  await new Promise((resolve) => setTimeout(resolve, 1000))
  expect(await ai.getChatRequests()).toHaveLength(before)
  expect((await readArticle(request, his))._aiCompute?.['summary']?.proposal).toBe(STORM_PROPOSAL)

  // AND: asking for his own article alone is taken, so the 404 came from hers
  expect((await askProposals(request, 'digest', [his])).status()).toBe(202)
}

async function expectShareOpensNoProposalDoor(fx: ReviewFixtures): Promise<void> {
  const { request, ai, createAuthenticatedMember, createAuthenticatedViewer, signOut } = fx
  const password = 'TestPassword123!'
  const vera = { email: 'review-019-vera@example.com', password }
  const omar = { email: 'review-019-omar@example.com', password }
  const signInAs = async (who: { email: string; password: string }) => {
    const signedIn = await request.post('/api/auth/sign-in/email', { data: who })
    expect(signedIn.ok(), `sign in ${who.email}`).toBe(true)
  }
  await seedArticleAnswers(ai)

  // GIVEN: Nadia's article, whose summary proposal waits, shared at edit with Vera (a viewer,
  // whose role may not update) and with Omar (a member, whose role may); the row rule hides it
  // from both
  await createAuthenticatedViewer(vera)
  await signOut()
  await createAuthenticatedMember(omar)
  await signOut()
  await createAuthenticatedMember({ email: 'review-019-nadia@example.com' })
  const shared = await createArticle(request, { title: 'Shared quay', body: HARBOUR_BODY })
  await pollEntry(request, shared, 'summary', ['proposed'])
  for (const email of [vera.email, omar.email]) {
    const made = await request.post(`/api/tables/articles/records/${shared}/shares`, {
      data: { email, level: 'edit', notify: false },
    })
    expect(made.status(), await made.text()).toBe(201)
  }
  await signOut()

  // WHEN: Vera, who reaches the article only through the share, asks and dismisses
  await signInAs(vera)
  expect((await request.get(`/api/tables/articles/records/${shared}`)).status()).toBe(200)
  const before = (await ai.getChatRequests()).length
  const veraAsk = await askProposals(request, 'digest', [shared])
  const veraDismiss = await dismissProposals(request, 'summary', [shared])

  // THEN: both answer 404, and no model is asked
  expect(veraAsk.status()).toBe(404)
  expect(veraDismiss.status()).toBe(404)
  await new Promise((resolve) => setTimeout(resolve, 1000))
  expect(await ai.getChatRequests()).toHaveLength(before)
  await signOut()

  // WHEN: Omar, whose role may update the table and read the digest and its source, reads the
  // article through the share, then asks and dismisses
  await signInAs(omar)
  expect((await request.get(`/api/tables/articles/records/${shared}`)).status()).toBe(200)
  const omarAsk = await askProposals(request, 'digest', [shared])
  const omarDismiss = await dismissProposals(request, 'summary', [shared])

  // THEN: a share opens no proposal door, so the row rule still hides the article there: 404,
  // no model is asked, and Nadia's summary proposal still waits
  expect(omarAsk.status()).toBe(404)
  expect(omarDismiss.status()).toBe(404)
  await new Promise((resolve) => setTimeout(resolve, 1000))
  expect(await ai.getChatRequests()).toHaveLength(before)
  expect((await readArticle(request, shared))._aiCompute?.['summary']?.status).toBe('proposed')
}

async function expectSignedOutReadGetsNoProposalText(fx: ReviewFixtures): Promise<void> {
  const { request, ai, createAuthenticatedMember, signOut } = fx
  await seedArticleAnswers(ai)

  // GIVEN: on a table everyone may read, a member's article whose summary proposal waits
  await createAuthenticatedMember({ email: 'review-017-member@example.com' })
  const id = await createArticle(request, { title: 'Public harbour', body: HARBOUR_BODY })
  expect((await pollEntry(request, id, 'summary', ['proposed'])).proposal).toBe(HARBOUR_PROPOSAL)
  await signOut()

  // WHEN: a visitor who is not signed in reads the article and the list
  const visitorRead = await readArticle(request, id)
  const visitorList = await listArticles(request)
  const visitorRaw = await (await request.get(`/api/tables/articles/records/${id}`)).text()
  const visitorListRaw = await (await request.get('/api/tables/articles/records')).text()

  // THEN: she learns that a summary waits, never its text
  expect(visitorRead._aiCompute?.['summary']?.status).toBe('proposed')
  expect(visitorRead._aiCompute?.['summary']?.proposal).toBeUndefined()
  const listed = visitorList.find((record) => String(record.id) === id)
  expect(listed?._aiCompute?.['summary']?.proposal).toBeUndefined()
  expect(visitorRaw).not.toContain(HARBOUR_PROPOSAL)
  expect(visitorListRaw).not.toContain(HARBOUR_PROPOSAL)

  // THEN: a signed-in member reading the same article gets the text (the control)
  await createAuthenticatedMember({ email: 'review-017-reader@example.com' })
  expect((await readArticle(request, id))._aiCompute?.['summary']?.proposal).toBe(HARBOUR_PROPOSAL)
}

// ─────────────────────────────────────────────────────────────────────────────
// Specs
// ─────────────────────────────────────────────────────────────────────────────

test.describe('US-TABLES-FIELD-TYPES-AI-AI-REVIEW: AI field values a person reviews', () => {
  test(
    'APP-TABLES-FIELD-AI-REVIEW-001: a reviewed AI field holds the answer of the model as a proposal and leaves the column empty, and a person accepts it with the ordinary update, which the activity log records as hers',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app, with an AI provider (the mock)
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: a member writes an article and later writes the proposal's value into the summary
      // THEN: the proposal waits outside the column, then is stored as hers, logged as accepted
      await expectProposalHeldThenAccepted({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-002: editing a source of an existing record proposes a replacement while the field keeps its value, and writing a different value ends the proposal without recording it as accepted',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: a member edits the body of an article whose summary she accepted, then types her own
      // THEN: a replacement is proposed over the kept value, and her own value ends it unlogged
      await expectSourceEditProposesReplacement({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-003: a person asks for proposals on rows that already exist, and dismissing one leaves the field as it was',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: a member asks for digest proposals on two existing rows, then dismisses one
      // THEN: each row gets its proposal outside the column, and the dismissed one keeps nothing
      await expectProposalsAskedForExistingRows({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-004: the text of a proposal reaches only a reader who may read the field and every one of its sources, on a single read and on a list',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app, with field read rules on the notes and the teaser
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: a member and a viewer read an article whose briefing and teaser proposals wait
      // THEN: the briefing text is hidden from the member, the teaser entry from the viewer
      await expectProposalTextFollowsSourceReads({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-005: asking, accepting and dismissing answer 401 without a session and 404 to a person who may not write the field or read a source, and no model is asked',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app, with field write and read rules
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: an anonymous caller and a member without the right permissions ask, accept and dismiss
      // THEN: 401 then 404 everywhere, and the mock records no new model request
      await expectRefusalsAskNoModel({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-006: an accepted value is checked as a value typed into the field, so a category the field no longer lists is refused and the proposal waits',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app, later restarted on the same database with a shorter topic list
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: an admin accepts a topic proposal the shorter list no longer holds
      // THEN: 400, the column stays empty, and the proposal still waits
      await expectAcceptCheckedAsTyped(
        {
          page,
          request,
          executeQuery,
          ai,
          signOut,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          createAuthenticatedViewer,
        },
        async () => {
          await startServerWithSchema(narrowedApp)
        }
      )
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-007: the grid shows a waiting proposal as text, never as markup, with accept and dismiss only for a person who reads it in full and may write the field and update the record, and a refused accept changes nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app and its articles page
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: a member accepts one proposal, dismisses another from the keyboard, presses accept on
      // a record removed since the page was drawn, then a viewer opens the page
      // THEN: the text shows as characters, the buttons appear only where all three conditions
      // hold, the accept and dismiss apply, the stale accept is refused, the viewer gets no buttons
      await expectGridShowsProposalAsText({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-008: a request naming no record or more than 100 is refused before any model call, and a field at its proposal ceiling sends nothing and reads failed',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      const fx = {
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      }
      // GIVEN: the reviewed article app
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: an admin asks naming no record, then 101
      // THEN: 400 both times, and no model request
      await expectRequestSizeRefusedBeforeModel(fx)
      // GIVEN: the operator allows one waiting proposal per field (read at boot, so spawned)
      await signOut()
      await startServerWithSchema(reviewApp, {
        freshDatabase: true,
        mode: 'spawn',
        env: { AI_PROPOSALS_MAX_PER_FIELD: '1' },
      })
      // WHEN: she asks for a second proposal while the first waits
      // THEN: nothing is sent and the field reads failed, naming the ceiling
      await expectCeilingSendsNothing(fx)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-009: a proposal older than 30 days is not shown and cannot be accepted',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: a member's summary proposal is backdated 31 days and she writes its text
      // THEN: the proposal is not shown, and her write is not recorded as accepted
      await expectExpiredProposalGone({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-010: with no AI provider configured, a reviewed field reads failed, nothing is proposed, and asking for proposals answers 503',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app with no AI provider configured
      await startServerWithSchema(reviewApp, { freshDatabase: true, useAi: false })
      // WHEN: a member writes an article and asks for a digest proposal
      // THEN: the summary reads failed naming the provider, and the request answers 503
      await expectNoProviderNoProposal({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-011: the account export carries the waiting proposals of an authored record, and erasing the author deletes them',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app, whose articles record their author
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: a member exports her data, then her account is erased
      // THEN: the export carries the proposal beside the fields, and no status row is left
      await expectExportAndErasureCoverProposals({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-012: a batch update that writes the value of a proposal accepts it per record, logged as accepted only where the person may read the field and every source',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app, with a read rule on the editor's notes
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: a member batch-updates two articles, one with proposed values, one with her own
      // THEN: each record's log entry is hers, accepting only the proposal she could read in full
      await expectBatchAcceptRecordedPerRecord({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-013: an automation step sees that a proposal waits and never its text, and an update step writing a reviewed field is an ordinary write that is never an acceptance',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app, with a webhook automation that reads, lists and updates an article
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: a webhook run reads a waiting proposal and writes the same text into the field
      // THEN: the steps carry the status without the text, and the write ends the proposal unlogged
      await expectAutomationSeesNoProposalText({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-014: the records a request names are resolved to their rows first, so one record named in several forms is asked for once, and a trashed, missing or malformed id answers 404 before any model call',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: an admin names one article in three forms, then a trashed, a missing and a malformed id
      // THEN: one request and one status row for the article, and 404 for the others with no model request
      await expectRecordIdsResolvedToTheirRow({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-015: an answer longer than the size limit of a proposal is not held, and the field reads failed',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: the model answers a digest request with 35,000 bytes of text
      // THEN: no proposal is held and the field reads failed, naming the limit
      await expectOverlongAnswerNotHeld({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-016: restoring an earlier version whose value equals the waiting proposal is an ordinary write that ends it, never an acceptance',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app
      await startServerWithSchema(reviewApp, { freshDatabase: true })
      // WHEN: a member restores the version holding the very text that waits as a proposal again
      // THEN: the value is stored, the proposal ends, and no acceptance is recorded
      await expectRestoreNeverAccepts({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-017: a visitor who is not signed in reads that a proposal waits on a public table, never its text, while a signed-in member reads it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app, its table readable by everyone
      await startServerWithSchema(publicReviewApp, { freshDatabase: true })
      // WHEN: a signed-out visitor reads a record whose summary proposal waits
      // THEN: the status reaches her without the text, and a signed-in member gets the text
      await expectSignedOutReadGetsNoProposalText({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-018: a record her row rule hides, named in a request to ask or dismiss, answers 404 for the whole request before any model call',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the reviewed article app where each person reads only the articles she wrote
      await startServerWithSchema(ownArticlesReviewApp, { freshDatabase: true })
      // WHEN: a member names an article another member wrote, alone and beside his own
      // THEN: 404 on ask and dismiss, no model request, and his own article alone is taken
      await expectRowRuleRefusedRecordAnswers404({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REVIEW-019: a share opens the record to read but never the proposal doors: a recipient the row rule hides it from answers 404 on ask and dismiss, whatever her role may update, and no model is asked',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the same app, where an article may be shared
      await startServerWithSchema(ownArticlesReviewApp, { freshDatabase: true })
      // WHEN: a viewer and a member, each shared the article at edit, ask and dismiss
      // THEN: each reads the article, and each gets 404 on ask and dismiss with no model request
      await expectShareOpensNoProposalDoor({
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
    }
  )

  // ===========================================================================
  // The file's ONE @regression: every criterion as a step. Same-config steps run
  // on one boot; a second boot of the same app keeps one boot's sign-ins under
  // the sign-in limiter; the narrowed list, the operator ceiling, the public
  // table, the own-articles table and the missing provider each reboot. Boots: 7.
  // ===========================================================================

  test(
    'APP-TABLES-FIELD-AI-REVIEW-REGRESSION: a person reviews what the AI proposes, from the first proposal to its export and erasure',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      const fx = {
        page,
        request,
        executeQuery,
        ai,
        signOut,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      }

      // GIVEN: one boot of the reviewed article app serves every same-config step
      await startServerWithSchema(reviewApp, { freshDatabase: true })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-001: a proposal is held, then accepted with the ordinary update', async () => {
        await expectProposalHeldThenAccepted(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-002: a source edit proposes a replacement, a typed value ends it', async () => {
        await expectSourceEditProposesReplacement(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-003: proposals asked for existing rows, one dismissed', async () => {
        await expectProposalsAskedForExistingRows(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-004: proposal text follows the field and source read rules', async () => {
        await expectProposalTextFollowsSourceReads(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-005: refusals answer 401 and 404, and ask no model', async () => {
        await expectRefusalsAskNoModel(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-012: a batch update accepts per record, logged as accepted', async () => {
        await expectBatchAcceptRecordedPerRecord(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-013: an automation sees the status, never the text', async () => {
        // A fresh boot of the same app: one boot's sign-in limiter holds about twenty sign-ins.
        await startServerWithSchema(reviewApp, { freshDatabase: true })
        await expectAutomationSeesNoProposalText(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-014: named ids resolved to their rows first', async () => {
        await expectRecordIdsResolvedToTheirRow(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-015: an over-long answer is not held', async () => {
        await expectOverlongAnswerNotHeld(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-016: a version restore is never an acceptance', async () => {
        await expectRestoreNeverAccepts(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-007: the grid shows the proposal as text, with accept and dismiss where she may', async () => {
        await expectGridShowsProposalAsText(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-009: a proposal older than 30 days is gone', async () => {
        await expectExpiredProposalGone(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-011: export carries the proposal, erasure deletes it', async () => {
        await expectExportAndErasureCoverProposals(fx)
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-006: an accepted value is checked as a typed one', async () => {
        // Reboots on the same database with the shorter topic list: the config change is the subject.
        await expectAcceptCheckedAsTyped(fx, async () => {
          await startServerWithSchema(narrowedApp)
        })
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-008: request size and the per-field ceiling', async () => {
        // The size refusal needs only the digest field, which the narrowed boot still has.
        await expectRequestSizeRefusedBeforeModel(fx)
        await signOut()
        await startServerWithSchema(reviewApp, {
          freshDatabase: true,
          mode: 'spawn',
          env: { AI_PROPOSALS_MAX_PER_FIELD: '1' },
        })
        await expectCeilingSendsNothing(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-018: a record the row rule hides answers 404', async () => {
        await startServerWithSchema(ownArticlesReviewApp, { freshDatabase: true })
        await expectRowRuleRefusedRecordAnswers404(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-019: a share opens no proposal door', async () => {
        await expectShareOpensNoProposalDoor(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-017: a signed-out visitor never gets the text', async () => {
        await startServerWithSchema(publicReviewApp, { freshDatabase: true })
        await expectSignedOutReadGetsNoProposalText(fx)
        await signOut()
      })

      await test.step('APP-TABLES-FIELD-AI-REVIEW-010: no provider, no proposal', async () => {
        // Spawned: an in-process boot after the earlier ones keeps their provider settings.
        await startServerWithSchema(reviewApp, { freshDatabase: true, useAi: false, mode: 'spawn' })
        await expectNoProviderNoProposal(fx)
      })
    }
  )
})
