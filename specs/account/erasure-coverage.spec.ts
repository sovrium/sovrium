/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import {
  test,
  expect,
  eachDialect,
  findAutomationRunsByName,
  freshOnFirstBoot,
} from '@/specs/fixtures'
import { count, lit, purgeTriggerHeaders, sqlFor } from '@/specs/helpers/account-erasure'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Browser, Page } from '@playwright/test'

/**
 * Wait until the `note-intake` runs a note write started have ended: a record
 * write answers before its automations run, and an erasure that overtook a
 * run still going would leave that run to write the content back afterwards.
 */
async function settleNoteIntake(
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  count: number
): Promise<void> {
  await settleRunsOf(executeQuery, dialect, 'note-intake', count)
}

/** Wait until `count` runs of the named automation have started and ended. */
async function settleRunsOf(
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  automation: string,
  count: number
): Promise<void> {
  await expect
    .poll(async () => {
      const runs = await findAutomationRunsByName(executeQuery, automation, dialect)
      return (
        runs.length >= count && runs.every((run) => !['queued', 'running'].includes(run.status))
      )
    })
    .toBe(true)
}

/**
 * E2E Tests for what the GDPR Art. 17 erasure covers.
 *
 * Source: src/infrastructure/database/account-purge.ts
 *         src/infrastructure/database/account-purge-coverage.ts
 *
 * The census names every user-referencing column of BOTH dialect schemas, and
 * erasure answers for each of them, whether it cascades or not:
 *
 *   - `system.activity_logs` (-023): deleted, with the before/after field values
 *     its `changes` JSONB holds.
 *   - `auth.oauth_access_token` (-024): deleted, a token minted WITHOUT a refresh
 *     token included.
 *   - `system.file_storage_metadata` + `system.file_storage_bytea` (-025): the
 *     uploaded filename, path and — for the DB-backed provider — the BYTES go
 *     with the account.
 *   - `system.ai_tool_calls` (-026): found by its bare `caller_id`; `input` and
 *     `output` hold the prompt and the record payloads the tool read.
 *   - `system.links` (-027): SHED, not deleted — a published short URL that third
 *     parties click must keep redirecting; only the author's identifier goes.
 *
 * -028 locks the cascades the census names, so flipping one off fails here. -029
 * is the authorship rule: erasure finds the `created-by` field of a table under
 * whatever name the config gives it.
 *
 * -030 is retention: `system.activity_logs` keeps one year, and the sweep
 * removes the expired rows as the read path hides them. The spec
 * drives the executor through `POST /api/account/retention-due` — the token-gated
 * sibling of `purge-due`; production runs the same sweep on a daily in-process
 * cron.
 *
 * Both dialects: the shipped default is SQLite while the E2E default is
 * Postgres, and erasure is exactly the code where a `system.foo` /
 * `system_foo` divergence hides. Every statement below is dialect-resolved.
 *
 * The grace window is collapsed by writing `scheduledErasureAt` into the past,
 * then invoking the sweep via `POST /api/account/purge-due`.
 *
 * -035 … -040 are the reach: every field naming the erased person in a record somebody else wrote
 * is emptied and the record stands (-036 user fields, -037 last-editor and deleted-by stamps, -038
 * grants), what the config deletes with her own records goes with them (-039), and every automation
 * run that read any of those records — through a record trigger, a record step or an agent (-040) —
 * is scrubbed of its values while keeping its steps, statuses and timings (-035).
 */

/**
 * The stored password-reset rows of `userId`, as a `WHERE` condition. A reset
 * row's identifier is stored hashed, so it cannot be told by its
 * `reset-password:` prefix; it is the row whose value is the person's id. The
 * two kinds kept as written are left out: an invitation (whose value may also
 * be a bare id) and an account-deletion link.
 */
const resetRowOf = (userId: string) =>
  `value = ${lit(userId)} AND identifier NOT LIKE 'invitation:%' AND identifier NOT LIKE 'delete-account-%'`

/**
 * Give a `notes` record of the case desk (app `erasure-search-desk`) what the
 * engine keeps beside a record: an AI field's status holding a proposal drawn
 * from its text, and a translation memory entry. Written as the engine writes
 * them, because producing a real proposal needs an AI provider.
 */
const keepDerivedStateOf = async (
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  recordId: string,
  proposal: string
) => {
  const s = sqlFor(dialect)
  await executeQuery([
    `INSERT INTO ${s.sys('ai_compute_status')}
       (app_id, table_name, record_id, field_name, status, attempt, proposal, updated_at)
     VALUES ('erasure-search-desk', 'notes', ${lit(recordId)}, 'summary', 'proposed', 1,
             ${lit(proposal)}, ${s.now})`,
    `INSERT INTO ${s.sys('record_translations')}
       (table_name, record_id, field_name, language, source_hash, settings_hash, value_hash)
     VALUES ('notes', ${lit(recordId)}, 'body', 'fr', 'source', 'settings', 'value')`,
  ])
}

/** How many AI-field statuses and translation memory entries a `notes` record still has. */
const derivedStateOf = async (
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  recordId: string
) => {
  const s = sqlFor(dialect)
  const found = await executeQuery(
    `SELECT
       (SELECT count(*) FROM ${s.sys('ai_compute_status')} WHERE table_name = 'notes' AND record_id = ${lit(recordId)}) AS statuses,
       (SELECT count(*) FROM ${s.sys('record_translations')} WHERE table_name = 'notes' AND record_id = ${lit(recordId)}) AS translations`
  )
  const row = found.rows[0] ?? {}
  return { statuses: count(row['statuses']), translations: count(row['translations']) }
}

eachDialect('US-ACCOUNT-ACCOUNT-DELETION erasure coverage', (dialect: DatabaseDialect) => {
  test(
    'API-ACCOUNT-DELETE-CENSUS-REGRESSION: erasure removes every surface the census names',
    { tag: ['@regression', '@domain:api'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      startPeerServer,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedUser,
      createApiKey,
      executeQuery,
      signIn,
      ai,
    }) => {
      // Several apps one after another, each on a database of its own.
      test.setTimeout(600_000)

      const s = sqlFor(dialect)

      // GIVEN: an app with an authored-records table, so the erasure subject has
      // app content as well as a system-table footprint — and an automation
      // whose run copies each new note, so a run holds the subject's content
      await startServerWithSchema(
        {
          name: 'erasure-coverage-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [
                { id: 1, name: 'body', type: 'single-line-text', required: true },
                { id: 2, name: 'created_by', type: 'created-by' },
              ],
            },
          ],
          automations: [
            {
              name: 'note-intake',
              trigger: { type: 'record', table: 'notes', events: ['create'] },
              actions: [
                {
                  name: 'echo',
                  type: 'data',
                  operator: 'set',
                  props: { value: '{{trigger.data.record.body}}' },
                },
              ],
            },
          ],
        },
        { databaseEngine: dialect }
      )

      // GIVEN: a bystander operator, created first so the erasure subject is
      // never the bootstrap admin
      const operatorEmail = 'coverage2-operator@example.com'
      const operator = await createAuthenticatedAdmin({
        email: operatorEmail,
        password: 'DeletePassword123!',
        name: 'Coverage Operator',
      })

      // GIVEN: the erasure subject
      const subjectEmail = 'coverage2-subject@example.com'
      const subject = await createAuthenticatedUser({
        email: subjectEmail,
        password: 'DeletePassword123!',
        name: 'Coverage Subject',
      })
      const subjectId = subject.user.id
      const operatorId = operator.user.id

      // GIVEN: the subject authors a record, so `changes` below mirrors content
      // the `created_by` sweep is about to delete
      const createNote = await request.post('/api/tables/notes/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { body: 'Reachable on 07700 900461' },
      })
      expect(createNote.status()).toBe(201)
      await settleNoteIntake(executeQuery, dialect, 1)

      // GIVEN: a pending password reset for the subject and one for the
      // operator, requested through the real endpoint
      for (const email of [subjectEmail, operatorEmail]) {
        const reset = await request.post('/api/auth/request-password-reset', {
          data: { email, redirectTo: '/reset-password' },
        })
        expect(reset.status()).toBe(200)
      }

      // GIVEN: a footprint across the five surfaces, plus a bystander row on each so the assertions
      // below cannot pass by over-deleting
      const secret = 'Reachable on 07700 900461'
      await executeQuery([
        // -023 the per-record change feed, carrying the record snapshot
        `INSERT INTO ${s.sys('activity_logs')}
           (id, created_at, user_id, action, table_name, record_id, changes, ip_address, user_agent)
         VALUES (${lit('act-subject')}, ${s.now}, ${lit(subjectId)}, 'update', 'notes', '1',
                 ${lit(JSON.stringify({ after: { body: secret } }))},
                 '203.0.113.7', 'Mozilla/5.0 (Coverage Subject)')`,
        `INSERT INTO ${s.sys('activity_logs')}
           (id, created_at, user_id, action, table_name, record_id, changes)
         VALUES (${lit('act-operator')}, ${s.now}, ${lit(operatorId)}, 'update', 'notes', '2',
                 ${lit(JSON.stringify({ after: { body: 'operator note' } }))})`,

        // -024 a bearer token minted WITHOUT a refresh token: `refresh_id` is
        // NULL, so the refresh cascade cannot reach it
        `INSERT INTO ${s.auth('oauth_access_token')}
           (id, token, client_id, user_id, scopes, created_at, expires_at)
         VALUES (${lit('tok-subject')}, ${lit('subject-bearer-token')}, 'client-1',
                 ${lit(subjectId)}, ${s.scopes}, ${s.now}, ${s.now})`,
        `INSERT INTO ${s.auth('oauth_access_token')}
           (id, token, client_id, user_id, scopes, created_at, expires_at)
         VALUES (${lit('tok-operator')}, ${lit('operator-bearer-token')}, 'client-1',
                 ${lit(operatorId)}, ${s.scopes}, ${s.now}, ${s.now})`,

        // -025 (the uploaded file) is not seeded here: it is uploaded through the real routes, in
        // the case-desk block below.

        // -026 AI tool invocations. The third row shares the subject's id but
        // has `caller_type = 'token'`, so a sweep that ignored the type would
        // delete a token-caller's row and this step would catch it.
        `INSERT INTO ${s.sys('ai_tool_calls')}
           (id, tool_name, caller_type, caller_id, caller_role, input, latency_ms, transport, created_at)
         VALUES (${lit('tool-subject')}, 'records.update', 'user', ${lit(subjectId)}, 'member',
                 ${lit(JSON.stringify({ body: secret }))}, 12, 'http', ${s.now})`,
        `INSERT INTO ${s.sys('ai_tool_calls')}
           (id, tool_name, caller_type, caller_id, caller_role, latency_ms, transport, created_at)
         VALUES (${lit('tool-operator')}, 'records.list', 'user', ${lit(operatorId)}, 'admin',
                 9, 'http', ${s.now})`,
        `INSERT INTO ${s.sys('ai_tool_calls')}
           (id, tool_name, caller_type, caller_id, caller_role, latency_ms, transport, created_at)
         VALUES (${lit('tool-token')}, 'records.list', 'token', ${lit(subjectId)}, 'member',
                 9, 'http', ${s.now})`,

        // -046 the AI activity feed: an action the quote assistant took for the
        // subject, recorded under the AGENT as actor and naming her only by
        // address in `user_email`; and the same agent's action for the
        // operator, which must survive
        `INSERT INTO ${s.sys('ai_activity_logs')}
           (id, actor_type, actor_name, action, target_table, user_email, surface, created_at)
         VALUES (${lit('agent-act-subject')}, 'agent', 'quote-assistant', 'ai.agent.action',
                 'notes', ${lit(subjectEmail)}, 'chat', ${s.now})`,
        `INSERT INTO ${s.sys('ai_activity_logs')}
           (id, actor_type, actor_name, action, target_table, user_email, surface, created_at)
         VALUES (${lit('agent-act-operator')}, 'agent', 'quote-assistant', 'ai.agent.action',
                 'notes', ${lit(operatorEmail)}, 'chat', ${s.now})`,

        // -049 pending invitations, stored as the invitation flow writes them:
        // one to the subject with no inviter recorded, one to the subject sent
        // by the operator, and one the subject sent to the operator — which is
        // the operator's, so it must survive and stay acceptable
        `INSERT INTO ${s.auth('verification')} (id, identifier, value, expires_at, created_at, updated_at)
         VALUES (${lit('ver-invite-subject')}, 'invitation:subject-token-1', ${lit(subjectId)},
                 ${s.now}, ${s.now}, ${s.now})`,
        `INSERT INTO ${s.auth('verification')} (id, identifier, value, expires_at, created_at, updated_at)
         VALUES (${lit('ver-invite-subject-2')}, 'invitation:subject-token-2',
                 ${lit(JSON.stringify({ userId: subjectId, invitedBy: operatorId }))},
                 ${s.now}, ${s.now}, ${s.now})`,
        `INSERT INTO ${s.auth('verification')} (id, identifier, value, expires_at, created_at, updated_at)
         VALUES (${lit('ver-invite-operator')}, 'invitation:operator-token',
                 ${lit(JSON.stringify({ userId: operatorId, invitedBy: subjectId }))},
                 ${dialect === 'sqlite' ? String(Date.now() + 86_400_000) : `now() + INTERVAL '1 day'`},
                 ${s.now}, ${s.now})`,

        // -027 a published short URL the subject authored
        `INSERT INTO ${s.sys('links')} (id, slug, destination, created_by, created_at, updated_at)
         VALUES (${lit('link-subject')}, ${lit('subject-link')}, ${lit('https://example.com/a')},
                 ${lit(subjectId)}, ${s.now}, ${s.now})`,

        // -028 the cascades the census now names
        `INSERT INTO ${s.sys('ai_conversations')} (id, user_id, created_at, updated_at)
         VALUES (${lit('conv-subject')}, ${lit(subjectId)}, ${s.now}, ${s.now})`,
        `INSERT INTO ${s.sys('ai_facts')} (id, namespace, agent_name, user_id, fact, created_at)
         VALUES (${lit('fact-subject')}, 'default', 'assistant', ${lit(subjectId)},
                 ${lit(secret)}, ${s.now})`,
        `INSERT INTO ${s.sys('user_favorites')} (id, user_id, entity_type, entity_id, created_at)
         VALUES (${lit('fav-subject')}, ${lit(subjectId)}, 'record', '1', ${s.now})`,
      ])

      // GIVEN: every footprint really landed. Without these positive controls
      // each "0 rows" step below would pass against a surface never written to.
      const seeded = await executeQuery(
        `SELECT
           (SELECT count(*) FROM ${s.sys('activity_logs')} WHERE user_id = ${lit(subjectId)}) AS activity,
           (SELECT count(*) FROM ${s.auth('oauth_access_token')} WHERE user_id = ${lit(subjectId)}) AS tokens,
           (SELECT count(*) FROM ${s.sys('ai_tool_calls')} WHERE caller_id = ${lit(subjectId)}) AS tool_calls,
           (SELECT count(*) FROM ${s.sys('links')} WHERE created_by = ${lit(subjectId)}) AS links,
           (SELECT count(*) FROM ${s.sys('ai_conversations')} WHERE user_id = ${lit(subjectId)}) AS conversations,
           (SELECT count(*) FROM ${s.sys('ai_facts')} WHERE user_id = ${lit(subjectId)}) AS facts,
           (SELECT count(*) FROM ${s.sys('user_favorites')} WHERE user_id = ${lit(subjectId)}) AS favorites,
           (SELECT count(*) FROM ${s.sys('ai_activity_logs')} WHERE actor_type = 'agent' AND user_email = ${lit(subjectEmail)}) AS agent_activity,
           (SELECT count(*) FROM ${s.auth('verification')} WHERE ${resetRowOf(subjectId)}) AS resets,
           (SELECT count(*) FROM ${s.auth('verification')} WHERE identifier LIKE 'invitation:subject-token-%') AS invitations,
           (SELECT count(*) FROM notes WHERE created_by = ${lit(subjectId)}) AS notes`
      )
      const before = seeded.rows[0] ?? {}
      expect({
        activity: count(before['activity']),
        tokens: count(before['tokens']),
        toolCalls: count(before['tool_calls']),
        links: count(before['links']),
        conversations: count(before['conversations']),
        facts: count(before['facts']),
        favorites: count(before['favorites']),
        agentActivity: count(before['agent_activity']),
        resets: count(before['resets']),
        invitations: count(before['invitations']),
        notes: count(before['notes']),
      }).toEqual({
        // TWO rows: the one seeded above, plus the one the PRODUCTION writer
        // (`logActivity`) wrote when the record was created through the API.
        // The seeded row exists because `logActivity` sets neither `ip_address`
        // nor `user_agent`, so only a hand-written row can prove those columns
        // are swept rather than orphaned.
        activity: 2,
        tokens: 1,
        toolCalls: 2,
        links: 1,
        conversations: 1,
        facts: 1,
        favorites: 1,
        agentActivity: 1,
        resets: 1,
        invitations: 2,
        notes: 1,
      })

      // WHEN: erasure is scheduled, the grace window collapsed, and the sweep run
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(subjectId)}`
      )
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // The whole sweep runs in ONE transaction, so a failure on any table below
      // aborts all of them. Confirm the user row itself is gone before reading
      // anything else, or every step reports the same single root cause.
      const survivors = await executeQuery(
        `SELECT id FROM ${s.auth('user')} WHERE id = ${lit(subjectId)}`
      )
      expect(survivors.rows).toHaveLength(0)

      await test.step('API-ACCOUNT-DELETE-023: the change feed keeps no orphaned record snapshot', async () => {
        // Matched on the PAYLOAD, not on `user_id`: `ON DELETE SET NULL` already
        // clears the identifier, so counting rows where `user_id = subject`
        // would report zero against a row that still holds the record content.
        const orphans = await executeQuery(
          `SELECT id, user_id, ip_address, user_agent FROM ${s.sys('activity_logs')}
           WHERE id = ${lit('act-subject')}`
        )
        expect(orphans.rows).toHaveLength(0)

        // And nothing the PRODUCTION writer emitted for this user survives
        // either — matched on the record the `created_by` sweep just deleted, so
        // an orphan holding that record's field values would be caught here.
        const feed = await executeQuery(
          `SELECT id FROM ${s.sys('activity_logs')} WHERE table_name = 'notes' AND record_id = '1'`
        )
        expect(feed.rows).toHaveLength(0)

        // Erasure does not over-delete: the operator's own change row stands,
        // still attributed
        const bystander = await executeQuery(
          `SELECT user_id FROM ${s.sys('activity_logs')} WHERE id = ${lit('act-operator')}`
        )
        expect(bystander.rows).toHaveLength(1)
        expect(bystander.rows[0]?.['user_id']).toBe(operatorId)
      })

      await test.step('API-ACCOUNT-DELETE-024: no ownerless bearer token survives', async () => {
        const token = await executeQuery(
          `SELECT id, user_id FROM ${s.auth('oauth_access_token')} WHERE id = ${lit('tok-subject')}`
        )
        expect(token.rows).toHaveLength(0)

        const bystander = await executeQuery(
          `SELECT user_id FROM ${s.auth('oauth_access_token')} WHERE id = ${lit('tok-operator')}`
        )
        expect(bystander.rows).toHaveLength(1)
        expect(bystander.rows[0]?.['user_id']).toBe(operatorId)
      })

      await test.step('API-ACCOUNT-DELETE-026: the AI tool-call transcript is gone', async () => {
        const calls = await executeQuery(
          `SELECT id FROM ${s.sys('ai_tool_calls')} WHERE id = ${lit('tool-subject')}`
        )
        expect(calls.rows).toHaveLength(0)

        // Scoped to `caller_type = 'user'`: the token-caller row shares the
        // subject's id verbatim and must survive
        const tokenCaller = await executeQuery(
          `SELECT caller_type FROM ${s.sys('ai_tool_calls')} WHERE id = ${lit('tool-token')}`
        )
        expect(tokenCaller.rows).toHaveLength(1)
        expect(tokenCaller.rows[0]?.['caller_type']).toBe('token')

        const bystander = await executeQuery(
          `SELECT caller_id FROM ${s.sys('ai_tool_calls')} WHERE id = ${lit('tool-operator')}`
        )
        expect(bystander.rows).toHaveLength(1)
        expect(bystander.rows[0]?.['caller_id']).toBe(operatorId)
      })

      await test.step('API-ACCOUNT-DELETE-027: the published link keeps redirecting, without its author', async () => {
        // SHED, not delete. The link is a live URL third parties click; removing
        // it because its author closed their account is over-deletion.
        const link = await executeQuery(
          `SELECT created_by, destination FROM ${s.sys('links')} WHERE id = ${lit('link-subject')}`
        )
        expect(link.rows).toHaveLength(1)
        expect(link.rows[0]?.['created_by']).toBeNull()
        expect(link.rows[0]?.['destination']).toBe('https://example.com/a')
      })

      await test.step('API-ACCOUNT-DELETE-028: the named cascades really removed their rows', async () => {
        const remaining = await executeQuery(
          `SELECT
             (SELECT count(*) FROM ${s.sys('ai_conversations')} WHERE id = ${lit('conv-subject')}) AS conversations,
             (SELECT count(*) FROM ${s.sys('ai_facts')} WHERE id = ${lit('fact-subject')}) AS facts,
             (SELECT count(*) FROM ${s.sys('user_favorites')} WHERE id = ${lit('fav-subject')}) AS favorites,
             (SELECT count(*) FROM notes WHERE created_by = ${lit(subjectId)}) AS notes`
        )
        const after = remaining.rows[0] ?? {}
        expect({
          conversations: count(after['conversations']),
          facts: count(after['facts']),
          favorites: count(after['favorites']),
          notes: count(after['notes']),
        }).toEqual({ conversations: 0, facts: 0, favorites: 0, notes: 0 })
      })

      await test.step('API-ACCOUNT-DELETE-046: the agent action done for her is gone, the one done for a colleague stays', async () => {
        // The row's actor is the agent, not her: only the `user_email` match
        // reaches it. A sweep scoped to `actor_type = 'user'` would leave her
        // address in the feed after her account is gone.
        const hers = await executeQuery(
          `SELECT id FROM ${s.sys('ai_activity_logs')} WHERE id = ${lit('agent-act-subject')}`
        )
        expect(hers.rows).toHaveLength(0)

        // Erasure does not over-delete: the same agent's action for the
        // operator stands, still naming him
        const colleague = await executeQuery(
          `SELECT actor_name, user_email FROM ${s.sys('ai_activity_logs')}
           WHERE id = ${lit('agent-act-operator')}`
        )
        expect(colleague.rows).toEqual([
          { actor_name: 'quote-assistant', user_email: operatorEmail },
        ])
      })

      await test.step("API-ACCOUNT-DELETE-049: her pending password reset and invitations are gone, the operator's stay", async () => {
        // Matched on her id anywhere in a row's value, and on her address
        // anywhere in an identifier, rather than on the identifiers the test
        // chose: the reset row's token is random
        const naming = await executeQuery(
          `SELECT id FROM ${s.auth('verification')}
           WHERE value LIKE ${lit(`%${subjectId}%`)} OR identifier LIKE ${lit(`%${subjectEmail}%`)}`
        )
        expect(naming.rows).toEqual([])

        // The invitation she sent the operator is his: it stays, names him
        // alone, and its link still opens the form to accept it
        const sent = await executeQuery(
          `SELECT value FROM ${s.auth('verification')} WHERE id = ${lit('ver-invite-operator')}`
        )
        expect(sent.rows).toEqual([{ value: operatorId }])
        const acceptPage = await request.get('/accept-invitation?token=operator-token')
        expect(acceptPage.status()).toBe(200)
        const acceptHtml = await acceptPage.text()
        expect(acceptHtml).toContain('Confirm password')
        expect(acceptHtml).not.toContain('This invitation is no longer available')

        // Erasure does not over-delete: the operator's own reset link stands
        const operatorResets = await executeQuery(
          `SELECT count(*) AS total FROM ${s.auth('verification')} WHERE ${resetRowOf(operatorId)}`
        )
        expect(count(operatorResets.rows[0]?.['total'])).toBe(1)
      })

      await test.step('API-ACCOUNT-DELETE-035: the run that captured her note keeps its step, without her content', async () => {
        await signIn({ email: operatorEmail, password: 'DeletePassword123!' })
        const listed = (await (
          await request.get('/api/automations/runs?automationName=note-intake')
        ).json()) as { runs: ReadonlyArray<{ id: string }> }
        expect(listed.runs).toHaveLength(1)
        const run = (await (
          await request.get(`/api/automations/runs/${listed.runs[0]!.id}`)
        ).json()) as DeskRun
        expect(run.valuesErasedAt).toEqual(expect.any(String))
        expect(run.triggerData ?? null).toBeNull()
        expect(run.steps.map((step) => [step.name, step.status])).toEqual([['echo', 'completed']])
        expect(run.steps[0]?.output ?? null).toBeNull()
        expect(JSON.stringify(run)).not.toContain(secret)
      })

      // ── Story: API-ACCOUNT-DELETE-029 ──
      {
        await test.step('API-ACCOUNT-DELETE-029: a custom-named `created-by` field is both exported and erased', async () => {
          const s = sqlFor(dialect)

          // GIVEN: an app whose table declares NO `created-by` field. Nothing auto-creates the
          // column: export and erasure match authorship by the `created-by` field.
          await startServerWithSchema(
            {
              name: 'erasure-no-created-by-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'entries',
                  fields: [
                    { id: 1, name: 'body', type: 'single-line-text', required: true },
                    { id: 2, name: 'author', type: 'created-by' },
                  ],
                },
              ],
            },
            { freshDatabase: true, databaseEngine: dialect }
          )

          const subject = await createAuthenticatedUser({
            email: 'no-created-by@example.com',
            password: 'DeletePassword123!',
            name: 'Authorship Subject',
          })

          // GIVEN: the subject authors a row carrying personal data
          const created = await request.post('/api/tables/entries/records', {
            headers: { 'Content-Type': 'application/json' },
            data: { body: 'Home address: 12 Rue de la Pantoufle Rêveuse' },
          })
          expect(created.status()).toBe(201)

          // GIVEN: the authorship stamp really landed under its CONFIGURED name.
          // Without this control the erasure assertion below would pass against a
          // table the record never reached.
          const seeded = await executeQuery(
            `SELECT count(*) AS authored FROM entries WHERE author = ${lit(subject.user.id)}`
          )
          expect(count(seeded.rows[0]?.['authored'])).toBe(1)

          // THEN (Art. 15, before erasure): the export OFFERS the authored row.
          // Authorship is matched by the `created-by` field here too, under whatever name the
          // config gives it.
          const exportResponse = await request.get('/api/account/export')
          expect(exportResponse.status()).toBe(200)
          const exported = await exportResponse.json()
          expect(exported.authoredRecords).toHaveLength(1)
          expect(exported.authoredRecords[0].tableSlug).toBe('entries')
          // The FIELD VALUES, not just the row count — an export that returned the
          // row with its contents stripped would satisfy a bare length check.
          expect(exported.authoredRecords[0].fields.body).toBe(
            'Home address: 12 Rue de la Pantoufle Rêveuse'
          )
          expect(exported.authoredRecords[0].fields.author).toBe(subject.user.id)

          // WHEN: the account is erased
          const scheduleResponse = await request.post('/api/account/delete', {
            headers: { 'Content-Type': 'application/json' },
            data: { confirm: true },
          })
          expect(scheduleResponse.status()).toBe(202)
          await executeQuery(
            `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(subject.user.id)}`
          )
          const purgeResponse = await request.post('/api/account/purge-due', {
            headers: purgeTriggerHeaders,
          })
          expect(purgeResponse.status()).toBe(200)

          // THEN: the authored row is gone. The purge reports success either way —
          // `purgedCount: 1`, HTTP 200 — so the response body proves nothing here;
          // only the row count does.
          const remaining = await executeQuery(
            `SELECT body FROM entries WHERE author = ${lit(subject.user.id)}`
          )
          expect(remaining.rows).toHaveLength(0)

          const anyRows = await executeQuery(`SELECT count(*) AS total FROM entries`)
          expect(count(anyRows.rows[0]?.['total'])).toBe(0)
        })
      }

      // ── Story: API-ACCOUNT-DELETE-058 ──
      {
        await test.step('API-ACCOUNT-DELETE-058: erasing a person whose records link to each other in a cycle with a required link removes every record of hers and leaves a colleague’s linked records', async () => {
          const s = sqlFor(dialect)

          // GIVEN: an invoicing app where a credit note must name its invoice (required),
          // and an invoice may name the credit note that cancels it. The table holding the
          // required link is declared first, so the erasure meets the cycle at that link.
          await startServerWithSchema(
            {
              name: 'erasure-required-cycle-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'credit_notes',
                  fields: [
                    { id: 1, name: 'reason', type: 'single-line-text', required: true },
                    {
                      id: 2,
                      name: 'invoice',
                      type: 'relationship',
                      relatedTable: 'invoices',
                      relationType: 'many-to-one',
                      required: true,
                    },
                    { id: 3, name: 'author', type: 'created-by' },
                  ],
                },
                {
                  id: 2,
                  name: 'invoices',
                  fields: [
                    { id: 1, name: 'number', type: 'single-line-text', required: true },
                    {
                      id: 2,
                      name: 'credit_note',
                      type: 'relationship',
                      relatedTable: 'credit_notes',
                      relationType: 'many-to-one',
                    },
                    { id: 3, name: 'author', type: 'created-by' },
                  ],
                },
                // The tables of API-ACCOUNT-DELETE-115, the next step on this boot.
                ...linkedWorkshopApp.tables.map((table) => ({ ...table, id: table.id + 2 })),
              ],
            },
            { freshDatabase: true, databaseEngine: dialect }
          )

          // GIVEN: each of two people bills an invoice, cancels it with a credit note
          // and links the invoice back to it; the colleague first, the subject last
          const billAndCancel = async (number: string, reason: string) => {
            const invoice = await request.post('/api/tables/invoices/records', {
              data: { number },
            })
            expect(invoice.status()).toBe(201)
            const invoiceId = ((await invoice.json()) as { id: string | number }).id
            const note = await request.post('/api/tables/credit_notes/records', {
              data: { reason, invoice: invoiceId },
            })
            expect(note.status()).toBe(201)
            const noteId = ((await note.json()) as { id: string | number }).id
            const linked = await request.patch(
              `/api/tables/invoices/records/${String(invoiceId)}`,
              {
                data: { fields: { credit_note: noteId } },
              }
            )
            expect(linked.status()).toBe(200)
          }
          await createAuthenticatedUser({
            email: 'ines.barre@example.com',
            password: 'KeepPassword123!',
            name: 'Ines Barre',
          })
          await billAndCancel('INV-2026-0041', 'Duplicate order')
          const subject = await createAuthenticatedUser({
            email: 'mia.laurent@example.com',
            password: 'DeletePassword123!',
            name: 'Mia Laurent',
          })
          await billAndCancel('INV-2026-0042', 'Returned glazing kiln')

          // GIVEN: her linked pair really landed (else the erasure check below proves nothing)
          const before = await executeQuery(
            `SELECT count(*) AS linked FROM invoices i JOIN credit_notes c ON i.credit_note = c.id AND c.invoice = i.id WHERE i.author = ${lit(subject.user.id)}`
          )
          expect(count(before.rows[0]?.['linked'])).toBe(1)

          // WHEN: her account is erased
          const scheduled = await request.post('/api/account/delete', {
            headers: { 'Content-Type': 'application/json' },
            data: { confirm: true },
          })
          expect(scheduled.status()).toBe(202)
          await executeQuery(
            `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(subject.user.id)}`
          )
          const purged = await request.post('/api/account/purge-due', {
            headers: purgeTriggerHeaders,
          })
          expect(purged.status()).toBe(200)

          // THEN: no record of hers is left in either table, and her account is gone
          const hers = await executeQuery(
            `SELECT (SELECT count(*) FROM invoices WHERE author = ${lit(subject.user.id)}) AS invoices, (SELECT count(*) FROM credit_notes WHERE author = ${lit(subject.user.id)}) AS notes`
          )
          expect(count(hers.rows[0]?.['invoices'])).toBe(0)
          expect(count(hers.rows[0]?.['notes'])).toBe(0)
          const account = await executeQuery(
            `SELECT count(*) AS left_over FROM ${s.auth('user')} WHERE id = ${lit(subject.user.id)}`
          )
          expect(count(account.rows[0]?.['left_over'])).toBe(0)

          // AND: the colleague's invoice still names its credit note, and the note its invoice
          const theirs = await executeQuery(
            `SELECT i.number, c.reason FROM invoices i JOIN credit_notes c ON i.credit_note = c.id AND c.invoice = i.id`
          )
          expect(theirs.rows).toEqual([{ number: 'INV-2026-0041', reason: 'Duplicate order' }])
        })

        await test.step('API-ACCOUNT-DELETE-115: erasing a person whose records link to one another in tables with a computed field removes every record of hers and leaves a colleague’s as they were', async () => {
          const s = sqlFor(dialect)

          // GIVEN: a colleague and the subject each file a task with a smaller one
          // under it, and a quote with the order it became
          await createAuthenticatedUser({
            email: 'noor.haddad@example.com',
            password: 'KeepPassword123!',
            name: 'Noor Haddad',
          })
          await fileLinkedWork(request, 'Noor')
          const subject = await createAuthenticatedUser({
            email: 'lena.voss@example.com',
            password: 'DeletePassword123!',
            name: 'Lena Voss',
          })
          await fileLinkedWork(request, 'Lena')
          const filedBy = async (person: string) => {
            const { rows } = await executeQuery(
              `SELECT (SELECT count(*) FROM tasks WHERE title LIKE ${lit(`${person}%`)}) AS tasks,
                      (SELECT count(*) FROM tasks t JOIN tasks w ON t.wider_task = w.id WHERE t.title LIKE ${lit(`${person}%`)}) AS under,
                      (SELECT count(*) FROM quotes q JOIN orders o ON q.became = o.id AND o.quote = q.id WHERE q.number LIKE ${lit(`${person}%`)}) AS pairs`
            )
            return [rows[0]?.['tasks'], rows[0]?.['under'], rows[0]?.['pairs']].map(count)
          }
          expect(await filedBy('Lena')).toEqual([2, 1, 1])

          // WHEN: her account is erased
          expect(
            (await request.post('/api/account/delete', { data: { confirm: true } })).status()
          ).toBe(202)
          await executeQuery(
            `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(subject.user.id)}`
          )
          const purged = await request.post('/api/account/purge-due', {
            headers: purgeTriggerHeaders,
          })
          expect(purged.status(), await purged.text()).toBe(200)

          // THEN: nothing of hers is left, and the colleague's records are still linked
          const left = await executeQuery(
            `SELECT (SELECT count(*) FROM tasks WHERE title LIKE 'Lena%')
                  + (SELECT count(*) FROM quotes WHERE number LIKE 'Lena%')
                  + (SELECT count(*) FROM orders WHERE reference LIKE 'Lena%') AS records,
                    (SELECT count(*) FROM ${s.auth('user')} WHERE id = ${lit(subject.user.id)}) AS accounts`
          )
          expect(count(left.rows[0]?.['records'])).toBe(0)
          expect(count(left.rows[0]?.['accounts'])).toBe(0)
          expect(await filedBy('Noor')).toEqual([2, 1, 1])
        })
      }

      // ── Story: API-ACCOUNT-DELETE-030 ──
      {
        await test.step('API-ACCOUNT-DELETE-030: the one-year activity-log retention actually deletes', async () => {
          const s = sqlFor(dialect)

          // GIVEN: an app with an activity feed
          await startServerWithSchema(
            {
              name: 'activity-retention-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'notes',
                  fields: [{ id: 1, name: 'body', type: 'single-line-text', required: true }],
                },
              ],
            },
            { freshDatabase: true, databaseEngine: dialect }
          )
          const user = await createAuthenticatedUser({
            email: 'retention@example.com',
            password: 'DeletePassword123!',
            name: 'Retention Subject',
          })

          // GIVEN: one row past the documented one-year window and one inside it.
          // The expired row carries the shape the promise is about — a record
          // snapshot, an IP and a user agent.
          await executeQuery([
            `INSERT INTO ${s.sys('activity_logs')}
           (id, created_at, user_id, action, table_name, record_id, changes, ip_address, user_agent)
         VALUES (${lit('act-expired')}, ${s.twoYearsAgo}, ${lit(user.user.id)}, 'update', 'notes', '1',
                 ${lit(JSON.stringify({ after: { body: 'Reachable on 07700 900461' } }))},
                 '203.0.113.9', 'Mozilla/5.0 (Expired)')`,
            `INSERT INTO ${s.sys('activity_logs')}
           (id, created_at, user_id, action, table_name, record_id)
         VALUES (${lit('act-fresh')}, ${s.now}, ${lit(user.user.id)}, 'update', 'notes', '2')`,
          ])

          // GIVEN: both really landed — without this control the retention
          // assertion would pass against a table that was never written to
          const seeded = await executeQuery(
            `SELECT count(*) AS total FROM ${s.sys('activity_logs')}
         WHERE id IN (${lit('act-expired')}, ${lit('act-fresh')})`
          )
          expect(count(seeded.rows[0]?.['total'])).toBe(2)

          // WHEN: the retention sweep runs
          const sweep = await request.post('/api/account/retention-due', {
            headers: purgeTriggerHeaders,
          })
          expect(sweep.status()).toBe(200)
          expect((await sweep.json())['deletedCount']).toBeGreaterThan(0)

          // THEN: the expired row is PHYSICALLY gone (standing rule S5 — a
          // `deleted_at` tombstone would retain exactly the data the published
          // privacy policy says is deleted). Selecting the payload columns, not a
          // bare count, so a tombstoned row would surface here.
          const expired = await executeQuery(
            `SELECT ip_address, user_agent FROM ${s.sys('activity_logs')} WHERE id = ${lit('act-expired')}`
          )
          expect(expired.rows).toHaveLength(0)

          // THEN: retention does not over-delete — the in-window row survives
          const fresh = await executeQuery(
            `SELECT record_id FROM ${s.sys('activity_logs')} WHERE id = ${lit('act-fresh')}`
          )
          expect(fresh.rows).toHaveLength(1)
          expect(fresh.rows[0]?.['record_id']).toBe('2')
        })
      }

      // ── Story: API-ACCOUNT-DELETE-REFERENCES-REGRESSION ──
      {
        const { s, omarId, roofRun, boilerRun, floodRun, agentRun, quotes, before } =
          await test.step('API-ACCOUNT-DELETE-REFERENCES-REGRESSION: erasure empties every field naming the erased person in records of other people, removes what the config deletes with her records, and scrubs every run that read any of them', async () => {
            const s = sqlFor(dialect)
            await ai.seedToolCallResponse('Summarise note 1', [
              { name: 'record.read', arguments: { table: 'notes', id: '1' } },
            ])
            // The relay desk is the front desk plus the note lookups -063 calls.
            await startServerWithSchema(relayDeskApp as never, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            const { inesId, omarId, miaId } = await deskPeople({
              createAuthenticatedAdmin,
              createAuthenticatedUser,
            })
            expect(
              (
                await request.post('/api/tables/notes/records', {
                  data: { fields: { body: 'Reachable on 07700 900461' } },
                })
              ).status()
            ).toBe(201)
            await settleNoteIntake(executeQuery, dialect, 1)
            const miasBrief = await request.post('/api/tables/briefs/records', {
              data: { fields: { summary: 'Move the archive to the basement' } },
            })
            expect(miasBrief.status()).toBe(201)
            await executeQuery([
              fileCase({ id: 1, title: 'Leaking roof', inesId, assignee: miaId, watcher: miaId }),
              fileCase({ id: 3, title: 'Noisy boiler', inesId, lastEditor: miaId }),
              fileCase({ id: 4, title: 'Old printer', inesId, removedBy: miaId }),
              "INSERT INTO follow_ups (id, note, filed_case) VALUES (1, 'Call the roofer', 1), (3, 'Bleed the radiators', 3)",
              `INSERT INTO brief_replies (id, reply, brief, created_by) VALUES (1, 'The basement floods in March', ${(await miasBrief.json()).id}, ${lit(inesId)})`,
              dialect === 'sqlite'
                ? `INSERT INTO ${s.sys('user_access')} (id, user_id, table_slug, record_ids, role, created_at, created_by) VALUES ('grant-omar', ${lit(omarId)}, 'cases', '["1"]', 'collaborator', ${s.now}, ${lit(miaId)})`
                : `INSERT INTO ${s.sys('user_access')} (user_id, table_slug, record_ids, role, created_by) VALUES (${lit(omarId)}, 'cases', '{1}', 'collaborator', ${lit(miaId)})`,
            ])
            await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
            const roofRun = await runWebhook(request, 'read-case', 1)
            const boilerRun = await runWebhook(request, 'read-case', 3)
            const floodRun = await runWebhook(request, 'read-reply', 1)
            const agentRun = await runWebhook(request, 'summarise-note', 1)
            const quotes = {
              viaMinimal: await runWebhook(request, 'quote-note-minimal', 1),
              viaNone: await runWebhook(request, 'quote-note-none', 1),
            }
            const before = {
              roof: await deskRun(request, roofRun),
              boiler: await deskRun(request, boilerRun),
              flood: await deskRun(request, floodRun),
              agent: await deskRun(request, agentRun),
              viaMinimal: await deskRun(request, quotes.viaMinimal),
              viaNone: await deskRun(request, quotes.viaNone),
            }
            await eraseMia({ request, executeQuery, signIn, dialect, miaId })
            return { s, omarId, roofRun, boilerRun, floodRun, agentRun, quotes, before }
          })

        await test.step('API-ACCOUNT-DELETE-036: the user fields naming her are empty, the roof stands, and its run is scrubbed', async () => {
          const roof = (await (await request.get('/api/tables/cases/records/1')).json()).fields
          expect(roof.title).toBe('Leaking roof')
          expect(roof.assignee ?? null).toBeNull()
          expect(roof.watcher ?? null).toBeNull()
          expect(roof.assignee_code ?? null).toBeNull()
          const followUp = await (await request.get('/api/tables/follow_ups/records/1')).json()
          expect(followUp.fields.case_assignee ?? null).toBeNull()
          expectScrubbed(await deskRun(request, roofRun), before.roof)
        })

        await test.step('API-ACCOUNT-DELETE-037: the stamps naming her are empty, live or trashed, and the run is scrubbed', async () => {
          const stamps = await executeQuery(
            "SELECT last_editor, removed_by FROM cases WHERE id IN ('3', '4') ORDER BY id"
          )
          expect(stamps.rows.map((row) => [row['last_editor'], row['removed_by']])).toEqual([
            [null, null],
            [null, null],
          ])
          expectScrubbed(await deskRun(request, boilerRun), before.boiler)
        })

        await test.step('API-ACCOUNT-DELETE-038: the grant she issued keeps granting, naming no issuer', async () => {
          const issued = await executeQuery(
            `SELECT created_by FROM ${s.sys('user_access')} WHERE user_id = ${lit(omarId)}`
          )
          expect(issued.rows).toHaveLength(1)
          expect(issued.rows[0]?.['created_by'] ?? null).toBeNull()
        })

        await test.step('API-ACCOUNT-DELETE-039: the reply deleted with her brief is gone, and its run scrubbed', async () => {
          const reply = await executeQuery('SELECT id FROM brief_replies')
          expect(reply.rows).toHaveLength(0)
          expectScrubbed(await deskRun(request, floodRun), before.flood)
        })

        await test.step('API-ACCOUNT-DELETE-040: the run whose agent read her note is scrubbed', async () => {
          expectScrubbed(await deskRun(request, agentRun), before.agent)
        })

        await test.step('API-ACCOUNT-DELETE-063: the runs that called a minimal or none lookup of her note are scrubbed, and the minimal lookup keeps no reference and nothing of hers', async () => {
          expectScrubbed(await deskRun(request, quotes.viaMinimal), before.viaMinimal)
          expectScrubbed(await deskRun(request, quotes.viaNone), before.viaNone)
          const lookups = (
            (await (
              await request.get('/api/automations/runs?automationName=lookup-note-minimal')
            ).json()) as { runs: ReadonlyArray<{ id: string }> }
          ).runs
          expect(lookups).toHaveLength(1)
          const refs = await executeQuery(
            `SELECT count(*) AS n FROM ${s.sys('automation_run_refs')} WHERE run_id = ${lit(lookups[0]!.id)}`
          )
          expect(Number((refs.rows[0] as { n: number | string }).n)).toBe(0)
          expect(JSON.stringify(await deskRun(request, lookups[0]!.id))).not.toContain('07700')
        })
      }

      await test.step('API-ACCOUNT-DELETE-062: on a fresh desk, erasure scrubs a run that captured her note before its table was renamed under its id', async () => {
        await startServerWithSchema(frontDeskApp as never, {
          freshDatabase: true,
          databaseEngine: dialect,
        })
        const { miaId } = await deskPeople({ createAuthenticatedAdmin, createAuthenticatedUser })
        const miasNote = await request.post('/api/tables/notes/records', {
          data: { fields: { body: 'Reachable on 07700 900461' } },
        })
        expect(miasNote.status()).toBe(201)
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const inesNote = await request.post('/api/tables/notes/records', {
          data: { fields: { body: 'Front door code changed' } },
        })
        expect(inesNote.status()).toBe(201)
        await settleNoteIntake(executeQuery, dialect, 2)
        const runsOfIntake = async () =>
          (
            (await (
              await request.get('/api/automations/runs?automationName=note-intake')
            ).json()) as { runs: ReadonlyArray<{ id: string }> }
          ).runs
        await expect.poll(async () => (await runsOfIntake()).length).toBe(2)
        const runs = await runsOfIntake()
        const miasRunId = runs.find((run) => JSON.stringify(run).includes('07700'))!.id
        const inesRunId = runs.find((run) => JSON.stringify(run).includes('Front door'))!.id
        const miasBefore = await deskRun(request, miasRunId)
        const inesBefore = await deskRun(request, inesRunId)
        await startServerWithSchema(
          {
            ...frontDeskApp,
            agents: frontDeskApp.agents.map((agent) => ({
              ...agent,
              tools: { ...agent.tools, tables: ['messages'] },
            })),
            tables: frontDeskApp.tables.map((table) =>
              table.id === 1 ? { ...table, name: 'messages' } : table
            ),
            automations: frontDeskApp.automations.map((automation) =>
              automation.name === 'note-intake'
                ? { ...automation, trigger: { ...automation.trigger, table: 'messages' } }
                : automation
            ),
          } as never,
          { databaseEngine: dialect }
        )
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        expect(JSON.stringify(await deskRun(request, miasRunId))).toContain('07700 900461')
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })
        const miasAfter = await deskRun(request, miasRunId)
        expectScrubbed(miasAfter, miasBefore)
        expect(JSON.stringify(miasAfter)).not.toContain('07700')
        expectUntouched(await deskRun(request, inesRunId), inesBefore)
      })

      await test.step('API-ACCOUNT-DELETE-064: on a desk whose notes table is named `Desk Notes`, erasure scrubs the run that captured her note and leaves a colleague’s run untouched', async () => {
        await startServerWithSchema(
          {
            ...frontDeskApp,
            agents: frontDeskApp.agents.map((agent) => ({
              ...agent,
              tools: { ...agent.tools, tables: ['Desk Notes'] },
            })),
            tables: frontDeskApp.tables.map((table) =>
              table.id === 1 ? { ...table, name: 'Desk Notes' } : table
            ),
            automations: frontDeskApp.automations.map((automation) =>
              automation.name === 'note-intake'
                ? { ...automation, trigger: { ...automation.trigger, table: 'Desk Notes' } }
                : automation
            ),
          } as never,
          { freshDatabase: true, databaseEngine: dialect }
        )
        const { miaId } = await deskPeople({ createAuthenticatedAdmin, createAuthenticatedUser })
        const miasNote = await request.post('/api/tables/1/records', {
          data: { fields: { body: 'Reachable on 07700 900461' } },
        })
        expect(miasNote.status()).toBe(201)
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const inesNote = await request.post('/api/tables/1/records', {
          data: { fields: { body: 'Front door code changed' } },
        })
        expect(inesNote.status()).toBe(201)
        await settleNoteIntake(executeQuery, dialect, 2)
        const runsOfIntake = async () =>
          (
            (await (
              await request.get('/api/automations/runs?automationName=note-intake')
            ).json()) as { runs: ReadonlyArray<{ id: string }> }
          ).runs
        await expect.poll(async () => (await runsOfIntake()).length).toBe(2)
        const runs = await runsOfIntake()
        const miasRunId = runs.find((run) => JSON.stringify(run).includes('07700'))!.id
        const inesRunId = runs.find((run) => JSON.stringify(run).includes('Front door'))!.id
        const miasBefore = await deskRun(request, miasRunId)
        const inesBefore = await deskRun(request, inesRunId)
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })
        const miasAfter = await deskRun(request, miasRunId)
        expectScrubbed(miasAfter, miasBefore)
        expect(JSON.stringify(miasAfter)).not.toContain('07700')
        expectUntouched(await deskRun(request, inesRunId), inesBefore)
      })

      // ── Runs fed by another run (-065 … -073), on one fresh chain desk and one erasure
      {
        const { handlers, askers, amended } =
          await test.step('API-ACCOUNT-DELETE-065: on a fresh chain desk, erasure scrubs every run handed her note by a call or a request to the app’s own webhook, whatever history its caller keeps, and leaves a colleague’s chain untouched', async () => {
            const { miaId } = await bootChainDesk({
              request,
              startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
              createAuthenticatedAdmin,
              createAuthenticatedUser,
              executeQuery,
              signIn,
              dialect,
            })
            await runWebhook(request, 'forward-note', 1)
            await runWebhook(request, 'forward-note', 2)
            await runWebhook(request, 'forward-note-quietly', 1)
            await runWebhook(request, 'post-note', 1)
            await runWebhook(request, 'post-note', 2)
            await runWebhook(request, 'ask-note', 1)
            await runWebhook(request, 'ask-note', 2)
            await runWebhook(request, 'ask-note-quietly', 1)
            const fed = await runsHoldingNotes(request, ['file-note', 'note-inbox'], 7)
            expect(fed.mias).toHaveLength(4)
            expect(fed.ines).toHaveLength(3)
            const handlers = await runsHoldingNotes(request, ['intake-failure-log'], 2)
            expect(handlers.mias).toHaveLength(1)
            expect(handlers.ines).toHaveLength(1)
            const askers = await runsHoldingNotes(request, ['ask-note', 'ask-note-quietly'], 3)
            expect(askers.mias).toHaveLength(2)
            expect(askers.ines).toHaveLength(1)
            // The roads of -068 … -072, started once -065's runs are counted, before the one erasure
            const { key } = await createApiKey({ name: 'desk-relay' })
            for (const id of [1, 2]) {
              await runWebhook(request, 'hold-note', id)
              await runWebhook(request, 'relay-note', id)
              await runWebhook(request, 'wait-then-file', id)
              await postWebhook(request, 'loop-wait-then-file', { notes: [{ id: String(id) }] })
              await postWebhook(request, 'ask-note-by-hand', { id, key })
              await postWebhook(request, 'post-note-by-hand', { id, key })
              await postWebhook(request, 'ask-note-by-press', { id, key })
              await postWebhook(request, 'post-note-by-press', { id, key })
              await runWebhook(request, 'check-note-quietly', id)
            }
            await resumeParkedRuns({ request, executeQuery, dialect })
            const fedIds = new Set([...fed.mias, ...fed.ines].map((run) => run.id))
            const filedLater = await runsHoldingNotes(request, ['file-note', 'note-inbox'], 13)
            const calledBy = (callers: readonly string[]) => {
              const by = (run: DeskRun) =>
                !fedIds.has(run.id) &&
                callers.includes(String((run.triggerData as { caller?: unknown }).caller))
              return { mias: filedLater.mias.filter(by), ines: filedLater.ines.filter(by) }
            }
            const amended = {
              held: await runsHoldingNotes(request, ['hold-note'], 2),
              holdHandlers: await runsHoldingNotes(request, ['hold-failure-log'], 2),
              relayed: calledBy(['relay-note']),
              afterWait: calledBy(['wait-then-file', 'loop-wait-then-file']),
              byHandAskers: await runsHoldingNotes(request, ['ask-note-by-hand'], 2),
              byHandInboxes: await runsHoldingNotes(request, ['note-inbox-by-hand'], 2),
              byPressAskers: await runsHoldingNotes(request, ['ask-note-by-press'], 2),
              byPressInboxes: await runsHoldingNotes(request, ['note-inbox-by-press'], 2),
              checks: await runsHoldingNotes(request, ['check-note-quietly'], 2),
            }
            for (const runs of [amended.held, amended.holdHandlers, amended.relayed]) {
              expect(runs.mias).toHaveLength(1)
              expect(runs.ines).toHaveLength(1)
            }
            expect(amended.afterWait.mias).toHaveLength(2)
            expect(amended.afterWait.ines).toHaveLength(2)
            for (const runs of [
              amended.byHandAskers,
              amended.byHandInboxes,
              amended.byPressAskers,
              amended.byPressInboxes,
              amended.checks,
            ]) {
              expect(runs.mias).toHaveLength(1)
              expect(runs.ines).toHaveLength(1)
            }
            expect(amended.checks.mias[0]!.error).toContain('refused Reachable on 07700 900461')
            await eraseMia({ request, executeQuery, signIn, dialect, miaId })
            for (const before of fed.mias) {
              const after = await deskRun(request, before.id)
              expectScrubbed(after, before)
              expect(JSON.stringify(after)).not.toContain('07700')
            }
            for (const before of fed.ines) {
              expectUntouched(await deskRun(request, before.id), before)
            }
            return { handlers, askers, amended }
          })

        await test.step('API-ACCOUNT-DELETE-066: the failure handler of her note’s failed intake is scrubbed, a colleague’s is untouched', async () => {
          const after = await deskRun(request, handlers.mias[0]!.id)
          expectScrubbed(after, handlers.mias[0]!)
          expect(JSON.stringify(after)).not.toContain('07700')
          expectUntouched(await deskRun(request, handlers.ines[0]!.id), handlers.ines[0]!)
        })

        await test.step('API-ACCOUNT-DELETE-067: both runs that kept the answer of the app’s own webhook about her note are scrubbed, whatever history the webhook’s run keeps; the one about a colleague’s note is untouched', async () => {
          for (const before of askers.mias) {
            const after = await deskRun(request, before.id)
            expectScrubbed(after, before)
            expect(JSON.stringify(after)).not.toContain('07700')
          }
          expectUntouched(await deskRun(request, askers.ines[0]!.id), askers.ines[0]!)
        })

        await test.step('API-ACCOUNT-DELETE-068: erasure scrubs a run keeping a minimal history that read a record of the erased person, waited a day and then failed, and the failure handler that received its error, and leaves a colleague’s run and its handler untouched', async () => {
          for (const before of [amended.held.mias[0]!, amended.holdHandlers.mias[0]!]) {
            const after = await deskRun(request, before.id)
            expectScrubbed(after, before)
            expect(JSON.stringify(after)).not.toContain('07700')
          }
          for (const before of [amended.held.ines[0]!, amended.holdHandlers.ines[0]!])
            expectUntouched(await deskRun(request, before.id), before)
        })

        await test.step('API-ACCOUNT-DELETE-069: erasure scrubs a run handed a value by a caller that took it from a called run keeping a minimal history, when the called run read a record of the erased person, and leaves a colleague’s chain untouched', async () => {
          for (const before of amended.relayed.mias) {
            const after = await deskRun(request, before.id)
            expectScrubbed(after, before)
            expect(JSON.stringify(after)).not.toContain('07700')
          }
          for (const before of amended.relayed.ines)
            expectUntouched(await deskRun(request, before.id), before)
        })

        await test.step('API-ACCOUNT-DELETE-070: erasure scrubs a run started by a call its caller made after resuming from a day’s wait, at the top level or inside a loop item, when the caller read a record of the erased person before the wait, and leaves a colleague’s runs untouched', async () => {
          for (const before of amended.afterWait.mias) {
            const after = await deskRun(request, before.id)
            expectScrubbed(after, before)
            expect(JSON.stringify(after)).not.toContain('07700')
          }
          for (const before of amended.afterWait.ines)
            expectUntouched(await deskRun(request, before.id), before)
        })

        await test.step('API-ACCOUNT-DELETE-071: erasure scrubs a run started by a request to the app’s own manual-trigger endpoint, and a run that kept that endpoint’s answer, when the run on the other side read a record of the erased person, whatever history the answering run keeps, and leaves a colleague’s untouched', async () => {
          for (const before of [amended.byHandAskers.mias[0]!, amended.byHandInboxes.mias[0]!]) {
            const after = await deskRun(request, before.id)
            expectScrubbed(after, before)
            expect(JSON.stringify(after)).not.toContain('07700')
          }
          for (const before of [amended.byHandAskers.ines[0]!, amended.byHandInboxes.ines[0]!])
            expectUntouched(await deskRun(request, before.id), before)
        })

        await test.step('API-ACCOUNT-DELETE-072: erasure scrubs a run keeping a minimal history that read a record of the erased person and failed, whose error it keeps, and leaves a colleague’s failed run untouched', async () => {
          for (const before of amended.checks.mias) {
            const after = await deskRun(request, before.id)
            expectScrubbed(after, before)
            expect(JSON.stringify(after)).not.toContain('07700')
          }
          for (const before of amended.checks.ines)
            expectUntouched(await deskRun(request, before.id), before)
        })

        await test.step('API-ACCOUNT-DELETE-073: erasure scrubs a run started by a request to the app’s own page-button endpoint, and a run that kept that endpoint’s answer, when the run on the other side read a record of the erased person, whatever history the answering run keeps, and leaves a colleague’s untouched', async () => {
          for (const before of [amended.byPressAskers.mias[0]!, amended.byPressInboxes.mias[0]!]) {
            const after = await deskRun(request, before.id)
            expectScrubbed(after, before)
            expect(JSON.stringify(after)).not.toContain('07700')
          }
          for (const before of [amended.byPressAskers.ines[0]!, amended.byPressInboxes.ines[0]!])
            expectUntouched(await deskRun(request, before.id), before)
        })
      }

      // ── Story: API-ACCOUNT-DELETE-REFERENCES-REGRESSION-2: erasure takes the erased person out
      // of every list of people on records somebody else filed
      await test.step('API-ACCOUNT-DELETE-047: Mia leaves every crew, the others stay in order', async () => {
        await expectErasedFromEveryCrew({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })
      })

      // ── Story: read positions, last seen and notifications go with her

      await test.step('API-ACCOUNT-DELETE-050: erasure hard-deletes the person’s read positions, her last-seen time, her notifications and her notification preferences, and a colleague’s stay', async () => {
        const { rowsOf, miaId, noahId } = await eraseMiaAfterSocialActivity(
          {
            page,
            browser,
            request,
            startServerWithSchema,
            createAuthenticatedMember,
            signIn,
            executeQuery,
          },
          dialect,
          true
        )
        expect(await rowsOf(miaId)).toEqual({
          readState: 0,
          presence: 0,
          notifications: 0,
          preferences: 0,
        })
        expect(await rowsOf(noahId)).toEqual({
          readState: 1,
          presence: 1,
          notifications: 1,
          preferences: 1,
        })
      })

      await test.step('API-ACCOUNT-DELETE-076: erasure removes from the operator search every entry drawn from the erased person’s records, and a colleague’s entries stay', async () => {
        const s = sqlFor(dialect)
        // GIVEN: the case desk, where Mia and Noah each filed a note, which the
        // operator search finds
        await startServerWithSchema(
          {
            name: 'erasure-search-desk',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'notes',
                fields: [
                  { id: 1, name: 'body', type: 'long-text', required: true },
                  { id: 2, name: 'author', type: 'created-by' },
                ],
                permissions: { read: 'authenticated', create: 'authenticated' },
              },
            ],
          },
          { databaseEngine: dialect, freshDatabase: true }
        )
        await createAuthenticatedAdmin({
          email: 'ines@desk.example',
          password: 'DeletePassword123!',
          name: 'Inès Garnier',
        })
        const { user: noah } = await createAuthenticatedUser({
          email: 'noah@desk.example',
          password: 'DeletePassword123!',
          name: 'Noah Perrin',
        })
        expect(
          (
            await request.post('/api/tables/1/records', {
              data: { fields: { body: 'Noah callback marker-noah-4417' } },
            })
          ).status()
        ).toBe(201)
        const { user: mia } = await createAuthenticatedUser({
          email: 'mia@desk.example',
          password: 'DeletePassword123!',
          name: 'Mia Laurent',
        })
        expect(
          (
            await request.post('/api/tables/1/records', {
              data: { fields: { body: 'Mia home phone marker-mia-9921' } },
            })
          ).status()
        ).toBe(201)
        // The operator's own search, asked for each marker: before the erasure it
        // finds both notes, so its silence afterwards is the erasure's doing
        const searchFinds = async (marker: string) => {
          const searched = await request.get(`/api/admin/search?q=${encodeURIComponent(marker)}`)
          expect(searched.status()).toBe(200)
          const { groups } = (await searched.json()) as {
            groups: readonly { results: readonly { title: string }[] }[]
          }
          return groups.some((group) =>
            group.results.some((result) => result.title.includes(marker))
          )
        }
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        expect(await searchFinds('marker-mia-9921')).toBe(true)
        expect(await searchFinds('marker-noah-4417')).toBe(true)

        // WHEN: Mia's account is erased
        await signIn({ email: 'mia@desk.example', password: 'DeletePassword123!' })
        expect(
          (await request.post('/api/account/delete', { data: { confirm: true } })).status()
        ).toBe(202)
        await executeQuery(
          `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(mia.id)}`
        )
        expect(
          (await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })).status()
        ).toBe(200)

        // THEN: the operator search no longer finds what she wrote
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        expect(await searchFinds('marker-mia-9921')).toBe(false)

        // AND: it still finds Noah's note
        expect(await searchFinds('marker-noah-4417')).toBe(true)
        expect(noah.id).toBeTruthy()
      })

      // Runs on the case desk the step before booted, where Noah's note stands
      await test.step('API-ACCOUNT-DELETE-080: erasure removes, as it completes, the AI field statuses and proposals and the translation memory of the erased person’s records, and a colleague’s stay', async () => {
        const s = sqlFor(dialect)
        // GIVEN: Léa files a note beside Noah's, and each note has an AI field
        // proposal drawn from its text and a translation memory entry
        const noahsNotes = await executeQuery(
          `SELECT CAST(id AS TEXT) AS id FROM notes WHERE body LIKE '%marker-noah-4417%'`
        )
        expect(noahsNotes.rows).toHaveLength(1)
        const noahsNoteId = String(noahsNotes.rows[0]?.['id'])
        const { user: lea } = await createAuthenticatedUser({
          email: 'lea@desk.example',
          password: 'DeletePassword123!',
          name: 'Léa Moreau',
        })
        const leasNote = await request.post('/api/tables/1/records', {
          data: { fields: { body: 'Léa home phone 07700 900462' } },
        })
        expect(leasNote.status()).toBe(201)
        const leasNoteId = String(((await leasNote.json()) as { id: string | number }).id)
        await keepDerivedStateOf(executeQuery, dialect, noahsNoteId, 'Callback requested')
        await keepDerivedStateOf(
          executeQuery,
          dialect,
          leasNoteId,
          'Call Léa at home on 07700 900462'
        )
        expect(await derivedStateOf(executeQuery, dialect, leasNoteId)).toEqual({
          statuses: 1,
          translations: 1,
        })

        // WHEN: Léa's account is erased
        await signIn({ email: 'lea@desk.example', password: 'DeletePassword123!' })
        expect(
          (await request.post('/api/account/delete', { data: { confirm: true } })).status()
        ).toBe(202)
        await executeQuery(
          `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(lea.id)}`
        )
        expect(
          (await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })).status()
        ).toBe(200)

        // THEN: as soon as the erasure answers, nothing drawn from her note is kept
        expect(await derivedStateOf(executeQuery, dialect, leasNoteId)).toEqual({
          statuses: 0,
          translations: 0,
        })
        const proposals = await executeQuery(
          `SELECT count(*) AS n FROM ${s.sys('ai_compute_status')} WHERE proposal LIKE '%07700 900462%'`
        )
        expect(count(proposals.rows[0]?.['n'])).toBe(0)

        // AND: Noah's note keeps its own
        expect(await derivedStateOf(executeQuery, dialect, noahsNoteId)).toEqual({
          statuses: 1,
          translations: 1,
        })
      })

      await test.step('API-ACCOUNT-DELETE-078: erasure removes every invitation addressed to the erased person’s address, and an invitation to someone else stays', async () => {
        const s = sqlFor(dialect)
        // GIVEN: the operator Inès invited Mia and Noah into the organisation by
        // address, and Mia then signed up herself
        await startServerWithSchema(
          {
            name: 'erasure-invitations-desk',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          { databaseEngine: dialect, freshDatabase: true }
        )
        const { user: ines } = await createAuthenticatedAdmin({
          email: 'ines@desk.example',
          password: 'DeletePassword123!',
          name: 'Inès Garnier',
        })
        // Stored as the organisation's invitation flow writes them: one row per
        // address, pending, naming the inviter and the app's one organisation
        for (const [id, address] of [
          ['invitation-to-mia', 'mia@desk.example'],
          ['invitation-to-noah', 'noah@desk.example'],
        ] as const) {
          await executeQuery(
            `INSERT INTO ${s.auth('invitation')} (id, organization_id, email, role, status, inviter_id, created_at)
             SELECT ${lit(id)}, id, ${lit(address)}, 'member', 'pending', ${lit(ines.id)}, ${s.now}
             FROM ${s.auth('organization')} LIMIT 1`
          )
        }
        const invitationsTo = async (address: string) =>
          (
            await executeQuery(
              `SELECT id FROM ${s.auth('invitation')} WHERE lower(email) = ${lit(address)}`
            )
          ).rows.length
        expect(await invitationsTo('mia@desk.example')).toBe(1)
        const { user: mia } = await createAuthenticatedUser({
          email: 'mia@desk.example',
          password: 'DeletePassword123!',
          name: 'Mia Laurent',
        })

        // WHEN: Mia's account is erased
        expect(
          (await request.post('/api/account/delete', { data: { confirm: true } })).status()
        ).toBe(202)
        await executeQuery(
          `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(mia.id)}`
        )
        expect(
          (await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })).status()
        ).toBe(200)

        // THEN: no invitation addressed to her remains
        expect(await invitationsTo('mia@desk.example')).toBe(0)

        // AND: the invitation to Noah stays
        expect(await invitationsTo('noah@desk.example')).toBe(1)
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
      })

      await test.step('API-ACCOUNT-DELETE-081: erasure removes every sign-in link sent to the erased person’s address, and a colleague’s pending sign-in link stays', async () => {
        const s = sqlFor(dialect)
        // GIVEN: a desk where people sign in with an emailed link, and Mia and
        // Noah each asked for a sign-in link that is still pending
        await startServerWithSchema(
          {
            name: 'erasure-sign-in-links-desk',
            auth: { strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }] },
          },
          { databaseEngine: dialect, freshDatabase: true }
        )
        await createAuthenticatedUser({
          email: 'noah@desk.example',
          password: 'DeletePassword123!',
          name: 'Noah Petit',
        })
        const { user: mia } = await createAuthenticatedUser({
          email: 'mia@desk.example',
          password: 'DeletePassword123!',
          name: 'Mia Laurent',
        })
        for (const address of ['mia@desk.example', 'noah@desk.example']) {
          const asked = await request.post('/api/auth/sign-in/magic-link', {
            data: { email: address, callbackURL: '/' },
          })
          expect(asked.status(), address).toBe(200)
        }
        const signInLinksTo = async (address: string) =>
          (
            await executeQuery(
              `SELECT id FROM ${s.auth('verification')}
               WHERE identifier LIKE 'magic-link:%' AND lower(value) LIKE ${lit(`%"${address}"%`)}`
            )
          ).rows.length
        expect(await signInLinksTo('mia@desk.example')).toBe(1)
        expect(await signInLinksTo('noah@desk.example')).toBe(1)

        // WHEN: Mia's account is erased
        expect(
          (await request.post('/api/account/delete', { data: { confirm: true } })).status()
        ).toBe(202)
        await executeQuery(
          `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(mia.id)}`
        )
        expect(
          (await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })).status()
        ).toBe(200)

        // THEN: no sign-in link sent to her address remains
        expect(await signInLinksTo('mia@desk.example')).toBe(0)

        // AND: Noah's pending sign-in link stays
        expect(await signInLinksTo('noah@desk.example')).toBe(1)
      })

      // ── Runs a person started (-085, -087 … -089), on one fresh desk and one erasure
      {
        const { doors, replays, called, logs, bare } =
          await test.step('API-ACCOUNT-DELETE-085: on a fresh desk, erasure scrubs every run that keeps the erased person as who started it, by a webhook she called signed in or with her API key, an edit of a colleague’s record or a form she sent, and leaves a colleague’s runs untouched', async () => {
            const { miaId } = await bootVisitDesk(
              {
                request,
                startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
                createAuthenticatedAdmin,
                createAuthenticatedUser,
                signIn,
                dialect,
              },
              startedDeskApp
            )
            for (const [email, visit] of [
              ['mia@desk.example', 1],
              ['omar@desk.example', 2],
            ] as const) {
              await signIn({ email, password: 'DeletePassword123!' })
              await startThroughEachDoor(request, visit)
              await postWebhook(request, 'announce-call', { topic: 'Parking' })
              await postWebhook(request, 'announce-call-quietly', { topic: 'Parking' })
              // One more call each, left below as an earlier release recorded it (-089)
              await postWebhook(request, 'log-call', { topic: 'Badges' })
            }
            await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
            const edited = await runsNaming(request, ['visit-edited'], 2, ['failed'])
            for (const run of [...edited.mias, ...edited.omars]) {
              expect((await request.post(`/api/automations/runs/${run.id}/replay`)).ok()).toBe(true)
            }
            const replays = await runsNaming(request, ['visit-edited'], 4, ['failed'])
            const called = await runsNaming(request, ['file-starter'], 4)
            const kept = await settledRuns(request, ['visit-failure-log'], 4)
            const logs = {
              mias: runsHolding(kept, 'mia@desk.example'),
              omars: runsHolding(kept, 'omar@desk.example'),
            }
            const calls = await runsNaming(request, ['log-call'], 4)
            const bare = {
              mias: calls.mias.filter(isAboutBadges),
              omars: calls.omars.filter(isAboutBadges),
            }
            const others = await runsNaming(request, ['log-key-call', 'feedback-received'], 4)
            const doors = {
              mias: [
                ...others.mias,
                ...edited.mias,
                ...calls.mias.filter((run) => !isAboutBadges(run)),
              ],
              omars: [
                ...others.omars,
                ...edited.omars,
                ...calls.omars.filter((run) => !isAboutBadges(run)),
              ],
            }
            for (const [runs, each] of [
              [doors, 4],
              [replays, 2],
              [called, 2],
              [logs, 2],
              [bare, 1],
            ] as const) {
              expect([runs.mias.length, runs.omars.length]).toEqual([each, each])
            }
            await executeQuery(
              `DELETE FROM ${s.sys('automation_run_refs')} WHERE run_id IN (${[...bare.mias, ...bare.omars].map((run) => lit(run.id)).join(', ')})`
            )

            await eraseMia({ request, executeQuery, signIn, dialect, miaId })

            for (const run of doors.mias) expectScrubbed(await deskRun(request, run.id), run)
            for (const run of doors.omars) expectUntouched(await deskRun(request, run.id), run)
            await expectHistoryForgets(executeQuery, dialect, miaId)
            return { doors, replays, called, logs, bare }
          })

        expect(doors.mias).toHaveLength(4)

        await test.step('API-ACCOUNT-DELETE-087: the replay of a run she started is scrubbed, whoever asked for it, and the replay of a colleague’s run is untouched', async () => {
          for (const run of replays.mias) expectScrubbed(await deskRun(request, run.id), run)
          for (const run of replays.omars) expectUntouched(await deskRun(request, run.id), run)
        })

        await test.step('API-ACCOUNT-DELETE-088: a run handed her name by a run she started is scrubbed, by a call, even from a run keeping a minimal history, or as the error of a failed run, and a colleague’s chains are untouched', async () => {
          for (const run of [...called.mias, ...logs.mias]) {
            expectScrubbed(await deskRun(request, run.id), run)
          }
          for (const run of [...called.omars, ...logs.omars]) {
            expectUntouched(await deskRun(request, run.id), run)
          }
        })

        await test.step('API-ACCOUNT-DELETE-089: a recorded run is scrubbed, found by the starter it keeps, and a colleague’s run of the same age is untouched', async () => {
          expectScrubbed(await deskRun(request, bare.mias[0]!.id), bare.mias[0]!)
          expectUntouched(await deskRun(request, bare.omars[0]!.id), bare.omars[0]!)
        })
      }

      // ── Runs that wait (-086, -093), on one fresh desk and one erasure
      {
        const { asked, thanked, answered } =
          await test.step('API-ACCOUNT-DELETE-086: on a fresh desk, erasure cancels a run waiting on a delay or an approval that keeps the erased person as who started it, and closes its request', async () => {
            const { miaId } = await bootVisitDesk(
              {
                request,
                startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
                createAuthenticatedAdmin,
                createAuthenticatedUser,
                signIn,
                dialect,
              },
              waitingDeskApp
            )
            await signIn({ email: 'mia@desk.example', password: 'DeletePassword123!' })
            await editVisit(request, 1, 'Boiler check on Friday')
            await signIn({ email: 'omar@desk.example', password: 'DeletePassword123!' })
            await editVisit(request, 2, 'Lift inspection on Monday')
            await commentVisit(request, 1, `@[${miaId}] can you bring the key?`)
            await commentVisit(request, 2, 'The lift is back in service')
            await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
            const waits = ['waiting-delay', 'waiting-approval'] as const
            const thanked = await runsNaming(
              request,
              ['thank-tomorrow', 'thank-once-approved'],
              4,
              waits
            )
            const answers = await settledRuns(
              request,
              ['answer-tomorrow', 'answer-once-approved'],
              4,
              waits
            )
            const answered = answers.filter((run) =>
              JSON.stringify(run).includes('mia@desk.example')
            )
            expect([thanked.mias.length, answered.length]).toEqual([2, 2])

            await eraseMia({ request, executeQuery, signIn, dialect, miaId })

            for (const run of thanked.mias) {
              const after = await deskRun(request, run.id)
              expect(after.status).toBe('cancelled')
              expect(after.valuesErasedAt).toEqual(expect.any(String))
              expect(after.triggerData ?? null).toBeNull()
            }
            await expectHistoryForgets(executeQuery, dialect, miaId)

            await resumeParkedRuns({ request, executeQuery, dialect })
            const requests = await executeQuery(
              `SELECT id, run_id FROM ${s.sys('automation_approval_requests')}`
            )
            const asked = new Map<string, number>()
            for (const row of requests.rows) {
              const approved = await request.post(
                `/api/automations/runs/${String(row['run_id'])}/approvals/${String(row['id'])}/approve`
              )
              asked.set(String(row['run_id']), approved.status())
            }
            const answerTo = (runs: readonly DeskRun[]) =>
              asked.get(runs.find((run) => run.status === 'waiting-approval')!.id)
            expect(asked.size).toBe(4)
            expect([answerTo(thanked.mias), answerTo(thanked.omars)]).toEqual([409, 200])
            return { asked, thanked, answered }
          })

        expect(thanked.omars).toHaveLength(2)

        await test.step('API-ACCOUNT-DELETE-093: a colleague’s waiting run whose trigger names her is cancelled too, so no later step writes about her, and the runs that do not name her carry on', async () => {
          for (const run of answered) {
            const after = await deskRun(request, run.id)
            expect(after.status).toBe('cancelled')
            expect(after.valuesErasedAt).toEqual(expect.any(String))
            expect(after.triggerData ?? null).toBeNull()
          }
          expect(asked.get(answered.find((run) => run.status === 'waiting-approval')!.id)).toBe(409)
          await expect.poll(async () => (await filedNotes(executeQuery)).length).toBe(4)
          expect(await filedNotes(executeQuery)).toEqual([
            'Answer Omar Said: The lift is back in service',
            'Answer Omar Said: The lift is back in service',
            'Thank Omar Said',
            'Thank Omar Said',
          ])
        })
      }

      // ── Runs naming a person who did not start them (-090 … -092, -097), on one fresh desk
      {
        const { welcomed, changed, listing, unlisted, putBack } =
          await test.step('API-ACCOUNT-DELETE-090: on a fresh desk, erasure scrubs the run a comment started when the erased person wrote it or it mentions her, whoever wrote it, and leaves a colleague’s comment run untouched', async () => {
            const { miaId, omarId } = await bootVisitDesk(
              {
                request,
                startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
                createAuthenticatedAdmin,
                createAuthenticatedUser,
                signIn,
                dialect,
              },
              namingDeskApp
            )
            const as = (who: 'mia' | 'omar' | 'ines') =>
              signIn({ email: `${who}@desk.example`, password: 'DeletePassword123!' })
            // The thread of visit 1 comes before her edit: once she edited the visit, its
            // comments' runs would name her as its last editor, not only list her (-097)
            await as('mia')
            await commentVisit(request, 1, 'The boiler leaks')
            await as('ines')
            await commentVisit(request, 1, 'A plumber comes at noon')
            await assignVisit(request, 2, miaId)
            await assignVisit(request, 2, omarId)
            await as('omar')
            await commentVisit(request, 1, 'The boiler is repaired')
            await as('mia')
            await editVisit(request, 1, 'Boiler check on Friday')
            await as('omar')
            await commentVisit(request, 2, `@[${miaId}] can you bring the key?`)
            await commentVisit(request, 2, 'The lift works again')
            await editVisit(request, 1, 'Boiler check on Monday')
            await editVisit(request, 2, 'Lift inspection on Monday')
            await as('ines')

            const posted = await settledRuns(request, ['comment-posted'], 5)
            const welcomed = await runsNaming(request, ['welcome'], 3)
            const changes = await settledRuns(request, ['visit-changed'], 5)
            const changed = {
              naming: changes.filter((run) => JSON.stringify(run).includes(miaId)),
              others: changes.filter((run) => !JSON.stringify(run).includes(miaId)),
            }
            expect([changed.naming.length, changed.others.length]).toEqual([4, 1])
            const told = await settledRuns(request, ['tell-thread'], 5)
            const filed = await settledRuns(request, ['file-thread'], 5)
            const waiting = await settledRuns(request, ['tell-thread-tomorrow'], 5, [
              'waiting-delay',
            ])
            const holding = (text: string) =>
              [told, filed, waiting].map((runs) => runHolding(runs, text))
            const listing = holding('boiler is repaired') as [DeskRun, DeskRun, DeskRun]
            const unlisted = holding('lift works again')
            expect(participantsOf(listing[0]).toSorted()).toEqual([
              'ines@desk.example',
              'mia@desk.example',
            ])
            const putBack = await recordedRuns(executeQuery, dialect, [listing[0].id])

            await eraseMia({ request, executeQuery, signIn, dialect, miaId })

            for (const text of ['boiler leaks', 'bring the key']) {
              const run = runHolding(posted, text)
              expectScrubbed(await deskRun(request, run.id), run)
            }
            const unrelated = runHolding(posted, 'lift works again')
            expectUntouched(await deskRun(request, unrelated.id), unrelated)
            await expectHistoryForgets(executeQuery, dialect, miaId)
            return { welcomed, changed, listing, unlisted, putBack }
          })

        await test.step('API-ACCOUNT-DELETE-091: the run an account event started about her is scrubbed, and the one about a colleague’s account is untouched', async () => {
          const [mias, omars] = [welcomed.mias[0]!, welcomed.omars[0]!]
          expectScrubbed(await deskRun(request, mias.id), mias)
          expectUntouched(await deskRun(request, omars.id), omars)
        })

        await test.step('API-ACCOUNT-DELETE-092: a run a colleague started on a record she had edited, or that had been handed to her, is scrubbed although the record no longer names her, and the run that never named her is untouched', async () => {
          for (const run of changed.naming) expectScrubbed(await deskRun(request, run.id), run)
          const never = changed.others[0]!
          expectUntouched(await deskRun(request, never.id), never)
        })

        await test.step('API-ACCOUNT-DELETE-097: a run that only lists her among a thread’s participants loses her address and keeps the rest, a waiting one goes on without her, and the daily sweep does the same after an earlier erasure', async () => {
          for (const run of listing) expectLeftWithoutMia(await deskRun(request, run.id), run)
          for (const run of [listing[0], listing[2]]) {
            expect(participantsOf(await deskRun(request, run.id))).toEqual(['ines@desk.example'])
          }
          for (const run of unlisted) expectUntouched(await deskRun(request, run.id), run)

          await resumeParkedRuns({ request, executeQuery, dialect })
          const notes = async () =>
            (await executeQuery('SELECT note FROM follow_ups')).rows.map((row) =>
              String(row['note'])
            )

          await expect.poll(notes).toHaveLength(3)
          expect((await notes()).find((note) => note.includes('boiler is repaired'))).toContain(
            'ines@desk.example'
          )
          expect((await notes()).join()).not.toContain('mia@desk.example')

          await putBack()
          expect(participantsOf(await deskRun(request, listing[0].id))).toContain(
            'mia@desk.example'
          )
          await sweepRuns(request)
          const swept = await deskRun(request, listing[0].id)
          expectLeftWithoutMia(swept, listing[0])
          expect(participantsOf(swept)).toEqual(['ines@desk.example'])
        })
      }

      // ── Runs left by an earlier erasure (-094 … -096), on one history put back before each step
      {
        const keptForACentury: ServerFixtures['startServerWithSchema'] = (schema, options) =>
          startServerWithSchema(schema, {
            ...options,
            env: { SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS: '36500' },
          })

        const staged =
          await test.step('API-ACCOUNT-DELETE-095: the first start after an upgrade empties the runs that still name a person erased earlier, with nobody asking for the sweep', async () => {
            const staged = await stageEarlierErasure({
              request,
              startServerWithSchema: freshOnFirstBoot(keptForACentury),
              createAuthenticatedAdmin,
              createAuthenticatedUser,
              executeQuery,
              signIn,
              dialect,
            })
            await keptForACentury(historyDeskApp as never, { databaseEngine: dialect })
            await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
            await expect
              .poll(async () => (await deskRun(request, staged.mias.waiting.id)).status)
              .toBe('cancelled')
            await expect
              .poll(
                async () => (await deskRun(request, staged.mias.ended.id)).valuesErasedAt ?? null
              )
              .not.toBeNull()
            await expectEarlierErasureHonoured(request, staged)
            await expectHistoryForgets(executeQuery, dialect, staged.miaId)
            return staged
          })

        await test.step('API-ACCOUNT-DELETE-094: the daily run sweep empties such a run and cancels it when it waits, whatever the retention window, once, and leaves a colleague’s runs untouched', async () => {
          await staged.putBack()
          await sweepRuns(request)
          await expectEarlierErasureHonoured(request, staged)
          await expectHistoryForgets(executeQuery, dialect, staged.miaId)
          await resumeParkedRuns({ request, executeQuery, dialect })
          await expect
            .poll(async () =>
              (await executeQuery('SELECT note FROM follow_ups')).rows.map((row) => row['note'])
            )
            .toEqual(['Thank Omar Said'])
          const erasedAt = async () =>
            (
              await executeQuery(
                `SELECT id, values_erased_at FROM ${s.sys('automation_runs')} ORDER BY id`
              )
            ).rows
          const before = await erasedAt()
          await sweepRuns(request)
          expect(await erasedAt()).toEqual(before)
        })

        await test.step('API-ACCOUNT-DELETE-096: the run sweep empties nothing for an account whose erasure is not on record, for an id that never was an account, or for a person who has an account today', async () => {
          await staged.putBack()
          await postWebhook(request, 'log-call', { topic: 'Keys' })
          await postWebhook(request, 'log-call', { topic: 'Badges' })
          await recordErasureOf(executeQuery, dialect, staged.miaId, staged.inesId)
          const calls = await settledRuns(request, ['log-call'], 4)
          const about = (topic: string) =>
            calls.find((run) => JSON.stringify(run.triggerData).includes(topic))!
          const imported = about('Badges')
          await executeQuery(
            `UPDATE ${s.sys('automation_runs')} SET trigger_data = ${stored(imported.triggerData).replaceAll(staged.inesId, 'imported-7781')} WHERE id = ${lit(imported.id)}`
          )
          await executeQuery(`DELETE FROM ${s.auth('user')} WHERE id = ${lit(staged.omarId)}`)
          const kept = await Promise.all(
            [about('Keys').id, imported.id, staged.omars.ended.id, staged.omars.waiting.id].map(
              (id) => deskRun(request, id)
            )
          )

          await sweepRuns(request)

          expectScrubbed(await deskRun(request, staged.mias.ended.id), staged.mias.ended)
          expect((await deskRun(request, staged.mias.waiting.id)).status).toBe('cancelled')
          for (const run of kept) {
            const after = await deskRun(request, run.id)
            expect(after.status).toBe(run.status)
            expectUntouched(after, run)
          }
        })
      }

      await test.step('API-ACCOUNT-DELETE-098: once a person’s account is erased, by its schedule or by an administrator, the activity still tells how the calls she approved or rejected were decided and names nobody, at once and on every server, for an administrator and for whoever asked; a colleague’s decision keeps its author', async () => {
        // GIVEN: on a fresh refund desk, three calls Omar asked for: Mia approves one, Léa
        // rejects one, Inès approves one
        const password = 'DeletePassword123!'
        await startServerWithSchema(refundDeskApp, {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        const { ines, mia, lea, omar } = await staffRefundDesk({
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        const byMia = await askForRefunds(request)
        const byLea = await askForRefunds(request)
        const byInes = await askForRefunds(request)
        await signIn({ email: mia.email, password })
        await decideRefundCall(request, byMia, 'approve')
        await signIn({ email: lea.email, password })
        await decideRefundCall(request, byLea, 'reject')
        await signIn({ email: ines.email, password })
        await decideRefundCall(request, byInes, 'approve')

        // THEN (control): each decision has its author, on a second server too
        expect(await decisionsRead(request)).toEqual({
          [byMia]: { action: 'approval.approved', actor: mia },
          [byLea]: { action: 'approval.rejected', actor: lea },
          [byInes]: { action: 'approval.approved', actor: ines },
        })
        const second = await decideOnSecondServer(
          { page, request, startPeerServer, signIn },
          dialect
        )
        if (second !== undefined)
          expect(await second.read()).toEqual({
            [second.byMia]: { action: 'approval.approved', actor: mia },
            [second.byInes]: { action: 'approval.approved', actor: ines },
          })

        // WHEN: Mia's erasure falls due, and Inès removes Léa's account
        await eraseMia({ request, executeQuery, signIn, dialect, miaId: mia.id })
        const removed = await request.post('/api/auth/admin/remove-user', {
          data: { userId: lea.id },
        })
        expect(removed.status()).toBe(200)

        // THEN: every decision stays and only Inès's has an author, on both servers
        expect(await decisionsRead(request)).toEqual({
          [byMia]: { action: 'approval.approved', actor: null },
          [byLea]: { action: 'approval.rejected', actor: null },
          [byInes]: { action: 'approval.approved', actor: ines },
        })
        if (second !== undefined)
          expect(await second.read()).toEqual({
            [second.byMia]: { action: 'approval.approved', actor: null },
            [second.byInes]: { action: 'approval.approved', actor: ines },
          })

        // AND: Omar, who asked for the three calls, reads the same, without Inès's address
        await signIn({ email: omar.email, password })
        expect(await decisionsRead(request)).toEqual({
          [byMia]: { action: 'approval.approved', actor: null },
          [byLea]: { action: 'approval.rejected', actor: null },
          [byInes]: { action: 'approval.approved', actor: { id: ines.id, name: ines.name } },
        })
      })

      // The AI index has a change notice on PostgreSQL only: SQLite is the engine this step pins.
      if (dialect === 'sqlite') {
        await test.step('API-ACCOUNT-DELETE-077: on SQLite, erasure removes the AI index entries drawn from the erased person’s records, and a colleague’s entries stay', async () => {
          const s = sqlFor('sqlite')
          // GIVEN: a help desk on SQLite whose support agent knows the answers
          // people write, Noah's and Mia's among them, all indexed
          await startServerWithSchema(
            {
              name: 'erasure-knowledge-desk',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'answers',
                  fields: [
                    { id: 1, name: 'answer', type: 'long-text', required: true },
                    { id: 2, name: 'author', type: 'created-by' },
                  ],
                  permissions: { read: 'authenticated', create: 'authenticated' },
                },
              ],
              agents: [
                {
                  name: 'support-agent',
                  role: 'member',
                  systemPrompt: 'Answer using the help desk answers.',
                  knowledge: { tables: [{ table: 'answers', fields: ['answer'] }] },
                },
              ],
            },
            { databaseEngine: 'sqlite', freshDatabase: true }
          )
          await ai.seedEmbedding('noah-marker', [1.0, 0.1, 0.0])
          await ai.seedEmbedding('mia-marker', [0.1, 1.0, 0.0])
          await createAuthenticatedAdmin({
            email: 'ines@desk.example',
            password: 'DeletePassword123!',
            name: 'Inès Garnier',
          })
          await createAuthenticatedUser({
            email: 'noah@desk.example',
            password: 'DeletePassword123!',
            name: 'Noah Perrin',
          })
          expect(
            (
              await request.post('/api/tables/1/records', {
                data: { fields: { answer: 'noah-marker Invoices go out on the first Monday.' } },
              })
            ).status()
          ).toBe(201)
          const { user: mia } = await createAuthenticatedUser({
            email: 'mia@desk.example',
            password: 'DeletePassword123!',
            name: 'Mia Laurent',
          })
          expect(
            (
              await request.post('/api/tables/1/records', {
                data: { fields: { answer: 'mia-marker Call me at home on 07700 900461.' } },
              })
            ).status()
          ).toBe(201)
          await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
          expect((await request.post('/api/ai/rag/rebuild', { data: {} })).status()).toBe(200)
          const indexedWith = async (marker: string) =>
            count(
              (
                await executeQuery(
                  `SELECT count(*) AS n FROM ${s.sys('ai_embeddings')} WHERE content LIKE ${lit(`%${marker}%`)}`
                )
              ).rows[0]?.n
            )
          await expect.poll(() => indexedWith('mia-marker')).toBeGreaterThan(0)
          expect(await indexedWith('noah-marker')).toBeGreaterThan(0)

          // WHEN: Mia's account is erased
          await signIn({ email: 'mia@desk.example', password: 'DeletePassword123!' })
          expect(
            (await request.post('/api/account/delete', { data: { confirm: true } })).status()
          ).toBe(202)
          await executeQuery(
            `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(mia.id)}`
          )
          expect(
            (
              await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })
            ).status()
          ).toBe(200)

          // THEN: no AI index entry holds what she wrote, once the index has caught up
          await expect.poll(() => indexedWith('mia-marker'), { timeout: 10_000 }).toBe(0)
          expect(await indexedWith('mia-marker')).toBe(0)
          expect(await indexedWith('07700 900461')).toBe(0)

          // AND: Noah's entry stays
          expect(await indexedWith('noah-marker')).toBeGreaterThan(0)
        })
      }
    }
  )

  test(
    'API-ACCOUNT-DELETE-030: the one-year activity-log retention actually deletes',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      const s = sqlFor(dialect)

      // GIVEN: an app with an activity feed
      await startServerWithSchema(
        {
          name: 'activity-retention-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [{ id: 1, name: 'body', type: 'single-line-text', required: true }],
            },
          ],
        },
        { databaseEngine: dialect }
      )
      const user = await createAuthenticatedUser({
        email: 'retention@example.com',
        password: 'DeletePassword123!',
        name: 'Retention Subject',
      })

      // GIVEN: one row past the documented one-year window and one inside it.
      // The expired row carries the shape the promise is about — a record
      // snapshot, an IP and a user agent.
      await executeQuery([
        `INSERT INTO ${s.sys('activity_logs')}
           (id, created_at, user_id, action, table_name, record_id, changes, ip_address, user_agent)
         VALUES (${lit('act-expired')}, ${s.twoYearsAgo}, ${lit(user.user.id)}, 'update', 'notes', '1',
                 ${lit(JSON.stringify({ after: { body: 'Reachable on 07700 900461' } }))},
                 '203.0.113.9', 'Mozilla/5.0 (Expired)')`,
        `INSERT INTO ${s.sys('activity_logs')}
           (id, created_at, user_id, action, table_name, record_id)
         VALUES (${lit('act-fresh')}, ${s.now}, ${lit(user.user.id)}, 'update', 'notes', '2')`,
      ])

      // GIVEN: both really landed — without this control the retention
      // assertion would pass against a table that was never written to
      const seeded = await executeQuery(
        `SELECT count(*) AS total FROM ${s.sys('activity_logs')}
         WHERE id IN (${lit('act-expired')}, ${lit('act-fresh')})`
      )
      expect(count(seeded.rows[0]?.['total'])).toBe(2)

      // WHEN: the retention sweep runs
      const sweep = await request.post('/api/account/retention-due', {
        headers: purgeTriggerHeaders,
      })
      expect(sweep.status()).toBe(200)
      expect((await sweep.json())['deletedCount']).toBeGreaterThan(0)

      // THEN: the expired row is PHYSICALLY gone (standing rule S5 — a
      // `deleted_at` tombstone would retain exactly the data the published
      // privacy policy says is deleted). Selecting the payload columns, not a
      // bare count, so a tombstoned row would surface here.
      const expired = await executeQuery(
        `SELECT ip_address, user_agent FROM ${s.sys('activity_logs')} WHERE id = ${lit('act-expired')}`
      )
      expect(expired.rows).toHaveLength(0)

      // THEN: retention does not over-delete — the in-window row survives
      const fresh = await executeQuery(
        `SELECT record_id FROM ${s.sys('activity_logs')} WHERE id = ${lit('act-fresh')}`
      )
      expect(fresh.rows).toHaveLength(1)
      expect(fresh.rows[0]?.['record_id']).toBe('2')
    }
  )

  test(
    'API-ACCOUNT-DELETE-029: a custom-named `created-by` field is both exported and erased',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      const s = sqlFor(dialect)

      // GIVEN: an app whose table declares NO `created-by` field. Nothing auto-creates the column:
      // export and erasure match authorship by the `created-by` field.
      await startServerWithSchema(
        {
          name: 'erasure-no-created-by-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'entries',
              fields: [
                { id: 1, name: 'body', type: 'single-line-text', required: true },
                { id: 2, name: 'author', type: 'created-by' },
              ],
            },
          ],
        },
        { databaseEngine: dialect }
      )

      const subject = await createAuthenticatedUser({
        email: 'no-created-by@example.com',
        password: 'DeletePassword123!',
        name: 'Authorship Subject',
      })

      // GIVEN: the subject authors a row carrying personal data
      const created = await request.post('/api/tables/entries/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { body: 'Home address: 12 Rue de la Pantoufle Rêveuse' },
      })
      expect(created.status()).toBe(201)

      // GIVEN: the authorship stamp really landed under its CONFIGURED name.
      // Without this control the erasure assertion below would pass against a
      // table the record never reached.
      const seeded = await executeQuery(
        `SELECT count(*) AS authored FROM entries WHERE author = ${lit(subject.user.id)}`
      )
      expect(count(seeded.rows[0]?.['authored'])).toBe(1)

      // THEN (Art. 15, before erasure): the export OFFERS the authored row.
      // Authorship is matched by the `created-by` field here too, under whatever name the config
      // gives it.
      const exportResponse = await request.get('/api/account/export')
      expect(exportResponse.status()).toBe(200)
      const exported = await exportResponse.json()
      expect(exported.authoredRecords).toHaveLength(1)
      expect(exported.authoredRecords[0].tableSlug).toBe('entries')
      // The FIELD VALUES, not just the row count — an export that returned the
      // row with its contents stripped would satisfy a bare length check.
      expect(exported.authoredRecords[0].fields.body).toBe(
        'Home address: 12 Rue de la Pantoufle Rêveuse'
      )
      expect(exported.authoredRecords[0].fields.author).toBe(subject.user.id)

      // WHEN: the account is erased
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(subject.user.id)}`
      )
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: the authored row is gone. The purge reports success either way —
      // `purgedCount: 1`, HTTP 200 — so the response body proves nothing here;
      // only the row count does.
      const remaining = await executeQuery(
        `SELECT body FROM entries WHERE author = ${lit(subject.user.id)}`
      )
      expect(remaining.rows).toHaveLength(0)

      const anyRows = await executeQuery(`SELECT count(*) AS total FROM entries`)
      expect(count(anyRows.rows[0]?.['total'])).toBe(0)
    }
  )

  test(
    'API-ACCOUNT-DELETE-058: erasing a person whose records link to each other in a cycle with a required link removes every record of hers and leaves a colleague’s linked records',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      const s = sqlFor(dialect)

      // GIVEN: an invoicing app where a credit note must name its invoice (required),
      // and an invoice may name the credit note that cancels it. The table holding the
      // required link is declared first, so the erasure meets the cycle at that link.
      await startServerWithSchema(
        {
          name: 'erasure-required-cycle-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'credit_notes',
              fields: [
                { id: 1, name: 'reason', type: 'single-line-text', required: true },
                {
                  id: 2,
                  name: 'invoice',
                  type: 'relationship',
                  relatedTable: 'invoices',
                  relationType: 'many-to-one',
                  required: true,
                },
                { id: 3, name: 'author', type: 'created-by' },
              ],
            },
            {
              id: 2,
              name: 'invoices',
              fields: [
                { id: 1, name: 'number', type: 'single-line-text', required: true },
                {
                  id: 2,
                  name: 'credit_note',
                  type: 'relationship',
                  relatedTable: 'credit_notes',
                  relationType: 'many-to-one',
                },
                { id: 3, name: 'author', type: 'created-by' },
              ],
            },
          ],
        },
        { freshDatabase: true, databaseEngine: dialect }
      )

      // GIVEN: each of two people bills an invoice, cancels it with a credit note
      // and links the invoice back to it; the colleague first, the subject last
      const billAndCancel = async (number: string, reason: string) => {
        const invoice = await request.post('/api/tables/invoices/records', {
          data: { number },
        })
        expect(invoice.status()).toBe(201)
        const invoiceId = ((await invoice.json()) as { id: string | number }).id
        const note = await request.post('/api/tables/credit_notes/records', {
          data: { reason, invoice: invoiceId },
        })
        expect(note.status()).toBe(201)
        const noteId = ((await note.json()) as { id: string | number }).id
        const linked = await request.patch(`/api/tables/invoices/records/${String(invoiceId)}`, {
          data: { fields: { credit_note: noteId } },
        })
        expect(linked.status()).toBe(200)
      }
      await createAuthenticatedUser({
        email: 'ines.barre@example.com',
        password: 'KeepPassword123!',
        name: 'Ines Barre',
      })
      await billAndCancel('INV-2026-0041', 'Duplicate order')
      const subject = await createAuthenticatedUser({
        email: 'mia.laurent@example.com',
        password: 'DeletePassword123!',
        name: 'Mia Laurent',
      })
      await billAndCancel('INV-2026-0042', 'Returned glazing kiln')

      // GIVEN: her linked pair really landed (else the erasure check below proves nothing)
      const before = await executeQuery(
        `SELECT count(*) AS linked FROM invoices i JOIN credit_notes c ON i.credit_note = c.id AND c.invoice = i.id WHERE i.author = ${lit(subject.user.id)}`
      )
      expect(count(before.rows[0]?.['linked'])).toBe(1)

      // WHEN: her account is erased
      const scheduled = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(subject.user.id)}`
      )
      const purged = await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })
      expect(purged.status()).toBe(200)

      // THEN: no record of hers is left in either table, and her account is gone
      const hers = await executeQuery(
        `SELECT (SELECT count(*) FROM invoices WHERE author = ${lit(subject.user.id)}) AS invoices, (SELECT count(*) FROM credit_notes WHERE author = ${lit(subject.user.id)}) AS notes`
      )
      expect(count(hers.rows[0]?.['invoices'])).toBe(0)
      expect(count(hers.rows[0]?.['notes'])).toBe(0)
      const account = await executeQuery(
        `SELECT count(*) AS left_over FROM ${s.auth('user')} WHERE id = ${lit(subject.user.id)}`
      )
      expect(count(account.rows[0]?.['left_over'])).toBe(0)

      // AND: the colleague's invoice still names its credit note, and the note its invoice
      const theirs = await executeQuery(
        `SELECT i.number, c.reason FROM invoices i JOIN credit_notes c ON i.credit_note = c.id AND c.invoice = i.id`
      )
      expect(theirs.rows).toEqual([{ number: 'INV-2026-0041', reason: 'Duplicate order' }])
    }
  )

  // The four stores below are the engine's own (DEC-818, DEC-819), named here as
  // the read-state, presence and notification tables the erasure census reads:
  // `read_state` and `notification_preferences` keyed by `user_id`,
  // `notifications` by `recipient_id`, and `user_presence` (last seen) by
  // `user_id`.
  test(
    'API-ACCOUNT-DELETE-050: erasure hard-deletes the person’s read positions, her last-seen time, her notifications and her notification preferences, and a colleague’s stay',
    { tag: ['@spec', '@domain:api'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Mia and Noah each read #atelier, were mentioned, chose a channel and visited
      // WHEN: Mia's account is erased
      const { rowsOf, miaId, noahId } = await eraseMiaAfterSocialActivity(
        {
          page,
          browser,
          request,
          startServerWithSchema,
          createAuthenticatedMember,
          signIn,
          executeQuery,
        },
        dialect,
        false
      )

      // THEN: none of her rows remains in any of the four stores
      expect(await rowsOf(miaId)).toEqual({
        readState: 0,
        presence: 0,
        notifications: 0,
        preferences: 0,
      })

      // AND: Noah's stay, his notification from Mia included
      expect(await rowsOf(noahId)).toEqual({
        readState: 1,
        presence: 1,
        notifications: 1,
        preferences: 1,
      })
    }
  )

  test(
    'API-ACCOUNT-DELETE-076: erasure removes from the operator search every entry drawn from the erased person’s records, and a colleague’s entries stay',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      executeQuery,
    }) => {
      const s = sqlFor(dialect)
      // GIVEN: the case desk, where Mia and Noah each filed a note, which the
      // operator search finds
      await startServerWithSchema(
        {
          name: 'erasure-search-desk',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [
                { id: 1, name: 'body', type: 'long-text', required: true },
                { id: 2, name: 'author', type: 'created-by' },
              ],
              permissions: { read: 'authenticated', create: 'authenticated' },
            },
          ],
        },
        { databaseEngine: dialect }
      )
      await createAuthenticatedAdmin({
        email: 'ines@desk.example',
        password: 'DeletePassword123!',
        name: 'Inès Garnier',
      })
      const { user: noah } = await createAuthenticatedUser({
        email: 'noah@desk.example',
        password: 'DeletePassword123!',
        name: 'Noah Perrin',
      })
      expect(
        (
          await request.post('/api/tables/1/records', {
            data: { fields: { body: 'Noah callback marker-noah-4417' } },
          })
        ).status()
      ).toBe(201)
      const { user: mia } = await createAuthenticatedUser({
        email: 'mia@desk.example',
        password: 'DeletePassword123!',
        name: 'Mia Laurent',
      })
      expect(
        (
          await request.post('/api/tables/1/records', {
            data: { fields: { body: 'Mia home phone marker-mia-9921' } },
          })
        ).status()
      ).toBe(201)
      // The operator's own search, asked for each marker: before the erasure it
      // finds both notes, so its silence afterwards is the erasure's doing
      const searchFinds = async (marker: string) => {
        const searched = await request.get(`/api/admin/search?q=${encodeURIComponent(marker)}`)
        expect(searched.status()).toBe(200)
        const { groups } = (await searched.json()) as {
          groups: readonly { results: readonly { title: string }[] }[]
        }
        return groups.some((group) => group.results.some((result) => result.title.includes(marker)))
      }
      await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
      expect(await searchFinds('marker-mia-9921')).toBe(true)
      expect(await searchFinds('marker-noah-4417')).toBe(true)

      // WHEN: Mia's account is erased
      await signIn({ email: 'mia@desk.example', password: 'DeletePassword123!' })
      expect(
        (await request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      await executeQuery(
        `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(mia.id)}`
      )
      expect(
        (await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })).status()
      ).toBe(200)

      // THEN: the operator search no longer finds what she wrote
      await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
      expect(await searchFinds('marker-mia-9921')).toBe(false)

      // AND: it still finds Noah's note
      expect(await searchFinds('marker-noah-4417')).toBe(true)
      expect(noah.id).toBeTruthy()
    }
  )

  test(
    'API-ACCOUNT-DELETE-080: erasure removes, as it completes, the AI field statuses and proposals and the translation memory of the erased person’s records, and a colleague’s stay',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signIn, executeQuery }) => {
      const s = sqlFor(dialect)
      // GIVEN: the case desk, where Noah and Léa each filed a note, and each note
      // has an AI field proposal drawn from its text and a translation memory entry
      await startServerWithSchema(
        {
          name: 'erasure-search-desk',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [
                { id: 1, name: 'body', type: 'long-text', required: true },
                { id: 2, name: 'author', type: 'created-by' },
              ],
              permissions: { read: 'authenticated', create: 'authenticated' },
            },
          ],
        },
        { databaseEngine: dialect }
      )
      await createAuthenticatedUser({
        email: 'noah@desk.example',
        password: 'DeletePassword123!',
        name: 'Noah Perrin',
      })
      const noahsNote = await request.post('/api/tables/1/records', {
        data: { fields: { body: 'Noah callback marker-noah-4417' } },
      })
      expect(noahsNote.status()).toBe(201)
      const noahsNoteId = String(((await noahsNote.json()) as { id: string | number }).id)
      const { user: lea } = await createAuthenticatedUser({
        email: 'lea@desk.example',
        password: 'DeletePassword123!',
        name: 'Léa Moreau',
      })
      const leasNote = await request.post('/api/tables/1/records', {
        data: { fields: { body: 'Léa home phone 07700 900462' } },
      })
      expect(leasNote.status()).toBe(201)
      const leasNoteId = String(((await leasNote.json()) as { id: string | number }).id)
      await keepDerivedStateOf(executeQuery, dialect, noahsNoteId, 'Callback requested')
      await keepDerivedStateOf(
        executeQuery,
        dialect,
        leasNoteId,
        'Call Léa at home on 07700 900462'
      )
      expect(await derivedStateOf(executeQuery, dialect, leasNoteId)).toEqual({
        statuses: 1,
        translations: 1,
      })

      // WHEN: Léa's account is erased
      await signIn({ email: 'lea@desk.example', password: 'DeletePassword123!' })
      expect(
        (await request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      await executeQuery(
        `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(lea.id)}`
      )
      expect(
        (await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })).status()
      ).toBe(200)

      // THEN: as soon as the erasure answers, nothing drawn from her note is kept
      expect(await derivedStateOf(executeQuery, dialect, leasNoteId)).toEqual({
        statuses: 0,
        translations: 0,
      })
      const proposals = await executeQuery(
        `SELECT count(*) AS n FROM ${s.sys('ai_compute_status')} WHERE proposal LIKE '%07700 900462%'`
      )
      expect(count(proposals.rows[0]?.['n'])).toBe(0)

      // AND: Noah's note keeps its own
      expect(await derivedStateOf(executeQuery, dialect, noahsNoteId)).toEqual({
        statuses: 1,
        translations: 1,
      })
    }
  )

  test(
    'API-ACCOUNT-DELETE-078:erasure removes every invitation addressed to the erased person’s address, and an invitation to someone else stays',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      executeQuery,
    }) => {
      const s = sqlFor(dialect)
      // GIVEN: the operator Inès invited Mia and Noah into the organisation by
      // address, and Mia then signed up herself
      await startServerWithSchema(
        {
          name: 'erasure-invitations-desk',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { databaseEngine: dialect }
      )
      const { user: ines } = await createAuthenticatedAdmin({
        email: 'ines@desk.example',
        password: 'DeletePassword123!',
        name: 'Inès Garnier',
      })
      // Stored as the organisation's invitation flow writes them: one row per
      // address, pending, naming the inviter and the app's one organisation
      for (const [id, address] of [
        ['invitation-to-mia', 'mia@desk.example'],
        ['invitation-to-noah', 'noah@desk.example'],
      ] as const) {
        await executeQuery(
          `INSERT INTO ${s.auth('invitation')} (id, organization_id, email, role, status, inviter_id, created_at)
           SELECT ${lit(id)}, id, ${lit(address)}, 'member', 'pending', ${lit(ines.id)}, ${s.now}
           FROM ${s.auth('organization')} LIMIT 1`
        )
      }
      const invitationsTo = async (address: string) =>
        (
          await executeQuery(
            `SELECT id FROM ${s.auth('invitation')} WHERE lower(email) = ${lit(address)}`
          )
        ).rows.length
      expect(await invitationsTo('mia@desk.example')).toBe(1)
      const { user: mia } = await createAuthenticatedUser({
        email: 'mia@desk.example',
        password: 'DeletePassword123!',
        name: 'Mia Laurent',
      })

      // WHEN: Mia's account is erased
      expect(
        (await request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      await executeQuery(
        `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(mia.id)}`
      )
      expect(
        (await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })).status()
      ).toBe(200)

      // THEN: no invitation addressed to her remains
      expect(await invitationsTo('mia@desk.example')).toBe(0)

      // AND: the invitation to Noah stays
      expect(await invitationsTo('noah@desk.example')).toBe(1)
      await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
    }
  )

  test(
    'API-ACCOUNT-DELETE-081: erasure removes every sign-in link sent to the erased person’s address, and a colleague’s pending sign-in link stays',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      const s = sqlFor(dialect)
      // GIVEN: a desk where people sign in with an emailed link, and Mia and
      // Noah each asked for a sign-in link that is still pending
      await startServerWithSchema(
        {
          name: 'erasure-sign-in-links-desk',
          auth: { strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }] },
        },
        { databaseEngine: dialect }
      )
      await createAuthenticatedUser({
        email: 'noah@desk.example',
        password: 'DeletePassword123!',
        name: 'Noah Petit',
      })
      const { user: mia } = await createAuthenticatedUser({
        email: 'mia@desk.example',
        password: 'DeletePassword123!',
        name: 'Mia Laurent',
      })
      for (const address of ['mia@desk.example', 'noah@desk.example']) {
        const asked = await request.post('/api/auth/sign-in/magic-link', {
          data: { email: address, callbackURL: '/' },
        })
        expect(asked.status(), address).toBe(200)
      }
      // The sign-in link plugin files a link under the digest of its token and
      // writes the address it was sent to in the row's value
      const signInLinksTo = async (address: string) =>
        (
          await executeQuery(
            `SELECT id FROM ${s.auth('verification')}
             WHERE identifier LIKE 'magic-link:%' AND lower(value) LIKE ${lit(`%"${address}"%`)}`
          )
        ).rows.length
      expect(await signInLinksTo('mia@desk.example')).toBe(1)
      expect(await signInLinksTo('noah@desk.example')).toBe(1)

      // WHEN: Mia's account is erased
      expect(
        (await request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      await executeQuery(
        `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(mia.id)}`
      )
      expect(
        (await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })).status()
      ).toBe(200)

      // THEN: no sign-in link sent to her address remains
      expect(await signInLinksTo('mia@desk.example')).toBe(0)

      // AND: Noah's pending sign-in link stays
      expect(await signInLinksTo('noah@desk.example')).toBe(1)
    }
  )

  test(
    'API-ACCOUNT-DELETE-115: erasing a person whose records link to one another in tables with a computed field removes every record of hers and leaves a colleague’s as they were',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      const s = sqlFor(dialect)
      // GIVEN: a workshop whose tasks may belong to a wider task, and whose
      // quotes and orders name each other; each table shows a value it reads
      // through its link
      await startServerWithSchema(linkedWorkshopApp, {
        freshDatabase: true,
        databaseEngine: dialect,
      })

      // GIVEN: each of two people files a task with a smaller one under it, and
      // a quote with the order it became; the colleague first, the subject last
      await createAuthenticatedUser({
        email: 'ines.barre@example.com',
        password: 'KeepPassword123!',
        name: 'Ines Barre',
      })
      await fileLinkedWork(request, 'Ines')
      const subject = await createAuthenticatedUser({
        email: 'mia.laurent@example.com',
        password: 'DeletePassword123!',
        name: 'Mia Laurent',
      })
      await fileLinkedWork(request, 'Mia')
      const filedBy = async (person: string) => {
        const { rows } = await executeQuery(
          `SELECT (SELECT count(*) FROM tasks WHERE title LIKE ${lit(`${person}%`)}) AS tasks,
                  (SELECT count(*) FROM tasks t JOIN tasks w ON t.wider_task = w.id WHERE t.title LIKE ${lit(`${person}%`)}) AS under,
                  (SELECT count(*) FROM quotes q JOIN orders o ON q.became = o.id AND o.quote = q.id WHERE q.number LIKE ${lit(`${person}%`)}) AS pairs`
        )
        return [rows[0]?.['tasks'], rows[0]?.['under'], rows[0]?.['pairs']].map(count)
      }
      expect(await filedBy('Mia')).toEqual([2, 1, 1])

      // WHEN: her account is erased
      expect(
        (await request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      await executeQuery(
        `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(subject.user.id)}`
      )
      const purged = await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })
      expect(purged.status(), await purged.text()).toBe(200)

      // THEN: no record of hers is left in any table, and her account is gone
      const left = await executeQuery(
        `SELECT (SELECT count(*) FROM tasks WHERE title LIKE 'Mia%')
              + (SELECT count(*) FROM quotes WHERE number LIKE 'Mia%')
              + (SELECT count(*) FROM orders WHERE reference LIKE 'Mia%') AS records,
                (SELECT count(*) FROM ${s.auth('user')} WHERE id = ${lit(subject.user.id)}) AS accounts`
      )
      expect(count(left.rows[0]?.['records'])).toBe(0)
      expect(count(left.rows[0]?.['accounts'])).toBe(0)

      // AND: her colleague's records are all there, still linked to one another
      expect(await filedBy('Ines')).toEqual([2, 1, 1])
    }
  )
})

/**
 * A workshop whose records link to one another (API-ACCOUNT-DELETE-115): a task
 * to a wider task of the same table, a quote and an order to each other. Every
 * table reads a value through its link, so each holds a computed field.
 */
const linkedWorkshopApp = {
  name: 'erasure-linked-workshop',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'wider_task',
          type: 'relationship' as const,
          relatedTable: 'tasks',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'wider_title',
          type: 'lookup' as const,
          relationshipField: 'wider_task',
          relatedField: 'title',
        },
        { id: 4, name: 'author', type: 'created-by' as const },
      ],
    },
    {
      id: 2,
      name: 'quotes',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'became',
          type: 'relationship' as const,
          relatedTable: 'orders',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'order_reference',
          type: 'lookup' as const,
          relationshipField: 'became',
          relatedField: 'reference',
        },
        { id: 4, name: 'author', type: 'created-by' as const },
      ],
    },
    {
      id: 3,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'quote',
          type: 'relationship' as const,
          relatedTable: 'quotes',
          relationType: 'many-to-one' as const,
          required: true,
        },
        { id: 3, name: 'author', type: 'created-by' as const },
      ],
    },
  ],
}

/** File one person's linked records, each named after her. */
const fileLinkedWork = async (request: APIRequestContext, person: string): Promise<void> => {
  const create = async (table: string, fields: Readonly<Record<string, unknown>>) => {
    const made = await request.post(`/api/tables/${table}/records`, { data: { fields } })
    expect(made.status(), await made.text()).toBe(201)
    return ((await made.json()) as { readonly id: string | number }).id
  }
  const wider = await create('tasks', { title: `${person}: fit the showroom` })
  await create('tasks', { title: `${person}: order the oak`, wider_task: wider })
  const quote = await create('quotes', { number: `${person}-Q1` })
  const order = await create('orders', { reference: `${person}-O1`, quote })
  const linked = await request.patch(`/api/tables/quotes/records/${String(quote)}`, {
    data: { fields: { became: order } },
  })
  expect(linked.status(), await linked.text()).toBe(200)
}

/**
 * API-ACCOUNT-DELETE-050's setup and action, as its @spec and its regression
 * step both run them: Mia and Noah each read #atelier, are mentioned, choose a
 * channel and visit; then Mia's account is erased. Answers how to count each
 * person's rows in the four stores.
 */
const eraseMiaAfterSocialActivity = async (
  fixtures: Pick<
    ServerFixtures,
    'startServerWithSchema' | 'createAuthenticatedMember' | 'signIn' | 'executeQuery'
  > & { readonly page: Page; readonly browser: Browser; readonly request: APIRequestContext },
  dialect: DatabaseDialect,
  fresh: boolean
) => {
  const {
    page,
    browser,
    request,
    startServerWithSchema,
    createAuthenticatedMember,
    signIn,
    executeQuery,
  } = fixtures
  const s = sqlFor(dialect)

  // GIVEN: a studio keeping read state, last seen and mention notifications
  await startServerWithSchema(
    {
      name: 'erasure-social-app',
      auth: {
        strategies: [{ type: 'emailAndPassword' }],
        presence: { visibleTo: ['admin', 'member'], lastSeen: true },
      },
      notifications: { kinds: [{ name: 'mention', channels: { inApp: true } }] },
      tables: [
        {
          id: 1,
          name: 'channels',
          fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
          permissions: {
            read: ['admin', 'member'],
            create: ['admin', 'member'],
            comment: ['admin', 'member'],
          },
        },
        {
          id: 2,
          name: 'messages',
          fields: [
            { id: 1, name: 'body', type: 'long-text', required: true },
            {
              id: 2,
              name: 'channel',
              type: 'relationship',
              relatedTable: 'channels',
              relationType: 'many-to-one',
              readState: true,
            },
          ],
          permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
        },
      ],
      pages: [
        {
          name: 'home',
          path: '/',
          meta: { lang: 'en-US', title: 'Studio', description: 'The studio home' },
          components: [{ type: 'text', content: 'Studio' }],
        },
      ],
      automations: [
        {
          name: 'notify-mentions',
          trigger: { type: 'comment', table: 'channels', filter: { mentionsOnly: true } },
          actions: [
            {
              name: 'notify',
              type: 'notification',
              operator: 'create',
              props: {
                kind: 'mention',
                recipients: '{{trigger.mentions}}',
                source: { table: 'channels', recordId: '{{trigger.record.id}}' },
                title: '{{trigger.comment.author.name}} mentioned you',
              },
            },
          ],
        },
      ],
    },
    { databaseEngine: dialect, ...(fresh && { freshDatabase: true }) }
  )
  const mia = {
    email: 'mia@social.example',
    password: 'DeletePassword123!',
    name: 'Mia Social',
  }
  const noah = {
    email: 'noah@social.example',
    password: 'DeletePassword123!',
    name: 'Noah Social',
  }
  const { user: miaUser } = await createAuthenticatedMember(mia)
  const { user: noahUser } = await createAuthenticatedMember(noah)
  expect(
    (
      await request.post('/api/tables/channels/records', {
        data: { fields: { name: 'atelier' } },
      })
    ).status()
  ).toBe(201)
  expect(
    (
      await request.post('/api/tables/messages/records', {
        data: { fields: { body: 'Oak boards arrive Monday.', channel: 1 } },
      })
    ).status()
  ).toBe(201)

  // AND: each of them was mentioned, read #atelier, chose a preference and visited
  for (const [person, mentioned] of [
    [noah, miaUser.id],
    [mia, noahUser.id],
  ] as const) {
    await signIn(person)
    const comment = await request.post('/api/tables/channels/records/1/comments', {
      data: { content: `@[${mentioned}] see the delivery note.`, mentions: [mentioned] },
    })
    expect(comment.status()).toBe(201)
  }
  // A comment answers before its automation runs, and each notification is
  // written on the channels its recipient chose WHEN the run reaches it: a run
  // still going once she turns in-app off below would write her none.
  await settleRunsOf(executeQuery, dialect, 'notify-mentions', 2)
  await page.goto('/')
  for (const person of [mia, noah]) {
    await signIn(person)
    expect((await request.post('/api/tables/channels/records/1/read')).status()).toBe(200)
    expect(
      (
        await request.put('/api/notifications/preferences', {
          data: { preferences: [{ kind: 'mention', channels: { inApp: false } }] },
        })
      ).status()
    ).toBe(200)
    const visit = await browser.newContext({ baseURL: new URL(page.url()).origin })
    await visit.request.post('/api/auth/sign-in/email', {
      data: { email: person.email, password: person.password, rememberMe: false },
    })
    // Her last-seen time is written when her realtime connection closes, so
    // the visit is closed only once the server has opened that connection
    // and said so: a page closed after its load but before its socket was
    // accepted leaves no connection to close and no last-seen row, ever
    const visitPage = await visit.newPage()
    const connected = visitPage
      .waitForEvent('websocket', (socket) => socket.url().includes('/api/realtime/connection'))
      .then((socket) =>
        socket.waitForEvent('framereceived', (frame) =>
          String(frame.payload).includes('"connection-status"')
        )
      )
    await visitPage.goto('/')
    await connected
    await visit.close()
  }
  const rowsOf = async (userId: string) => {
    const counted = await executeQuery(
      `SELECT
         (SELECT count(*) FROM ${s.sys('read_state')} WHERE user_id = ${lit(userId)}) AS read_state,
         (SELECT count(*) FROM ${s.sys('user_presence')} WHERE user_id = ${lit(userId)}) AS presence,
         (SELECT count(*) FROM ${s.sys('notifications')} WHERE recipient_id = ${lit(userId)}) AS notifications,
         (SELECT count(*) FROM ${s.sys('notification_preferences')} WHERE user_id = ${lit(userId)}) AS preferences`
    )
    const row = counted.rows[0] ?? {}
    return {
      readState: count(row['read_state']),
      presence: count(row['presence']),
      notifications: count(row['notifications']),
      preferences: count(row['preferences']),
    }
  }
  // Control: both of them really have a row in each store before erasure.
  // The last-seen row is written after the socket closes, so it is waited
  // for for each of them — Noah's, the last visit, as much as Mia's
  for (const person of [miaUser, noahUser])
    await expect
      .poll(() => rowsOf(person.id), { timeout: 15_000 })
      .toEqual({
        readState: 1,
        presence: 1,
        notifications: 1,
        preferences: 1,
      })

  // WHEN: Mia's account is erased
  await signIn(mia)
  expect(
    (
      await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
    ).status()
  ).toBe(202)
  await executeQuery(
    `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(miaUser.id)}`
  )
  expect(
    (await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })).status()
  ).toBe(200)

  return { rowsOf, miaId: miaUser.id, noahId: noahUser.id }
}

/**
 * A front desk (`-035` … `-040`): notes people write; cases an admin files,
 * assigns, watches, edits and trashes, each case naming the people who acted
 * on it; follow-ups copying a case's assignee, last editor and remover through
 * lookups; briefs people write, and replies an admin attaches to a brief with
 * `onDelete: 'cascade'`. Three automations read them with the engine's
 * authority: a record trigger capturing each new note (copying it, then
 * failing with it), two webhooks reading a case and a reply, and one asking
 * an assistant agent about a note. Cases are scoped per person, so grants
 * (`system.user_access`) exist.
 */
const frontDeskApp = {
  name: 'front-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    scopeTables: ['cases'],
    roles: [{ name: 'collaborator', description: 'Works the cases granted to them', level: 20 }],
  },
  agents: [
    {
      name: 'note-assistant',
      role: 'admin',
      systemPrompt: 'You summarise front-desk notes.',
      tools: { tables: ['notes'], actions: ['record.read'] },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'body', type: 'single-line-text' as const },
        { id: 2, name: 'created_by', type: 'created-by' as const },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'cases',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'assignee', type: 'user' as const },
        // One person: these seeds write the column by hand as a single id. A
        // field holding several people is a list, and its erasure is
        // API-ACCOUNT-DELETE-047's, through the records API.
        { id: 3, name: 'watcher', type: 'user' as const },
        { id: 4, name: 'last_editor', type: 'updated-by' as const },
        { id: 5, name: 'removed_by', type: 'deleted-by' as const },
        { id: 6, name: 'created_by', type: 'created-by' as const },
        { id: 7, name: 'assignee_code', type: 'formula' as const, formula: 'UPPER(assignee)' },
        { id: 8, name: 'deleted_at', type: 'deleted-at' as const },
      ],
    },
    {
      id: 3,
      name: 'follow_ups',
      fields: [
        { id: 1, name: 'note', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'filed_case',
          type: 'relationship' as const,
          relatedTable: 'cases',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'case_assignee',
          type: 'lookup' as const,
          relationshipField: 'filed_case',
          relatedField: 'assignee',
        },
        {
          id: 4,
          name: 'case_editor',
          type: 'lookup' as const,
          relationshipField: 'filed_case',
          relatedField: 'last_editor',
        },
      ],
    },
    {
      id: 4,
      name: 'briefs',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text' as const },
        { id: 2, name: 'created_by', type: 'created-by' as const },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
    {
      id: 5,
      name: 'brief_replies',
      fields: [
        { id: 1, name: 'reply', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'brief',
          type: 'relationship' as const,
          relatedTable: 'briefs',
          relationType: 'many-to-one' as const,
          onDelete: 'cascade',
        },
        { id: 3, name: 'created_by', type: 'created-by' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'note-intake',
      trigger: { type: 'record' as const, table: 'notes', events: ['create' as const] },
      actions: [
        {
          name: 'echo',
          type: 'data' as const,
          operator: 'set' as const,
          props: { value: '{{trigger.data.record.body}}' },
        },
        {
          name: 'refuse',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            inputData: { body: '{{trigger.data.record.body}}' },
            code: 'async function execute(context: CodeContext) { throw new Error("refused " + context.inputData.body) }',
          },
        },
      ],
    },
    {
      name: 'read-case',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readCase',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'cases', id: '{{trigger.data.id}}' },
        },
      ],
    },
    {
      name: 'read-reply',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readReply',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'brief_replies', id: '{{trigger.data.id}}' },
        },
      ],
    },
    {
      name: 'summarise-note',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'summarise',
          type: 'ai' as const,
          operator: 'agent' as const,
          props: { agent: 'note-assistant', task: 'Summarise note {{trigger.data.id}}' },
        },
      ],
    },
  ],
}

/**
 * A note lookup an automation calls, keeping `history` once it ends: it reads
 * the note it is handed by id and returns its body to its caller (-063).
 */
const noteLookup = (name: string, history: 'minimal' | 'none') => ({
  name,
  trigger: { type: 'automation-call' as const, history },
  actions: [
    {
      name: 'readNote',
      type: 'record' as const,
      operator: 'read' as const,
      props: { table: 'notes', id: '{{trigger.input.id}}' },
    },
    {
      name: 'handBack',
      type: 'automation' as const,
      operator: 'return' as const,
      props: { data: { body: '{{readNote.record.body}}' } },
    },
  ],
})

/** A quoting automation, keeping full history, that waits for `lookup` and keeps what it returned. */
const noteQuote = (name: string, lookup: string) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'lookUp',
      type: 'automation' as const,
      operator: 'call' as const,
      props: { name: lookup, mode: 'sync' as const, inputData: { id: '{{trigger.data.id}}' } },
    },
  ],
})

/** The front desk with quoting automations calling a minimal and a none note lookup (-063). */
const relayDeskApp = {
  ...frontDeskApp,
  automations: [
    ...frontDeskApp.automations,
    noteLookup('lookup-note-minimal', 'minimal'),
    noteLookup('lookup-note-none', 'none'),
    noteQuote('quote-note-minimal', 'lookup-note-minimal'),
    noteQuote('quote-note-none', 'lookup-note-none'),
  ],
}

/** The front desk's public origin: a request there is answered by the app itself, in process. */
const DESK_ORIGIN = 'http://localhost:4917'

/** The front desk's origin declared, with the outbound guard on (-065, -067). */
const DESK_SELF_CALL_ENV = { BASE_URL: DESK_ORIGIN, SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } as const

/** A step reading the note it is handed by id from the webhook's body. */
const readNoteStep = {
  name: 'readNote',
  type: 'record' as const,
  operator: 'read' as const,
  props: { table: 'notes', id: '{{trigger.data.id}}' },
}

/** A step keeping `value` in its output. */
const keepStep = (value: string) => ({
  name: 'keep',
  type: 'data' as const,
  operator: 'set' as const,
  props: { value },
})

/** A webhook that reads the note it is handed and gives it to the app's own webhook `inbox`. */
const notePoster = (name: string, inbox: string) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    readNoteStep,
    {
      name: 'postIt',
      type: 'http' as const,
      operator: 'post' as const,
      props: {
        url: `${DESK_ORIGIN}/api/automations/${inbox}/webhook`,
        body: { body: '{{readNote.record.body}}' },
        timeout: 10_000,
      },
    },
  ],
})

/** A webhook that answers its caller with the note it is handed, keeping `history`. */
const noteAnswer = (name: string, history?: 'minimal') => ({
  name,
  trigger: {
    type: 'webhook' as const,
    method: 'POST' as const,
    ...(history === undefined ? {} : { history }),
  },
  actions: [
    readNoteStep,
    {
      name: 'answer',
      type: 'webhook' as const,
      operator: 'response' as const,
      props: { status: 200, body: { body: '{{readNote.record.body}}' } },
    },
  ],
})

/** A webhook that asks the app's own webhook `answerer` for a note and keeps its answer. */
const noteAsker = (name: string, answerer: string) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'ask',
      type: 'http' as const,
      operator: 'post' as const,
      props: {
        url: `${DESK_ORIGIN}/api/automations/${answerer}/webhook`,
        body: { id: '{{trigger.data.id}}' },
        timeout: 10_000,
      },
    },
  ],
})

/** A day's wait: a run reaching it parks until the resume sweep finds it due (-068, -070). */
const waitADayStep = {
  name: 'waitADay',
  type: 'delay' as const,
  operator: 'wait' as const,
  props: { duration: '24h' },
}

/** A step failing with an error that quotes the note `readNote` read (-068, -072). */
const refuseNoteStep = {
  name: 'refuse',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    inputData: { body: '{{readNote.record.body}}' },
    code: 'async function execute(context: CodeContext) { throw new Error("refused " + context.inputData.body) }',
  },
}

/** A call that does not wait, handing `file-note` the body `readNote` read (-070). */
const fileNoteLaterStep = {
  name: 'fileLater',
  type: 'automation' as const,
  operator: 'call' as const,
  props: {
    name: 'file-note',
    mode: 'async' as const,
    inputData: { body: '{{readNote.record.body}}' },
  },
}

/** A request to the app's own manual-trigger endpoint of `target`, under the key it is handed (-071). */
const byHandRequest = (name: string, target: string, body: Readonly<Record<string, string>>) => ({
  name,
  type: 'http' as const,
  operator: 'post' as const,
  props: {
    url: `${DESK_ORIGIN}/api/automations/${target}/trigger`,
    headers: { 'x-api-key': '{{trigger.data.key}}' },
    body,
    timeout: 10_000,
  },
})

/** A request to the app's own page-button endpoint of `target`, under the key it is handed (-073). */
const byPressRequest = (
  name: string,
  target: string,
  inputData: Readonly<Record<string, string>>
) => ({
  name,
  type: 'http' as const,
  operator: 'post' as const,
  props: {
    url: `${DESK_ORIGIN}/api/automations/${target}/form-action`,
    headers: { 'x-api-key': '{{trigger.data.key}}' },
    body: { inputData },
    timeout: 10_000,
  },
})

/**
 * The runs of the page-button road (-073), placed by buttons on a public page,
 * each request carrying the key it is handed: `ask-note-by-press` keeps the answer of the
 * button endpoint of `note-answer-by-press`, a `minimal` run that reads the
 * note, and `post-note-by-press` hands the note to that endpoint of
 * `note-inbox-by-press`.
 */
const pressRoads = [
  {
    name: 'note-answer-by-press',
    trigger: { type: 'manual' as const, history: 'minimal' as const },
    actions: [
      { ...readNoteStep, props: { table: 'notes', id: '{{trigger.input.id}}' } },
      keepStep('{{readNote.record.body}}'),
    ],
  },
  {
    name: 'ask-note-by-press',
    trigger: { type: 'webhook' as const, method: 'POST' as const },
    actions: [byPressRequest('ask', 'note-answer-by-press', { id: '{{trigger.data.id}}' })],
  },
  {
    name: 'note-inbox-by-press',
    trigger: { type: 'manual' as const },
    actions: [keepStep('{{trigger.input.body}}')],
  },
  {
    name: 'post-note-by-press',
    trigger: { type: 'webhook' as const, method: 'POST' as const },
    actions: [
      readNoteStep,
      byPressRequest('postIt', 'note-inbox-by-press', { body: '{{readNote.record.body}}' }),
    ],
  },
]

/** The public page whose buttons run the page-button roads (-073). */
const pressDeskPage = {
  name: 'press-desk',
  path: '/press-desk',
  meta: { lang: 'en-GB', title: 'Press desk', description: 'Buttons of the front desk' },
  components: [
    {
      type: 'button' as const,
      content: 'Look up a note',
      action: { type: 'automation' as const, name: 'note-answer-by-press' },
    },
    {
      type: 'button' as const,
      content: 'File a note',
      action: { type: 'automation' as const, name: 'note-inbox-by-press' },
    },
  ],
}

/**
 * The runs of amendment 1 (-068 … -072), each shape a road takes:
 * `hold-note` keeps a `minimal` history, reads the note, waits a day and then
 * fails quoting it, and `hold-failure-log` keeps that error; `relay-note`
 * takes the note from `lookup-note-quietly`, a `minimal` lookup it waits for,
 * and hands it to `file-note` without waiting; `wait-then-file` reads the
 * note, waits a day, then hands it to `file-note`, and `loop-wait-then-file`
 * does the same inside each item of a loop; `ask-note-by-hand` keeps the
 * answer of the app's own manual-trigger endpoint of `note-answer-by-hand`,
 * a `minimal` run that reads the note, and `post-note-by-hand` hands the note
 * to that endpoint of `note-inbox-by-hand`; `check-note-quietly` keeps a
 * `minimal` history and fails quoting the note.
 */
const amendedRoads = [
  {
    name: 'hold-note',
    trigger: { type: 'webhook' as const, method: 'POST' as const, history: 'minimal' as const },
    actions: [readNoteStep, waitADayStep, refuseNoteStep],
  },
  {
    name: 'hold-failure-log',
    trigger: { type: 'automation-failure' as const, automations: ['hold-note'] },
    actions: [keepStep('{{trigger.data.body.error}}')],
  },
  noteLookup('lookup-note-quietly', 'minimal'),
  {
    name: 'relay-note',
    trigger: { type: 'webhook' as const, method: 'POST' as const },
    actions: [
      {
        name: 'lookUp',
        type: 'automation' as const,
        operator: 'call' as const,
        props: {
          name: 'lookup-note-quietly',
          mode: 'sync' as const,
          inputData: { id: '{{trigger.data.id}}' },
        },
      },
      {
        name: 'fileLater',
        type: 'automation' as const,
        operator: 'call' as const,
        props: {
          name: 'file-note',
          mode: 'async' as const,
          inputData: { body: '{{lookUp.result.body}}' },
        },
      },
    ],
  },
  {
    name: 'wait-then-file',
    trigger: { type: 'webhook' as const, method: 'POST' as const },
    actions: [readNoteStep, waitADayStep, fileNoteLaterStep],
  },
  {
    name: 'loop-wait-then-file',
    trigger: { type: 'webhook' as const, method: 'POST' as const },
    actions: [
      {
        name: 'eachNote',
        type: 'loop' as const,
        operator: 'each' as const,
        props: {
          items: '{{trigger.data.notes}}',
          actions: [
            { ...readNoteStep, props: { table: 'notes', id: '{{loop.item.id}}' } },
            waitADayStep,
            fileNoteLaterStep,
          ],
        },
      },
    ],
  },
  {
    name: 'note-answer-by-hand',
    trigger: { type: 'manual' as const, requiredRole: 'admin', history: 'minimal' as const },
    actions: [
      { ...readNoteStep, props: { table: 'notes', id: '{{trigger.input.id}}' } },
      keepStep('{{readNote.record.body}}'),
    ],
  },
  {
    name: 'ask-note-by-hand',
    trigger: { type: 'webhook' as const, method: 'POST' as const },
    actions: [byHandRequest('ask', 'note-answer-by-hand', { id: '{{trigger.data.id}}' })],
  },
  {
    name: 'note-inbox-by-hand',
    trigger: { type: 'manual' as const, requiredRole: 'admin' },
    actions: [keepStep('{{trigger.input.body}}')],
  },
  {
    name: 'post-note-by-hand',
    trigger: { type: 'webhook' as const, method: 'POST' as const },
    actions: [
      readNoteStep,
      byHandRequest('postIt', 'note-inbox-by-hand', { body: '{{readNote.record.body}}' }),
    ],
  },
  {
    name: 'check-note-quietly',
    trigger: { type: 'webhook' as const, method: 'POST' as const, history: 'minimal' as const },
    actions: [readNoteStep, refuseNoteStep],
  },
]

/**
 * The front desk whose runs hand what they read to other runs (-065 … -067):
 * `forward-note` reads a note and hands its body to `file-note` by a call that
 * waits and by one that does not; `forward-note-quietly` does the same keeping
 * a `minimal` history; `post-note` hands it to the app's own `note-inbox`
 * webhook; `intake-failure-log` keeps the error of each failed `note-intake`;
 * `ask-note` and `ask-note-quietly` keep the answer of the app's own webhook
 * that reads the note, the second one keeping a `minimal` history.
 * With the runs of amendment 1 (-068 … -072, {@link amendedRoads}), and API
 * keys on, so a run can reach the app's own manual-trigger endpoint; and the
 * page-button roads (-073, {@link pressRoads}) with the page placing them.
 */
const chainDeskApp = {
  ...frontDeskApp,
  auth: { ...frontDeskApp.auth, apiKeys: true },
  pages: [pressDeskPage],
  automations: [
    ...frontDeskApp.automations,
    ...amendedRoads,
    ...pressRoads,
    {
      name: 'file-note',
      trigger: { type: 'automation-call' as const },
      actions: [keepStep('{{trigger.input.body}}')],
    },
    {
      name: 'forward-note',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        readNoteStep,
        {
          name: 'fileNow',
          type: 'automation' as const,
          operator: 'call' as const,
          props: {
            name: 'file-note',
            mode: 'sync' as const,
            inputData: { body: '{{readNote.record.body}}' },
          },
        },
        {
          name: 'fileLater',
          type: 'automation' as const,
          operator: 'call' as const,
          props: {
            name: 'file-note',
            mode: 'async' as const,
            inputData: { body: '{{readNote.record.body}}' },
          },
        },
      ],
    },
    {
      name: 'forward-note-quietly',
      trigger: { type: 'webhook' as const, method: 'POST' as const, history: 'minimal' as const },
      actions: [
        readNoteStep,
        {
          name: 'fileNow',
          type: 'automation' as const,
          operator: 'call' as const,
          props: {
            name: 'file-note',
            mode: 'sync' as const,
            inputData: { body: '{{readNote.record.body}}' },
          },
        },
      ],
    },
    {
      name: 'note-inbox',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [keepStep('{{trigger.data.body}}')],
    },
    notePoster('post-note', 'note-inbox'),
    {
      name: 'intake-failure-log',
      trigger: { type: 'automation-failure' as const, automations: ['note-intake'] },
      actions: [keepStep('{{trigger.data.body.error}}')],
    },
    noteAnswer('note-answer'),
    noteAnswer('note-answer-quietly', 'minimal'),
    noteAsker('ask-note', 'note-answer'),
    noteAsker('ask-note-quietly', 'note-answer-quietly'),
  ],
}

/** Boot the chain desk on `dialect`, and file Mia's note 1 and Inès's note 2. */
const bootChainDesk = async (input: {
  readonly request: APIRequestContext
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly createAuthenticatedAdmin: ServerFixtures['createAuthenticatedAdmin']
  readonly createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
  readonly executeQuery: ExecuteQueryFn
  readonly signIn: ServerFixtures['signIn']
  readonly dialect: DatabaseDialect
}): Promise<{ readonly miaId: string }> => {
  await input.startServerWithSchema(chainDeskApp as never, {
    databaseEngine: input.dialect,
    env: DESK_SELF_CALL_ENV,
  })
  const { miaId } = await deskPeople(input)
  const miasNote = await input.request.post('/api/tables/notes/records', {
    data: { fields: { body: 'Reachable on 07700 900461' } },
  })
  expect(miasNote.status()).toBe(201)
  await input.signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
  const inesNote = await input.request.post('/api/tables/notes/records', {
    data: { fields: { body: 'Front door code changed' } },
  })
  expect(inesNote.status()).toBe(201)
  await settleNoteIntake(input.executeQuery, input.dialect, 2)
  return { miaId }
}

/**
 * The ended runs of the named automations, split by whose note they hold —
 * Mia's (`07700`) or Inès's (`Front door`) — once `count` of them have ended.
 */
const runsHoldingNotes = async (
  request: APIRequestContext,
  names: readonly string[],
  count: number
): Promise<{ readonly mias: readonly DeskRun[]; readonly ines: readonly DeskRun[] }> => {
  const listed = async () =>
    (
      await Promise.all(
        names.map(
          async (name) =>
            (
              (await (
                await request.get(`/api/automations/runs?automationName=${name}`)
              ).json()) as { runs: ReadonlyArray<{ id: string; status: string }> }
            ).runs
        )
      )
    ).flat()
  await expect
    .poll(
      async () =>
        (await listed()).filter((run) => run.status === 'completed' || run.status === 'failed')
          .length
    )
    .toBe(count)
  const runs = await Promise.all((await listed()).map((run) => deskRun(request, run.id)))
  return {
    mias: runs.filter((run) => JSON.stringify(run).includes('07700 900461')),
    ines: runs.filter((run) => JSON.stringify(run).includes('Front door code changed')),
  }
}

/** The people of the front desk: Inès, its admin; Omar, a member; Mia, who will be erased. */
const deskPeople = async (fixtures: {
  readonly createAuthenticatedAdmin: ServerFixtures['createAuthenticatedAdmin']
  readonly createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
}) => {
  const ines = await fixtures.createAuthenticatedAdmin({
    email: 'ines@desk.example',
    password: 'DeletePassword123!',
    name: 'Ines Duval',
  })
  const omar = await fixtures.createAuthenticatedUser({
    email: 'omar@desk.example',
    password: 'DeletePassword123!',
    name: 'Omar Said',
  })
  const mia = await fixtures.createAuthenticatedUser({
    email: 'mia@desk.example',
    password: 'DeletePassword123!',
    name: 'Mia Keller',
  })
  return { inesId: ines.user.id, omarId: omar.user.id, miaId: mia.user.id }
}

/** One run as the records of `system.automation_runs` read through the runs API. */
type DeskRun = {
  readonly id: string
  readonly status: string
  readonly error: string | null
  readonly durationMs: number | null
  readonly triggerData?: unknown
  readonly valuesErasedAt?: string | null
  readonly steps: ReadonlyArray<{
    readonly name: string
    readonly status: string
    readonly output?: unknown
    readonly error: string | null
    readonly logs?: unknown
  }>
}

/** A run's detail as the signed-in admin reads it. */
const deskRun = async (request: APIRequestContext, runId: string): Promise<DeskRun> => {
  const response = await request.get(`/api/automations/runs/${runId}`)
  expect(response.status()).toBe(200)
  return (await response.json()) as DeskRun
}

/** Start the webhook `name` for the record `id`, returning its run id. */
const runWebhook = async (request: APIRequestContext, name: string, id: number) => {
  const started = (await (
    await request.post(`/api/automations/${name}/webhook`, { data: { id } })
  ).json()) as { readonly id?: string; readonly runId?: string }
  const runId = (started.id ?? started.runId) as string
  expect(runId).toBeTruthy()
  return runId
}

/** Start the webhook `name` with the body `data`, once it has answered. */
const postWebhook = async (
  request: APIRequestContext,
  name: string,
  data: Readonly<Record<string, unknown>>
) => {
  const response = await request.post(`/api/automations/${name}/webhook`, { data })
  expect(response.status()).toBe(200)
}

/**
 * Make every run parked on a wait due, a day early, and run the resume sweep:
 * a day cannot pass in a test, so the stored instant is moved into the past.
 */
const resumeParkedRuns = async (input: {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly dialect: DatabaseDialect
}) => {
  const s = sqlFor(input.dialect)
  await input.executeQuery(
    `UPDATE ${s.sys('automation_runs')} SET resume_at = ${s.pastErasure} WHERE status = 'waiting-delay'`
  )
  const resumed = await input.request.post('/api/internal/automations/resume-delayed-runs', {
    headers: purgeTriggerHeaders,
  })
  expect(resumed.status()).toBe(200)
}

/**
 * A scrubbed run: every value it captured or produced is gone — its trigger
 * data, each step's output, error and logs, its own error — while its steps,
 * their statuses and its timings stay, and it is marked as erased.
 */
const expectScrubbed = (run: DeskRun, before: DeskRun) => {
  expect(run.valuesErasedAt).toEqual(expect.any(String))
  expect(run.triggerData ?? null).toBeNull()
  expect(run.error ?? null).toBeNull()
  expect(run.status).toBe(before.status)
  expect(run.durationMs).toBe(before.durationMs)
  expect(run.steps.map((step) => [step.name, step.status])).toEqual(
    before.steps.map((step) => [step.name, step.status])
  )
  for (const step of run.steps) {
    expect(step.output ?? null).toBeNull()
    expect(step.error ?? null).toBeNull()
    expect(step).not.toHaveProperty('logs')
  }
}

/** A run erasure left as it was, unmarked. */
const expectUntouched = (run: DeskRun, before: DeskRun) => {
  expect(run.valuesErasedAt ?? null).toBeNull()
  expect(run.triggerData).toEqual(before.triggerData)
  expect(run.steps).toEqual(before.steps)
}

/**
 * Mia schedules her erasure, the grace window is collapsed and the sweep runs;
 * Inès signs back in to read what is left.
 */
const eraseMia = async (input: {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly signIn: ServerFixtures['signIn']
  readonly dialect: DatabaseDialect
  readonly miaId: string
}) => {
  const s = sqlFor(input.dialect)
  await input.signIn({ email: 'mia@desk.example', password: 'DeletePassword123!' })
  const scheduled = await input.request.post('/api/account/delete', {
    headers: { 'Content-Type': 'application/json' },
    data: { confirm: true },
  })
  expect(scheduled.status()).toBe(202)
  await input.executeQuery(
    `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(input.miaId)}`
  )
  const purged = await input.request.post('/api/account/purge-due', {
    headers: purgeTriggerHeaders,
  })
  expect(purged.status()).toBe(200)
  const left = await input.executeQuery(
    `SELECT id FROM ${s.auth('user')} WHERE id = ${lit(input.miaId)}`
  )
  expect(left.rows).toHaveLength(0)
  await input.signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
}

/** The cases of the front desk, filed by Inès; each test seeds the ones it reads. */
const fileCase = (input: {
  readonly id: number
  readonly title: string
  readonly inesId: string
  readonly assignee?: string
  readonly watcher?: string
  readonly lastEditor?: string
  readonly removedBy?: string
}) =>
  `INSERT INTO cases (id, title, assignee, watcher, last_editor, removed_by, deleted_at, created_by)
   VALUES (${input.id}, ${lit(input.title)},
           ${input.assignee === undefined ? 'NULL' : lit(input.assignee)},
           ${input.watcher === undefined ? 'NULL' : lit(input.watcher)},
           ${input.lastEditor === undefined ? 'NULL' : lit(input.lastEditor)},
           ${input.removedBy === undefined ? 'NULL' : lit(input.removedBy)},
           ${input.removedBy === undefined ? 'NULL' : lit('2026-10-03T09:00:00.000Z')},
           ${lit(input.inesId)})`

/**
 * The duty rota of the front desk (`-047`): each shift lists the people on it
 * in a `user` field holding several, beside the one person who leads it. Inès
 * files every shift, so none of them is Mia's own record.
 */
const rotaApp = {
  name: 'front-desk-rota',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'shifts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'crew', type: 'user' as const, allowMultiple: true },
        { id: 3, name: 'lead', type: 'user' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
}

/**
 * API-ACCOUNT-DELETE-047 — erasure takes the erased person out of every list
 * of people naming her, by a hard edit of the stored list: the others stay, in
 * their order; a list that named only her names no one; a list without her is
 * untouched.
 */
const expectErasedFromEveryCrew = async (input: {
  readonly request: APIRequestContext
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly createAuthenticatedAdmin: ServerFixtures['createAuthenticatedAdmin']
  readonly createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
  readonly executeQuery: ExecuteQueryFn
  readonly signIn: ServerFixtures['signIn']
  readonly dialect: DatabaseDialect
}) => {
  // GIVEN: the rota; Inès files three shifts — the night watch crewed by
  // Omar, Mia and herself, the dock inspection by Mia alone and led by her,
  // and the crane service by Omar alone
  await input.startServerWithSchema(rotaApp, { databaseEngine: input.dialect })
  const { inesId, omarId, miaId } = await deskPeople(input)
  await input.signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
  const file = async (fields: Record<string, unknown>) => {
    const filed = await input.request.post('/api/tables/shifts/records', { data: { fields } })
    expect(filed.status(), JSON.stringify(fields)).toBe(201)
    return String(((await filed.json()) as { id: string | number }).id)
  }
  const nightWatch = await file({ title: 'Night watch', crew: [omarId, miaId, inesId] })
  const dockInspection = await file({ title: 'Dock inspection', crew: [miaId], lead: miaId })
  const craneService = await file({ title: 'Crane service', crew: [omarId] })
  const crewOf = async (id: string) =>
    (
      (await (await input.request.get(`/api/tables/shifts/records/${id}`)).json()) as {
        fields: { crew?: unknown; lead?: unknown }
      }
    ).fields

  // AND (control): the night watch names Mia among its crew
  expect((await crewOf(nightWatch)).crew).toEqual([omarId, miaId, inesId])

  // WHEN: Mia's account is erased
  await eraseMia({ ...input, miaId })

  // THEN: the night watch keeps Omar and Inès, in their order
  expect((await crewOf(nightWatch)).crew).toEqual([omarId, inesId])

  // AND: the dock inspection, crewed and led by Mia alone, names no one
  const dock = await crewOf(dockInspection)
  expect(dock.crew ?? []).toEqual([])
  expect(dock.lead ?? null).toBeNull()

  // AND: the crane service, which never named her, is untouched
  expect((await crewOf(craneService)).crew).toEqual([omarId])

  // AND: her id is gone from the stored lists themselves, not only from what
  // the API answers — the edit is a hard one
  const stored = await input.executeQuery('SELECT crew FROM shifts')
  expect(stored.rows).toHaveLength(3)
  expect(JSON.stringify(stored.rows)).not.toContain(miaId)
}

/** A step keeping who started the run, as its author may write it into any step. */
const keepStarterStep = keepStep('Started by {{trigger.user.name}} <{{trigger.user.email}}>')

/** A step failing with an error that names who started the run. */
const refuseStarterStep = {
  name: 'refuse',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    inputData: { who: '{{trigger.user.email}}' },
    code: 'async function execute(context: CodeContext) { throw new Error("no slot for " + context.inputData.who) }',
  },
}

/**
 * The visits of the front desk: Inès files them, anyone signed in may edit
 * them, and no field names who edited one last, so nothing but the run itself
 * names the person whose edit started it (-085 … -088).
 */
const visitsTable = {
  id: 6,
  name: 'visits',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    { id: 2, name: 'created_by', type: 'created-by' as const },
  ],
  permissions: {
    read: 'authenticated' as const,
    create: 'authenticated' as const,
    update: 'authenticated' as const,
  },
}

/** The trigger an edit of a visit fires. */
const visitEdited = { type: 'record' as const, table: 'visits', events: ['update' as const] }

/** A webhook only a signed-in caller runs, keeping `history`. */
const signedInWebhook = (history?: 'minimal') => ({
  type: 'webhook' as const,
  method: 'POST' as const,
  auth: { type: 'session' as const },
  ...(history === undefined ? {} : { history }),
})

/** A step handing who started the run to `file-starter`, a run of its own. */
const handStarterStep = {
  name: 'handOver',
  type: 'automation' as const,
  operator: 'call' as const,
  props: {
    name: 'file-starter',
    mode: 'sync' as const,
    inputData: { who: '{{trigger.user.name}} <{{trigger.user.email}}>' },
  },
}

/**
 * The front desk whose runs know who started them (-085, -087, -088): a webhook
 * called signed in, a public webhook called with a person's API key, an edit
 * of a visit, whose run fails naming her, and a form sent signed in.
 * `announce-call` and `announce-call-quietly`, which keeps a `minimal`
 * history, hand her name to `file-starter`, and `visit-failure-log` keeps the
 * error of each failed `visit-edited`.
 */
const startedDeskApp = {
  ...frontDeskApp,
  auth: { ...frontDeskApp.auth, apiKeys: true },
  tables: [...frontDeskApp.tables, visitsTable],
  forms: [
    {
      id: 1,
      name: 'desk-feedback',
      title: 'Tell the front desk how it went',
      submitTo: { storeSubmission: true },
      fields: [
        {
          kind: 'standalone' as const,
          name: 'comment',
          inputType: 'long-text' as const,
          required: true,
        },
      ],
    },
  ],
  automations: [
    { name: 'log-call', trigger: signedInWebhook(), actions: [keepStarterStep] },
    {
      name: 'log-key-call',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [keepStarterStep],
    },
    { name: 'visit-edited', trigger: visitEdited, actions: [keepStarterStep, refuseStarterStep] },
    {
      name: 'feedback-received',
      trigger: { type: 'form' as const, form: 'desk-feedback' },
      actions: [keepStarterStep],
    },
    { name: 'announce-call', trigger: signedInWebhook(), actions: [handStarterStep] },
    {
      name: 'announce-call-quietly',
      trigger: signedInWebhook('minimal'),
      actions: [handStarterStep],
    },
    {
      name: 'file-starter',
      trigger: { type: 'automation-call' as const },
      actions: [keepStep('{{trigger.input.who}}')],
    },
    {
      name: 'visit-failure-log',
      trigger: { type: 'automation-failure' as const, automations: ['visit-edited'] },
      actions: [keepStep('{{trigger.data.body.error}}')],
    },
  ],
}

/** A step filing a follow-up addressed to who started the run. */
const followUpStarterStep = {
  name: 'logFollowUp',
  type: 'record' as const,
  operator: 'create' as const,
  props: { table: 'follow_ups', data: { note: 'Thank {{trigger.user.name}}' } },
}

/**
 * The front desk that thanks whoever edited a visit (-086): `thank-tomorrow`
 * after a day's wait, `thank-once-approved` once an admin agrees.
 */
const thankingDeskApp = {
  ...frontDeskApp,
  tables: [...frontDeskApp.tables, visitsTable],
  automations: [
    { name: 'thank-tomorrow', trigger: visitEdited, actions: [waitADayStep, followUpStarterStep] },
    {
      name: 'thank-once-approved',
      trigger: visitEdited,
      actions: [
        {
          name: 'askSignOff',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins' as const,
            message: 'Thank {{trigger.user.name}} for the visit?',
          },
        },
        followUpStarterStep,
      ],
    },
  ],
}

/** The fixtures the runs a person started are staged with (-085 … -088). */
type StartedDeskFixtures = {
  readonly request: APIRequestContext
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly createAuthenticatedAdmin: ServerFixtures['createAuthenticatedAdmin']
  readonly createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
  readonly signIn: ServerFixtures['signIn']
  readonly dialect: DatabaseDialect
}

/** Boot `app`; Inès files visit 1 and visit 2, which Mia and Omar will each edit. */
const bootVisitDesk = async (input: StartedDeskFixtures, app: unknown) => {
  await input.startServerWithSchema(app as never, { databaseEngine: input.dialect })
  const people = await deskPeople(input)
  await input.signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
  for (const title of ['Boiler check', 'Lift inspection']) {
    const filed = await input.request.post('/api/tables/visits/records', {
      data: { fields: { title } },
    })
    expect(filed.status()).toBe(201)
  }
  return people
}

/** The signed-in person edits visit `id`. */
const editVisit = async (request: APIRequestContext, id: number, title: string) => {
  const edited = await request.patch(`/api/tables/visits/records/${id}`, {
    data: { fields: { title } },
  })
  expect(edited.status()).toBe(200)
}

/**
 * The signed-in person starts a run through each of the four doors that keep
 * who she is: a webhook called signed in, one called with her API key, an edit
 * of visit `visit` and a form.
 */
const startThroughEachDoor = async (request: APIRequestContext, visit: number) => {
  await postWebhook(request, 'log-call', { topic: 'Parking' })
  const minted = await request.post('/api/auth/api-key/create', {
    data: { name: 'desk phone' },
  })
  expect(minted.status()).toBe(200)
  const { key } = (await minted.json()) as { readonly key: string }
  const phone = await playwrightRequest.newContext({
    baseURL: new URL(minted.url()).origin,
  })
  const called = await phone.post('/api/automations/log-key-call/webhook', {
    headers: { 'x-api-key': key },
    data: { topic: 'Parking' },
  })
  expect(called.status()).toBe(200)
  await phone.dispose()
  await editVisit(request, visit, `Visit ${visit} moved to Friday`)
  const sent = await request.post('/api/forms/desk-feedback/submissions', {
    data: { comment: 'Quick and friendly.' },
  })
  expect(sent.status()).toBe(201)
}

/** The runs of the named automations in one of `statuses`, once `count` of them are there. */
const settledRuns = async (
  request: APIRequestContext,
  names: readonly string[],
  count: number,
  statuses: readonly string[] = ['completed', 'failed']
): Promise<readonly DeskRun[]> => {
  const settled = async () => {
    const lists = await Promise.all(
      names.map(async (name) => {
        const listed = await request.get(`/api/automations/runs?automationName=${name}`)
        return ((await listed.json()) as { runs: ReadonlyArray<{ id: string; status: string }> })
          .runs
      })
    )
    return lists.flat().filter((run) => statuses.includes(run.status))
  }
  await expect.poll(async () => (await settled()).length).toBe(count)
  return Promise.all((await settled()).map((run) => deskRun(request, run.id)))
}

/** Those runs split by who they name, Mia or Omar, by address or by name. */
const runsNaming = async (
  ...asked: Parameters<typeof settledRuns>
): Promise<{ readonly mias: readonly DeskRun[]; readonly omars: readonly DeskRun[] }> => {
  const runs = await settledRuns(...asked)
  return {
    mias: runs.filter((run) => JSON.stringify(run).includes('Mia Keller')),
    omars: runs.filter((run) => JSON.stringify(run).includes('Omar Said')),
  }
}

/** Nothing the run history stores names Mia: not her account id, her address or her name. */
const expectHistoryForgets = async (
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  miaId: string
) => {
  const s = sqlFor(dialect)
  const runs = await executeQuery(`SELECT * FROM ${s.sys('automation_runs')}`)
  const steps = await executeQuery(`SELECT * FROM ${s.sys('automation_run_steps')}`)
  const requests = await executeQuery(`SELECT * FROM ${s.sys('automation_approval_requests')}`)
  const searched = await executeQuery(
    `SELECT * FROM ${s.sys('_admin_search_index')} WHERE type = 'run'`
  )
  const stored = JSON.stringify([runs.rows, steps.rows, requests.rows, searched.rows])
  // Control: the rows were read, and still name Omar
  expect(stored).toContain('Omar Said')
  for (const trace of [miaId, 'mia@desk.example', 'Mia Keller']) {
    expect(stored).not.toContain(trace)
  }
}

/** The visits, open to comments, saying who edited one last and who inspects it (-090 … -096). */
const watchedVisitsTable = {
  ...visitsTable,
  fields: [
    ...visitsTable.fields,
    { id: 3, name: 'last_editor', type: 'updated-by' as const },
    { id: 4, name: 'inspector', type: 'user' as const },
  ],
  permissions: { ...visitsTable.permissions, comment: 'authenticated' as const },
}

/** The trigger a comment on a visit fires. */
const visitCommented = { type: 'comment' as const, table: 'visits' }

/** A step keeping who wrote a comment, its text and whom it mentions. */
const keepCommentStep = keepStep(
  '{{trigger.comment.author.name}}: {{trigger.comment.content}} ({{join trigger.mentionedEmails ","}})'
)

/** A step filing a follow-up addressed to a comment's author. */
const answerCommentStep = {
  name: 'logFollowUp',
  type: 'record' as const,
  operator: 'create' as const,
  props: {
    table: 'follow_ups',
    data: { note: 'Answer {{trigger.comment.author.name}}: {{trigger.comment.content}}' },
  },
}

/**
 * The front desk whose runs name a person other than whoever started them
 * (-090 … -092): a comment's author and the people it mentions, a new
 * account, and who edited or inspected a visit before a change.
 */
const watchedDeskApp = {
  ...frontDeskApp,
  tables: [...frontDeskApp.tables, watchedVisitsTable],
  automations: [
    { name: 'comment-posted', trigger: visitCommented, actions: [keepCommentStep] },
    {
      name: 'welcome',
      trigger: { type: 'auth' as const, events: ['signUp' as const] },
      actions: [keepStep('Welcome {{trigger.data.user.name}} <{{trigger.data.user.email}}>')],
    },
    {
      name: 'visit-changed',
      trigger: visitEdited,
      actions: [
        keepStep(
          'Edited before by {{trigger.data.previousRecord.last_editor}}, inspected by {{trigger.data.previousRecord.inspector.name}}'
        ),
      ],
    },
  ],
}

/** What a step writes about a thread: the comment, and who else wrote there. */
const THREAD_LINE = '{{trigger.comment.content}}, to {{join trigger.threadParticipants ", "}}'

/**
 * The front desk that tells a visit's thread about each comment (-097): at once,
 * handing the line to `file-thread`, a run of its own, and again a day later.
 */
const threadDeskApp = {
  ...watchedDeskApp,
  automations: [
    {
      name: 'tell-thread',
      trigger: visitCommented,
      actions: [
        keepStep(THREAD_LINE),
        {
          name: 'handOver',
          type: 'automation' as const,
          operator: 'call' as const,
          props: { name: 'file-thread', mode: 'sync' as const, inputData: { line: THREAD_LINE } },
        },
      ],
    },
    {
      name: 'file-thread',
      trigger: { type: 'automation-call' as const },
      actions: [keepStep('{{trigger.input.line}}')],
    },
    {
      name: 'tell-thread-tomorrow',
      trigger: visitCommented,
      actions: [
        waitADayStep,
        {
          name: 'logFollowUp',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'follow_ups', data: { note: THREAD_LINE } },
        },
      ],
    },
  ],
}

/** The run among `runs` that holds `text`. */
const runHolding = (runs: readonly DeskRun[], text: string): DeskRun =>
  runs.find((run) => JSON.stringify([run.triggerData, run.steps]).includes(text))!

/** Every follow-up filed, by its text, sorted. */
const filedNotes = async (executeQuery: ExecuteQueryFn): Promise<readonly string[]> =>
  (await executeQuery('SELECT note FROM follow_ups')).rows
    .map((row) => String(row['note']))
    .toSorted()

/** The runs among `runs` that hold `text` anywhere. */
const runsHolding = (runs: readonly DeskRun[], text: string): readonly DeskRun[] =>
  runs.filter((run) => JSON.stringify(run).includes(text))

/** Whether a run is of a call about badges. */
const isAboutBadges = (run: DeskRun): boolean => JSON.stringify(run.triggerData).includes('Badges')

/** The addresses a comment's run lists as its thread's participants. */
const participantsOf = (run: DeskRun): readonly string[] =>
  (run.triggerData as { readonly threadParticipants: readonly string[] }).threadParticipants

/**
 * A run that listed Mia in its thread: her address is gone from all of it, and
 * the comment, the other participants, its steps and its timings are there.
 */
const expectLeftWithoutMia = (after: DeskRun, before: DeskRun) => {
  expect(JSON.stringify(after)).not.toContain('mia@desk.example')
  expect(after.valuesErasedAt ?? null).toBeNull()
  expect(after.status).toBe(before.status)
  expect(after.durationMs).toBe(before.durationMs)
  expect(after.steps.map((step) => [step.name, step.status])).toEqual(
    before.steps.map((step) => [step.name, step.status])
  )
}

/** The front desk that answers a comment a day later, and once an admin agrees (-093). */
const answeringDeskApp = {
  ...watchedDeskApp,
  automations: [
    {
      name: 'answer-tomorrow',
      trigger: visitCommented,
      actions: [waitADayStep, answerCommentStep],
    },
    {
      name: 'answer-once-approved',
      trigger: visitCommented,
      actions: [
        {
          name: 'askSignOff',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins' as const,
            message: 'Answer « {{trigger.comment.content}} »?',
          },
        },
        answerCommentStep,
      ],
    },
  ],
}

/** The desk that thanks an editor and answers a comment, each after a wait (-086 with -093). */
const waitingDeskApp = {
  ...watchedDeskApp,
  automations: [...thankingDeskApp.automations, ...answeringDeskApp.automations],
}

/** The desk whose runs name people, or list them in a thread (-090 … -092 with -097). */
const namingDeskApp = {
  ...watchedDeskApp,
  automations: [...watchedDeskApp.automations, ...threadDeskApp.automations],
}

/** The front desk whose run history an earlier release recorded (-094 … -096). */
const historyDeskApp = {
  ...frontDeskApp,
  tables: [...frontDeskApp.tables, visitsTable],
  automations: [
    { name: 'log-call', trigger: signedInWebhook(), actions: [keepStarterStep] },
    { name: 'thank-tomorrow', trigger: visitEdited, actions: [waitADayStep, followUpStarterStep] },
  ],
}

/** The signed-in person comments visit `id`. */
const commentVisit = async (request: APIRequestContext, id: number, body: string) => {
  const posted = await request.post(`/api/tables/visits/records/${id}/comments`, {
    data: { body },
  })
  expect(posted.status()).toBe(201)
}

/** The signed-in person hands visit `id` to `inspector`. */
const assignVisit = async (request: APIRequestContext, id: number, inspector: string) => {
  const assigned = await request.patch(`/api/tables/visits/records/${id}`, {
    data: { fields: { inspector } },
  })
  expect(assigned.status()).toBe(200)
}

/** A stored value written back as SQL: JSON as text, an instant in ISO, `NULL` as `NULL`. */
const stored = (value: unknown): string => {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') return String(value)
  if (value instanceof Date) return lit(value.toISOString())
  return lit(typeof value === 'string' ? value : JSON.stringify(value))
}

/** The columns an erasure empties or ends, by table. */
const ERASED_COLUMNS = {
  automation_runs: [
    'trigger_data',
    'error',
    'status',
    'handed_values',
    'resume_at',
    'resume_cursor',
    'values_erased_at',
  ],
  automation_run_steps: ['input', 'output', 'error', 'logs'],
} as const

/**
 * Read the runs `ids` as stored, and answer how to put them back: a run whose
 * person an earlier release erased still holds every value, and no index says
 * what it read or whom it names.
 */
const recordedRuns = async (
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  ids: readonly string[]
) => {
  const s = sqlFor(dialect)
  const list = ids.map(lit).join(', ')
  const statements = await Promise.all(
    (
      [
        ['automation_runs', 'id'],
        ['automation_run_steps', 'run_id'],
      ] as const
    ).map(async ([table, key]) => {
      const { rows } = await executeQuery(`SELECT * FROM ${s.sys(table)} WHERE ${key} IN (${list})`)
      return rows.map(
        (row) =>
          `UPDATE ${s.sys(table)} SET ${ERASED_COLUMNS[table]
            .map((column) => `${column} = ${stored(row[column])}`)
            .join(', ')} WHERE id = ${lit(String(row['id']))}`
      )
    })
  )
  return async () => {
    for (const statement of statements.flat()) await executeQuery(statement)
    await executeQuery(`DELETE FROM ${s.sys('automation_run_refs')} WHERE run_id IN (${list})`)
  }
}

/** Write a second erasure entry, the one on record for `erased` copied for the account `id`. */
const recordErasureOf = async (
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  erased: string,
  id: string
) => {
  const s = sqlFor(dialect)
  const entries = await executeQuery(
    `SELECT * FROM ${s.sys('audit_log')} WHERE action = 'account.deletion.purged'`
  )
  expect(entries.rows).toHaveLength(1)
  const entry = Object.entries(entries.rows[0]!).map(
    ([column, value]) =>
      [
        column,
        column === 'id' ? lit(crypto.randomUUID()) : stored(value).replaceAll(erased, id),
      ] as const
  )
  await executeQuery(
    `INSERT INTO ${s.sys('audit_log')} (${entry.map(([column]) => column).join(', ')})
     VALUES (${entry.map(([, value]) => value).join(', ')})`
  )
}

/** Run the daily run sweep on demand. */
const sweepRuns = async (request: APIRequestContext) => {
  const swept = await request.post('/api/internal/automations/prune-runs', {
    headers: purgeTriggerHeaders,
  })
  expect(swept.status()).toBe(200)
}

/**
 * Stage a history an earlier release left: Mia and Omar each called the desk
 * and edited a visit, whose run waits a day; Mia's account was erased since,
 * and her two runs still hold what they held. Inès is signed in.
 */
const stageEarlierErasure = async (
  input: StartedDeskFixtures & { readonly executeQuery: ExecuteQueryFn }
) => {
  const { request, signIn, executeQuery, dialect } = input
  const people = await bootVisitDesk(input, historyDeskApp)
  for (const [email, visit] of [
    ['mia@desk.example', 1],
    ['omar@desk.example', 2],
  ] as const) {
    await signIn({ email, password: 'DeletePassword123!' })
    await postWebhook(request, 'log-call', { topic: 'Parking' })
    await editVisit(request, visit, `Visit ${visit} moved to Friday`)
  }
  await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
  const ended = await runsNaming(request, ['log-call'], 2)
  const waiting = await runsNaming(request, ['thank-tomorrow'], 2, ['waiting-delay'])
  const mias = { ended: ended.mias[0]!, waiting: waiting.mias[0]! }
  const omars = { ended: ended.omars[0]!, waiting: waiting.omars[0]! }
  const putBack = await recordedRuns(executeQuery, dialect, [mias.ended.id, mias.waiting.id])
  await eraseMia({ request, executeQuery, signIn, dialect, miaId: people.miaId })
  await putBack()
  // Control: both runs hold her values again, and the second one waits again
  expect((await deskRun(request, mias.ended.id)).triggerData).toEqual(mias.ended.triggerData)
  expect((await deskRun(request, mias.waiting.id)).status).toBe('waiting-delay')
  return { ...people, mias, omars, putBack }
}

/** Both runs of Mia's are emptied, the waiting one cancelled; both of Omar's are as they were. */
const expectEarlierErasureHonoured = async (
  request: APIRequestContext,
  { mias, omars }: Awaited<ReturnType<typeof stageEarlierErasure>>
) => {
  expectScrubbed(await deskRun(request, mias.ended.id), mias.ended)
  const cancelled = await deskRun(request, mias.waiting.id)
  expect(cancelled.status).toBe('cancelled')
  expect(cancelled.valuesErasedAt).toEqual(expect.any(String))
  expect(cancelled.triggerData ?? null).toBeNull()
  expectUntouched(await deskRun(request, omars.ended.id), omars.ended)
  const stillWaiting = await deskRun(request, omars.waiting.id)
  expect(stillWaiting.status).toBe('waiting-delay')
  expectUntouched(stillWaiting, omars.waiting)
}

/**
 * The refund desk (-098): an agent reads the refunds for whoever asks, and every
 * call it makes waits until a colleague approves or rejects it.
 */
const refundDeskApp = {
  name: 'refund-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'refunds',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'integer' as const },
      ],
    },
  ],
  agents: [
    {
      name: 'refund-clerk',
      role: 'member',
      systemPrompt: 'You look up the refunds of a customer.',
      tools: { tables: ['refunds'], actions: ['record.read' as const] },
      approval: { mode: 'all' as const, timeout: 3600 },
    },
  ],
}

/** The signed-in person asks the refund clerk to read the refunds; answers the waiting call's id. */
const askForRefunds = async (request: APIRequestContext): Promise<string> => {
  const asked = await request.post('/api/agents/refund-clerk/execute', {
    data: { action: 'record.read', table: 'refunds' },
  })
  expect(asked.status()).toBe(202)
  return String(((await asked.json()) as { approvalId: string }).approvalId)
}

/** The signed-in person approves or rejects a call the refund clerk holds. */
const decideRefundCall = async (
  request: APIRequestContext,
  approvalId: string,
  decision: 'approve' | 'reject'
) => {
  const decided = await request.post(`/api/agents/refund-clerk/approvals/${approvalId}/${decision}`)
  expect(decided.status()).toBe(200)
}

/** Inès, who administers the refund desk, and Omar, Mia and Léa, its members, each with an account. */
const staffRefundDesk = async ({
  createAuthenticatedAdmin,
  createAuthenticatedUser,
}: Pick<ServerFixtures, 'createAuthenticatedAdmin' | 'createAuthenticatedUser'>) => {
  const password = 'DeletePassword123!'
  const ines = { name: 'Inès Garnier', email: 'ines@desk.example' }
  const omar = { name: 'Omar Haddad', email: 'omar@desk.example' }
  const mia = { name: 'Mia Laurent', email: 'mia@desk.example' }
  const lea = { name: 'Léa Fontaine', email: 'lea@desk.example' }
  const { user: inesAccount } = await createAuthenticatedAdmin({ ...ines, password })
  const { user: miaAccount } = await createAuthenticatedUser({ ...mia, password })
  const { user: leaAccount } = await createAuthenticatedUser({ ...lea, password })
  await createAuthenticatedUser({ ...omar, password })
  return {
    ines: { id: inesAccount.id, ...ines },
    mia: { id: miaAccount.id, ...mia },
    lea: { id: leaAccount.id, ...lea },
    omar,
  }
}

/** The decisions the signed-in person reads in the activity, by call: what was decided, and by whom. */
const decisionsRead = async (request: APIRequestContext) => {
  const response = await request.get('/api/activity')
  expect(response.status()).toBe(200)
  const { entries } = (await response.json()) as {
    entries: readonly { approvalId?: string; action: string; actor: unknown }[]
  }
  return Object.fromEntries(
    entries.flatMap(({ approvalId, action, actor }) =>
      approvalId === undefined ? [] : [[approvalId, { action, actor }]]
    )
  )
}

/**
 * On PostgreSQL two servers can run the same app on one database, and each keeps
 * its own activity. Mia and Inès each approve, on the second one, a call Omar
 * asked for. SQLite has one server, so there is nothing to read.
 */
const decideOnSecondServer = async (
  {
    page,
    request,
    startPeerServer,
    signIn,
  }: Pick<ServerFixtures, 'startPeerServer' | 'signIn'> & {
    readonly page: Page
    readonly request: APIRequestContext
  },
  dialect: DatabaseDialect
) => {
  if (dialect === 'sqlite') return undefined
  const password = 'DeletePassword123!'
  await signIn({ email: 'omar@desk.example', password })
  const byMia = await askForRefunds(request)
  const byInes = await askForRefunds(request)
  const second = await startPeerServer()
  await signIn({ email: 'mia@desk.example', password })
  await decideRefundCall(await second.requestAs(page), byMia, 'approve')
  await signIn({ email: 'ines@desk.example', password })
  await decideRefundCall(await second.requestAs(page), byInes, 'approve')
  return { byMia, byInes, read: async () => decisionsRead(await second.requestAs(page)) }
}

eachDialect(
  'US-ACCOUNT-ERASURE-COVERAGE what erasure reaches in the records and runs of other people',
  (dialect: DatabaseDialect) => {
    // Each run records, ids only, the records it
    // read (`system.automation_run_refs`, written by the shared step-read
    // classifier); erasure scrubs, inside its own transaction, every run
    // that read one of her records — trigger data, step inputs, outputs,
    // errors and logs, the run's error — keeps its steps, statuses and
    // timings, sets `values_erased_at`, and deletes the run's operator-search
    // row.
    test(
      'API-ACCOUNT-DELETE-035: erasure scrubs every value an automation run captured from a record of the erased person, keeps its steps, statuses and timings, marks it erased, and drops it from the operator search',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        const s = sqlFor(dialect)

        // GIVEN: the front desk, Inès its admin, Omar, and Mia
        await startServerWithSchema(frontDeskApp as never, { databaseEngine: dialect })
        const { miaId } = await deskPeople({ createAuthenticatedAdmin, createAuthenticatedUser })

        // AND: Mia writes a note with her phone number, and Inès one of her own;
        // each starts a run that copies the note, then fails naming it
        const miasNote = await request.post('/api/tables/notes/records', {
          data: { fields: { body: 'Reachable on 07700 900461' } },
        })
        expect(miasNote.status()).toBe(201)
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const inesNote = await request.post('/api/tables/notes/records', {
          data: { fields: { body: 'Front door code changed' } },
        })
        expect(inesNote.status()).toBe(201)
        await settleNoteIntake(executeQuery, dialect, 2)
        const runsOfIntake = async () =>
          (
            (await (
              await request.get('/api/automations/runs?automationName=note-intake')
            ).json()) as { runs: ReadonlyArray<{ id: string; triggerData?: unknown }> }
          ).runs
        await expect.poll(async () => (await runsOfIntake()).length).toBe(2)
        const runs = await runsOfIntake()
        const miasRunId = runs.find((run) => JSON.stringify(run).includes('07700'))!.id
        const inesRunId = runs.find((run) => JSON.stringify(run).includes('Front door'))!.id

        // AND: the operator search finds both runs, by the automation they are of
        const runsFound = async () => {
          const searched = await request.get('/api/admin/search?q=intake')
          expect(searched.status()).toBe(200)
          const { groups } = (await searched.json()) as {
            groups: ReadonlyArray<{ type: string; results: ReadonlyArray<{ href: string }> }>
          }
          const found = groups.find((group) => group.type === 'run')?.results ?? []
          return found.map(({ href }) => href.split('/').at(-1)).toSorted()
        }
        const runsIndexed = async () => {
          const indexed = await executeQuery(
            `SELECT entity_id FROM ${s.sys('_admin_search_index')} WHERE type = 'run'`
          )
          return indexed.rows.map((row) => String(row['entity_id'])).toSorted()
        }
        await expect.poll(runsFound).toEqual([miasRunId, inesRunId].toSorted())
        expect(await runsIndexed()).toEqual([miasRunId, inesRunId].toSorted())

        // AND (control): both runs hold what they captured, unmarked
        const miasBefore = await deskRun(request, miasRunId)
        const inesBefore = await deskRun(request, inesRunId)
        expect(JSON.stringify(miasBefore)).toContain('07700 900461')
        expect(miasBefore.error).toBe('refused Reachable on 07700 900461')
        expect(miasBefore.valuesErasedAt ?? null).toBeNull()

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the run that captured her note keeps its steps, statuses and
        // timings, without a single value it captured, and says it was erased
        const miasAfter = await deskRun(request, miasRunId)
        expectScrubbed(miasAfter, miasBefore)
        expect(JSON.stringify(miasAfter)).not.toContain('07700')

        // AND: the operator search no longer holds it, nor finds it, and still finds Inès's
        expect(await runsIndexed()).toEqual([inesRunId])
        expect(await runsFound()).toEqual([inesRunId])

        // AND: the run on Inès's note is left as it was
        expectUntouched(await deskRun(request, inesRunId), inesBefore)
      }
    )

    test(
      'API-ACCOUNT-DELETE-062: erasure scrubs a run that captured a record of the erased person before its table was renamed in the config under the id its author wrote',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk, where Mia writes a note with her phone number
        // and Inès one of her own, each captured by a run of the intake
        await startServerWithSchema(frontDeskApp as never, { databaseEngine: dialect })
        const { miaId } = await deskPeople({ createAuthenticatedAdmin, createAuthenticatedUser })
        const miasNote = await request.post('/api/tables/notes/records', {
          data: { fields: { body: 'Reachable on 07700 900461' } },
        })
        expect(miasNote.status()).toBe(201)
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const inesNote = await request.post('/api/tables/notes/records', {
          data: { fields: { body: 'Front door code changed' } },
        })
        expect(inesNote.status()).toBe(201)
        await settleNoteIntake(executeQuery, dialect, 2)
        const runsOfIntake = async () =>
          (
            (await (
              await request.get('/api/automations/runs?automationName=note-intake')
            ).json()) as { runs: ReadonlyArray<{ id: string }> }
          ).runs
        await expect.poll(async () => (await runsOfIntake()).length).toBe(2)
        const runs = await runsOfIntake()
        const miasRunId = runs.find((run) => JSON.stringify(run).includes('07700'))!.id
        const inesRunId = runs.find((run) => JSON.stringify(run).includes('Front door'))!.id
        const miasBefore = await deskRun(request, miasRunId)
        const inesBefore = await deskRun(request, inesRunId)

        // WHEN: the desk renames its notes table `messages`, under the id 1 it
        // wrote, everywhere the config names it, and starts again on the same database
        await startServerWithSchema(
          {
            ...frontDeskApp,
            agents: frontDeskApp.agents.map((agent) => ({
              ...agent,
              tools: { ...agent.tools, tables: ['messages'] },
            })),
            tables: frontDeskApp.tables.map((table) =>
              table.id === 1 ? { ...table, name: 'messages' } : table
            ),
            automations: frontDeskApp.automations.map((automation) =>
              automation.name === 'note-intake'
                ? { ...automation, trigger: { ...automation.trigger, table: 'messages' } }
                : automation
            ),
          } as never,
          { databaseEngine: dialect }
        )

        // AND (control): the run still holds what it captured, unmarked
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        expect(JSON.stringify(await deskRun(request, miasRunId))).toContain('07700 900461')

        // AND: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the run that captured her note before the rename is scrubbed and marked
        const miasAfter = await deskRun(request, miasRunId)
        expectScrubbed(miasAfter, miasBefore)
        expect(JSON.stringify(miasAfter)).not.toContain('07700')

        // AND: the run on Inès's note is left as it was
        expectUntouched(await deskRun(request, inesRunId), inesBefore)
      }
    )

    test(
      'API-ACCOUNT-DELETE-064: erasure scrubs a run that captured a record of the erased person when the table is named with capitals and a space, and leaves a colleague’s run untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk, whose notes table is named `Desk Notes` in the
        // config, everywhere the config names it
        await startServerWithSchema(
          {
            ...frontDeskApp,
            agents: frontDeskApp.agents.map((agent) => ({
              ...agent,
              tools: { ...agent.tools, tables: ['Desk Notes'] },
            })),
            tables: frontDeskApp.tables.map((table) =>
              table.id === 1 ? { ...table, name: 'Desk Notes' } : table
            ),
            automations: frontDeskApp.automations.map((automation) =>
              automation.name === 'note-intake'
                ? { ...automation, trigger: { ...automation.trigger, table: 'Desk Notes' } }
                : automation
            ),
          } as never,
          { databaseEngine: dialect }
        )
        const { miaId } = await deskPeople({ createAuthenticatedAdmin, createAuthenticatedUser })

        // AND: Mia writes a note with her phone number and Inès one of her own,
        // each captured by a run of the intake
        const miasNote = await request.post('/api/tables/1/records', {
          data: { fields: { body: 'Reachable on 07700 900461' } },
        })
        expect(miasNote.status()).toBe(201)
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const inesNote = await request.post('/api/tables/1/records', {
          data: { fields: { body: 'Front door code changed' } },
        })
        expect(inesNote.status()).toBe(201)
        await settleNoteIntake(executeQuery, dialect, 2)
        const runs = (
          (await (
            await request.get('/api/automations/runs?automationName=note-intake')
          ).json()) as { runs: ReadonlyArray<{ id: string }> }
        ).runs
        expect(runs).toHaveLength(2)
        const miasRunId = runs.find((run) => JSON.stringify(run).includes('07700'))!.id
        const inesRunId = runs.find((run) => JSON.stringify(run).includes('Front door'))!.id
        const miasBefore = await deskRun(request, miasRunId)
        const inesBefore = await deskRun(request, inesRunId)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the run that captured her note is scrubbed and marked
        const miasAfter = await deskRun(request, miasRunId)
        expectScrubbed(miasAfter, miasBefore)
        expect(JSON.stringify(miasAfter)).not.toContain('07700')

        // AND: the run on Inès's note is left as it was
        expectUntouched(await deskRun(request, inesRunId), inesBefore)
      }
    )

    // A record somebody else wrote survives with every field pointing at the
    // erased person emptied, what reads through it follows, and the runs that
    // read it are scrubbed. The case stands: the field's `ON DELETE SET NULL`
    // sheds her (a multi-user field holds one account: an array of two is
    // refused `400`).
    test(
      'API-ACCOUNT-DELETE-036: erasure empties a user field naming the erased person on a record somebody else wrote, the record and the lookups and formulas reading that field follow, and the runs that read it are scrubbed',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk; Inès files a leaking roof assigned to Mia and
        // watched by her, and a broken lock assigned to and watched by Omar,
        // each with a follow-up copying its assignee
        await startServerWithSchema(frontDeskApp as never, { databaseEngine: dialect })
        const { inesId, omarId, miaId } = await deskPeople({
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        await executeQuery([
          fileCase({ id: 1, title: 'Leaking roof', inesId, assignee: miaId, watcher: miaId }),
          fileCase({ id: 2, title: 'Broken lock', inesId, assignee: omarId, watcher: omarId }),
          "INSERT INTO follow_ups (id, note, filed_case) VALUES (1, 'Call the roofer', 1), (2, 'Order a lock', 2)",
        ])

        // AND: a run reads each case
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const roofRunId = await runWebhook(request, 'read-case', 1)
        const lockRunId = await runWebhook(request, 'read-case', 2)
        const roofBefore = await deskRun(request, roofRunId)
        const lockBefore = await deskRun(request, lockRunId)

        // AND (control): the roof names Mia, through its field, its formula and
        // its follow-up's lookup, and so does the run that read it
        const roof = await (await request.get('/api/tables/cases/records/1')).json()
        expect(roof.fields.assignee).toBe(miaId)
        expect(roof.fields.watcher).toBe(miaId)
        expect(roof.fields.assignee_code).toBe(miaId.toUpperCase())
        const roofFollowUp = await (await request.get('/api/tables/follow_ups/records/1')).json()
        expect(roofFollowUp.fields.case_assignee).toBe(miaId)
        expect(JSON.stringify(roofBefore)).toContain(miaId)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the roof is still filed, with no one assigned and no one watching
        const roofAfter = await request.get('/api/tables/cases/records/1')
        expect(roofAfter.status()).toBe(200)
        const roofFields = (await roofAfter.json()).fields
        expect(roofFields.title).toBe('Leaking roof')
        expect(roofFields.assignee ?? null).toBeNull()
        expect(roofFields.watcher ?? null).toBeNull()

        // AND: the formula and the follow-up's lookup reading the field follow it
        expect(roofFields.assignee_code ?? null).toBeNull()
        const followUpAfter = await (await request.get('/api/tables/follow_ups/records/1')).json()
        expect(followUpAfter.fields.note).toBe('Call the roofer')
        expect(followUpAfter.fields.case_assignee ?? null).toBeNull()

        // AND: the run that read the roof is scrubbed
        expectScrubbed(await deskRun(request, roofRunId), roofBefore)

        // AND: the lock, its follow-up and the run that read it are untouched
        const lock = await (await request.get('/api/tables/cases/records/2')).json()
        expect(lock.fields.assignee).toBe(omarId)
        expect(lock.fields.watcher).toBe(omarId)
        expectUntouched(await deskRun(request, lockRunId), lockBefore)
      }
    )

    // Both stamps read empty after the erasure, the boiler stays live and the
    // printer in the trash, the lookup follows, and the run that read the
    // boiler is scrubbed and marked.
    test(
      'API-ACCOUNT-DELETE-037: erasure empties the last-editor and deleted-by stamps naming the erased person on records somebody else wrote, live or trashed, the lookups reading them follow, and the runs that read them are scrubbed',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk; Inès files a noisy boiler Mia last edited, with
        // a follow-up copying its last editor, and an old printer Mia trashed
        await startServerWithSchema(frontDeskApp as never, { databaseEngine: dialect })
        const { inesId, miaId } = await deskPeople({
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        await executeQuery([
          fileCase({ id: 3, title: 'Noisy boiler', inesId, lastEditor: miaId }),
          fileCase({ id: 4, title: 'Old printer', inesId, removedBy: miaId }),
          "INSERT INTO follow_ups (id, note, filed_case) VALUES (3, 'Bleed the radiators', 3)",
        ])

        // AND: a run reads the boiler
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const boilerRunId = await runWebhook(request, 'read-case', 3)
        const boilerBefore = await deskRun(request, boilerRunId)

        // AND (control): the stamps name Mia, and so does the lookup and the run
        const stamped = await executeQuery(
          "SELECT id, last_editor, removed_by FROM cases WHERE id IN ('3', '4') ORDER BY id"
        )
        expect(stamped.rows.map((row) => [row['last_editor'], row['removed_by']])).toEqual([
          [miaId, null],
          [null, miaId],
        ])
        const boilerFollowUp = await (await request.get('/api/tables/follow_ups/records/3')).json()
        expect(boilerFollowUp.fields.case_editor).toBe(miaId)
        expect(JSON.stringify(boilerBefore)).toContain(miaId)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: both records stand — the boiler live, the printer still in the
        // trash — and neither stamp names anyone
        const after = await executeQuery(
          "SELECT id, title, last_editor, removed_by, deleted_at FROM cases WHERE id IN ('3', '4') ORDER BY id"
        )
        expect(
          after.rows.map((row) => [row['title'], row['last_editor'], row['removed_by']])
        ).toEqual([
          ['Noisy boiler', null, null],
          ['Old printer', null, null],
        ])
        expect(after.rows[0]?.['deleted_at'] ?? null).toBeNull()
        expect(after.rows[1]?.['deleted_at']).not.toBeNull()

        // AND: the lookup reading the stamp follows it
        const followUpAfter = await (await request.get('/api/tables/follow_ups/records/3')).json()
        expect(followUpAfter.fields.case_editor ?? null).toBeNull()

        // AND: the run that read the boiler is scrubbed
        expectScrubbed(await deskRun(request, boilerRunId), boilerBefore)
      }
    )

    // The grants half of the field inventory, on both engines.
    test(
      'API-ACCOUNT-DELETE-038: erasure deletes the access grants held by the erased person and empties her name from the grants she issued, which keep granting',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        const s = sqlFor(dialect)

        // GIVEN: the front desk with its cases scoped per person; Mia holds a
        // grant Inès issued on the roof, and issued Omar one on the lock
        await startServerWithSchema(frontDeskApp as never, { databaseEngine: dialect })
        const { inesId, omarId, miaId } = await deskPeople({
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        const grant = (id: string, userId: string, recordId: string, issuer: string) =>
          dialect === 'sqlite'
            ? `INSERT INTO ${s.sys('user_access')} (id, user_id, table_slug, record_ids, role, created_at, created_by)
             VALUES (${lit(id)}, ${lit(userId)}, 'cases', ${lit(JSON.stringify([recordId]))}, 'collaborator', ${s.now}, ${lit(issuer)})`
            : `INSERT INTO ${s.sys('user_access')} (user_id, table_slug, record_ids, role, created_by)
             VALUES (${lit(userId)}, 'cases', ${lit(`{${recordId}}`)}, 'collaborator', ${lit(issuer)})`
        await executeQuery([
          fileCase({ id: 1, title: 'Leaking roof', inesId }),
          fileCase({ id: 2, title: 'Broken lock', inesId }),
          grant('grant-mia', miaId, '1', inesId),
          grant('grant-omar', omarId, '2', miaId),
        ])

        // AND (control): both grants landed
        const before = await executeQuery(
          `SELECT user_id, created_by FROM ${s.sys('user_access')} ORDER BY user_id`
        )
        expect(before.rows).toHaveLength(2)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the grant she held is gone, matched on the scope rather than on her
        const held = await executeQuery(
          `SELECT id FROM ${s.sys('user_access')} WHERE user_id = ${lit(miaId)} OR user_id IS NULL`
        )
        expect(held.rows).toHaveLength(0)

        // AND: the grant she issued Omar still grants him the lock, naming no issuer
        const issued = await executeQuery(
          `SELECT user_id, created_by FROM ${s.sys('user_access')} WHERE user_id = ${lit(omarId)}`
        )
        expect(issued.rows).toHaveLength(1)
        expect(issued.rows[0]?.['created_by'] ?? null).toBeNull()
      }
    )

    // The reply the config deletes with her brief is gone with it (`onDelete:
    // 'cascade'` fires on both engines), and the run that read that reply is
    // scrubbed and marked.
    test(
      'API-ACCOUNT-DELETE-039: erasure removes, with the own records of the erased person, the records the config deletes with them, and scrubs the runs that read those records',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk; Mia writes a brief, then Inès writes one, and
        // Inès replies to each — a reply the config deletes with its brief
        await startServerWithSchema(frontDeskApp as never, { databaseEngine: dialect })
        const { inesId, miaId } = await deskPeople({
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        const miasBrief = await request.post('/api/tables/briefs/records', {
          data: { fields: { summary: 'Move the archive to the basement' } },
        })
        expect(miasBrief.status()).toBe(201)
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const inesBrief = await request.post('/api/tables/briefs/records', {
          data: { fields: { summary: 'Repaint the lobby' } },
        })
        expect(inesBrief.status()).toBe(201)
        const miasBriefId = (await miasBrief.json()).id
        const inesBriefId = (await inesBrief.json()).id
        await executeQuery([
          `INSERT INTO brief_replies (id, reply, brief, created_by) VALUES (1, 'The basement floods in March', ${miasBriefId}, ${lit(inesId)})`,
          `INSERT INTO brief_replies (id, reply, brief, created_by) VALUES (2, 'Blue, not grey', ${inesBriefId}, ${lit(inesId)})`,
        ])

        // AND: a run reads each reply
        const floodRunId = await runWebhook(request, 'read-reply', 1)
        const paintRunId = await runWebhook(request, 'read-reply', 2)
        const floodBefore = await deskRun(request, floodRunId)
        const paintBefore = await deskRun(request, paintRunId)
        expect(JSON.stringify(floodBefore)).toContain('The basement floods in March')

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: her brief is gone, and the reply the config deletes with it
        const left = await executeQuery(
          'SELECT (SELECT count(*) FROM briefs) AS briefs, (SELECT count(*) FROM brief_replies WHERE id = 1) AS flood, (SELECT count(*) FROM brief_replies WHERE id = 2) AS paint'
        )
        expect({
          briefs: count(left.rows[0]?.['briefs']),
          flood: count(left.rows[0]?.['flood']),
          paint: count(left.rows[0]?.['paint']),
        }).toEqual({ briefs: 1, flood: 0, paint: 1 })

        // AND: the run that read the deleted reply is scrubbed
        expectScrubbed(await deskRun(request, floodRunId), floodBefore)

        // AND: the run that read Inès's reply is untouched
        expectUntouched(await deskRun(request, paintRunId), paintBefore)
      }
    )

    // An agent's reads are tracked precisely — the exact records each tool call
    // read, a whole table only when that cannot be told — so the run whose
    // agent read her note is scrubbed and the other is left alone.
    test(
      'API-ACCOUNT-DELETE-040: erasure scrubs a run whose agent read a record of the erased person, and leaves a run whose agent read only records of somebody else',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        ai,
      }) => {
        // GIVEN: the front desk's note assistant, whose model reads the note it
        // is asked about by its id
        await ai.seedToolCallResponse('Summarise note 1', [
          { name: 'record.read', arguments: { table: 'notes', id: '1' } },
        ])
        await ai.seedToolCallResponse('Summarise note 2', [
          { name: 'record.read', arguments: { table: 'notes', id: '2' } },
        ])
        await startServerWithSchema(frontDeskApp as never, { databaseEngine: dialect })
        const { miaId } = await deskPeople({ createAuthenticatedAdmin, createAuthenticatedUser })

        // AND: Mia writes note 1, Inès note 2
        const miasNote = await request.post('/api/tables/notes/records', {
          data: { fields: { body: 'Reachable on 07700 900461' } },
        })
        expect(miasNote.status()).toBe(201)
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const inesNote = await request.post('/api/tables/notes/records', {
          data: { fields: { body: 'Front door code changed' } },
        })
        expect(inesNote.status()).toBe(201)
        await settleNoteIntake(executeQuery, dialect, 2)

        // AND: the assistant is asked about each note
        const miasRunId = await runWebhook(request, 'summarise-note', 1)
        const inesRunId = await runWebhook(request, 'summarise-note', 2)
        const miasBefore = await deskRun(request, miasRunId)
        const inesBefore = await deskRun(request, inesRunId)

        // AND (control): each run's agent read the note it was asked about
        expect(miasBefore.steps.map((step) => step.status)).toEqual(['completed'])
        expect(JSON.stringify(miasBefore)).toContain('record.read')
        expect(JSON.stringify(inesBefore)).toContain('record.read')

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the run whose agent read her note is scrubbed
        expectScrubbed(await deskRun(request, miasRunId), miasBefore)

        // AND: the run whose agent read Inès's note only is untouched
        expectUntouched(await deskRun(request, inesRunId), inesBefore)
      }
    )

    // A caller is indexed against the records the runs it called read, whatever
    // those runs keep: a called `none` run that succeeds is deleted, and a called
    // `minimal` run drops its values, yet the caller that kept the note either
    // returned is found by the erasure.
    test(
      'API-ACCOUNT-DELETE-063: erasure scrubs a run that called a minimal or none run which read a record of the erased person, and the called minimal run keeps no reference to her record and nothing of hers once it ended',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        const s = sqlFor(dialect)

        // GIVEN: the front desk, whose quoting automations keep full history and
        // call a note lookup that keeps minimal history, or none
        await startServerWithSchema(relayDeskApp as never, { databaseEngine: dialect })
        const { miaId } = await deskPeople({ createAuthenticatedAdmin, createAuthenticatedUser })

        // AND: Mia writes note 1 with her phone number, Inès note 2
        const miasNote = await request.post('/api/tables/notes/records', {
          data: { fields: { body: 'Reachable on 07700 900461' } },
        })
        expect(miasNote.status()).toBe(201)
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const inesNote = await request.post('/api/tables/notes/records', {
          data: { fields: { body: 'Front door code changed' } },
        })
        expect(inesNote.status()).toBe(201)
        await settleNoteIntake(executeQuery, dialect, 2)

        // AND: Mia's note is quoted through the minimal lookup and through the
        // none lookup, and Inès's through the minimal lookup (the control)
        const viaMinimal = await runWebhook(request, 'quote-note-minimal', 1)
        const viaNone = await runWebhook(request, 'quote-note-none', 1)
        const inesQuote = await runWebhook(request, 'quote-note-minimal', 2)
        const viaMinimalBefore = await deskRun(request, viaMinimal)
        const viaNoneBefore = await deskRun(request, viaNone)
        const inesQuoteBefore = await deskRun(request, inesQuote)

        // AND (control): each quoting run kept the note its lookup returned
        expect(viaMinimalBefore.status).toBe('completed')
        expect(JSON.stringify(viaMinimalBefore)).toContain('07700 900461')
        expect(JSON.stringify(viaNoneBefore)).toContain('07700 900461')
        expect(JSON.stringify(inesQuoteBefore)).toContain('Front door code changed')

        // THEN: the minimal lookups ended keeping their rows, and no reference
        // to the notes they read; the none lookups that succeeded keep no row
        const lookups = (
          (await (
            await request.get('/api/automations/runs?automationName=lookup-note-minimal')
          ).json()) as { runs: ReadonlyArray<{ id: string; status: string }> }
        ).runs
        expect(lookups.map((run) => run.status)).toEqual(['completed', 'completed'])
        for (const lookup of lookups) {
          const refs = await executeQuery(
            `SELECT count(*) AS n FROM ${s.sys('automation_run_refs')} WHERE run_id = ${lit(lookup.id)}`
          )
          expect(Number((refs.rows[0] as { n: number | string }).n), `refs of ${lookup.id}`).toBe(0)
        }
        const noneRuns = await request.get('/api/automations/runs?automationName=lookup-note-none')
        expect(((await noneRuns.json()) as { runs: readonly unknown[] }).runs).toEqual([])

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: both runs that quoted her note are scrubbed, whichever level
        // their lookup kept
        expectScrubbed(await deskRun(request, viaMinimal), viaMinimalBefore)
        expectScrubbed(await deskRun(request, viaNone), viaNoneBefore)
        expect(JSON.stringify(await deskRun(request, viaNone))).not.toContain('07700')

        // AND: nothing of hers is left in the minimal lookups
        for (const lookup of lookups) {
          expect(JSON.stringify(await deskRun(request, lookup.id))).not.toContain('07700')
        }

        // AND: the run that quoted Inès's note is untouched
        expectUntouched(await deskRun(request, inesQuote), inesQuoteBefore)
      }
    )

    test(
      'API-ACCOUNT-DELETE-065: erasure scrubs a run another automation started with a call or with a request to the app’s own webhook when its caller had read a record of the erased person, even when the caller keeps a minimal history, and leaves a colleague’s chain untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk, Mia's note 1 with her phone number and Inès's note 2
        const { miaId } = await bootChainDesk({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })

        // AND: each note is read and handed on: to a run that waits for the
        // call and one that does not, from a caller keeping full history and
        // from one keeping minimal history, and to the app's own webhook
        await runWebhook(request, 'forward-note', 1)
        await runWebhook(request, 'forward-note', 2)
        await runWebhook(request, 'forward-note-quietly', 1)
        await runWebhook(request, 'post-note', 1)
        await runWebhook(request, 'post-note', 2)

        // AND (control): the runs started that way hold the note they were
        // handed, four of them Mia's and three Inès's
        const fed = await runsHoldingNotes(request, ['file-note', 'note-inbox'], 7)
        expect(fed.mias).toHaveLength(4)
        expect(fed.ines).toHaveLength(3)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: every run that was handed her note is scrubbed, whatever
        // history its caller keeps, and nothing of hers is left in it
        for (const before of fed.mias) {
          const after = await deskRun(request, before.id)
          expectScrubbed(after, before)
          expect(JSON.stringify(after)).not.toContain('07700')
        }

        // AND: every run that was handed Inès's note is untouched
        for (const before of fed.ines) expectUntouched(await deskRun(request, before.id), before)
      }
    )

    test(
      'API-ACCOUNT-DELETE-066: erasure scrubs a failure handler that received the error of a run which read a record of the erased person, and leaves the handler of a colleague’s failed run untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk, whose intake of each note fails quoting the note
        const { miaId } = await bootChainDesk({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })

        // AND (control): the failure handler ran once per failed intake and
        // kept each error, one quoting Mia's note and one Inès's
        const handlers = await runsHoldingNotes(request, ['intake-failure-log'], 2)
        expect(handlers.mias).toHaveLength(1)
        expect(handlers.ines).toHaveLength(1)
        expect(JSON.stringify(handlers.mias[0])).toContain('refused Reachable on 07700 900461')

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the handler of her note's failed intake is scrubbed
        const after = await deskRun(request, handlers.mias[0]!.id)
        expectScrubbed(after, handlers.mias[0]!)
        expect(JSON.stringify(after)).not.toContain('07700')

        // AND: the handler of Inès's failed intake is untouched
        expectUntouched(await deskRun(request, handlers.ines[0]!.id), handlers.ines[0]!)
      }
    )

    test(
      'API-ACCOUNT-DELETE-067: erasure scrubs a run that kept the answer of the app’s own webhook when the webhook’s run read a record of the erased person, whatever history that run keeps, and leaves a run that kept the answer about a colleague’s record untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk, Mia's note 1 and Inès's note 2
        const { miaId } = await bootChainDesk({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })

        // AND: the app's own webhook is asked for each note, answered by a run
        // keeping full history, and for Mia's by one keeping minimal history
        await runWebhook(request, 'ask-note', 1)
        await runWebhook(request, 'ask-note', 2)
        await runWebhook(request, 'ask-note-quietly', 1)

        // AND (control): each asking run kept the answer, two of them Mia's note
        const askers = await runsHoldingNotes(request, ['ask-note', 'ask-note-quietly'], 3)
        expect(askers.mias).toHaveLength(2)
        expect(askers.ines).toHaveLength(1)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: both runs that kept an answer carrying her note are scrubbed
        for (const before of askers.mias) {
          const after = await deskRun(request, before.id)
          expectScrubbed(after, before)
          expect(JSON.stringify(after)).not.toContain('07700')
        }

        // AND: the run that kept the answer about Inès's note is untouched
        expectUntouched(await deskRun(request, askers.ines[0]!.id), askers.ines[0]!)
      }
    )

    test(
      'API-ACCOUNT-DELETE-068: erasure scrubs a run keeping a minimal history that read a record of the erased person, waited a day and then failed, and the failure handler that received its error, and leaves a colleague’s run and its handler untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk, Mia's note 1 with her phone number and Inès's note 2
        const { miaId } = await bootChainDesk({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })

        // AND: each note is read by a run keeping a minimal history, which
        // waits a day, is resumed, and then fails quoting the note
        await runWebhook(request, 'hold-note', 1)
        await runWebhook(request, 'hold-note', 2)
        await resumeParkedRuns({ request, executeQuery, dialect })

        // AND (control): each failed run kept its error, and its failure
        // handler kept the same error, one quoting Mia's note and one Inès's
        const held = await runsHoldingNotes(request, ['hold-note'], 2)
        expect(held.mias).toHaveLength(1)
        expect(held.ines).toHaveLength(1)
        const handlers = await runsHoldingNotes(request, ['hold-failure-log'], 2)
        expect(handlers.mias).toHaveLength(1)
        expect(handlers.ines).toHaveLength(1)
        expect(JSON.stringify(handlers.mias[0])).toContain('refused Reachable on 07700 900461')

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the failed run that read her note is scrubbed, and so is its handler
        for (const before of [held.mias[0]!, handlers.mias[0]!]) {
          const after = await deskRun(request, before.id)
          expectScrubbed(after, before)
          expect(JSON.stringify(after)).not.toContain('07700')
        }

        // AND: Inès's failed run and its handler are untouched
        expectUntouched(await deskRun(request, held.ines[0]!.id), held.ines[0]!)
        expectUntouched(await deskRun(request, handlers.ines[0]!.id), handlers.ines[0]!)
      }
    )

    test(
      'API-ACCOUNT-DELETE-069: erasure scrubs a run handed a value by a caller that took it from a called run keeping a minimal history, when the called run read a record of the erased person, and leaves a colleague’s chain untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk, Mia's note 1 and Inès's note 2
        const { miaId } = await bootChainDesk({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })

        // AND: each note is looked up by a run keeping a minimal history, and
        // the caller that waited for it hands what it returned to the next run
        await runWebhook(request, 'relay-note', 1)
        await runWebhook(request, 'relay-note', 2)

        // AND (control): the next run in each chain holds the note, one Mia's
        // and one Inès's
        const filed = await runsHoldingNotes(request, ['file-note'], 2)
        expect(filed.mias).toHaveLength(1)
        expect(filed.ines).toHaveLength(1)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the run at the end of her note's chain is scrubbed
        const after = await deskRun(request, filed.mias[0]!.id)
        expectScrubbed(after, filed.mias[0]!)
        expect(JSON.stringify(after)).not.toContain('07700')

        // AND: the run at the end of Inès's chain is untouched
        expectUntouched(await deskRun(request, filed.ines[0]!.id), filed.ines[0]!)
      }
    )

    test(
      'API-ACCOUNT-DELETE-070: erasure scrubs a run started by a call its caller made after resuming from a day’s wait, at the top level or inside a loop item, when the caller read a record of the erased person before the wait, and leaves a colleague’s runs untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk, Mia's note 1 and Inès's note 2
        const { miaId } = await bootChainDesk({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })

        // AND: each note is read, then a day's wait parks the run, at the top
        // level and inside the item of a loop, and the runs are resumed; each
        // hands the note it read before the wait to another run afterwards
        await runWebhook(request, 'wait-then-file', 1)
        await runWebhook(request, 'wait-then-file', 2)
        await postWebhook(request, 'loop-wait-then-file', { notes: [{ id: '1' }] })
        await postWebhook(request, 'loop-wait-then-file', { notes: [{ id: '2' }] })
        await resumeParkedRuns({ request, executeQuery, dialect })

        // AND (control): the runs started after the wait hold the note, two
        // of them Mia's and two Inès's
        const filed = await runsHoldingNotes(request, ['file-note'], 4)
        expect(filed.mias).toHaveLength(2)
        expect(filed.ines).toHaveLength(2)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: both runs handed her note after the wait are scrubbed
        for (const before of filed.mias) {
          const after = await deskRun(request, before.id)
          expectScrubbed(after, before)
          expect(JSON.stringify(after)).not.toContain('07700')
        }

        // AND: both runs handed Inès's note are untouched
        for (const before of filed.ines) expectUntouched(await deskRun(request, before.id), before)
      }
    )

    test(
      'API-ACCOUNT-DELETE-071: erasure scrubs a run started by a request to the app’s own manual-trigger endpoint, and a run that kept that endpoint’s answer, when the run on the other side read a record of the erased person, whatever history the answering run keeps, and leaves a colleague’s untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        createApiKey,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk, Mia's note 1 and Inès's note 2, and an API
        // key of Inès, the admin, handed to the runs that call the endpoint
        const { miaId } = await bootChainDesk({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })
        const { key } = await createApiKey({ name: 'desk-relay' })

        // AND: each note is asked of the manual-trigger endpoint of a run
        // keeping a minimal history, and each note is handed to the endpoint
        // of another run
        await postWebhook(request, 'ask-note-by-hand', { id: 1, key })
        await postWebhook(request, 'ask-note-by-hand', { id: 2, key })
        await postWebhook(request, 'post-note-by-hand', { id: 1, key })
        await postWebhook(request, 'post-note-by-hand', { id: 2, key })

        // AND (control): the asking runs kept the answer, and the runs the
        // endpoint started hold what they were handed, one of each Mia's
        const askers = await runsHoldingNotes(request, ['ask-note-by-hand'], 2)
        expect(askers.mias).toHaveLength(1)
        expect(askers.ines).toHaveLength(1)
        const inboxes = await runsHoldingNotes(request, ['note-inbox-by-hand'], 2)
        expect(inboxes.mias).toHaveLength(1)
        expect(inboxes.ines).toHaveLength(1)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the run that kept the answer about her note, and the run the
        // endpoint started with her note, are scrubbed
        for (const before of [askers.mias[0]!, inboxes.mias[0]!]) {
          const after = await deskRun(request, before.id)
          expectScrubbed(after, before)
          expect(JSON.stringify(after)).not.toContain('07700')
        }

        // AND: the two runs about Inès's note are untouched
        expectUntouched(await deskRun(request, askers.ines[0]!.id), askers.ines[0]!)
        expectUntouched(await deskRun(request, inboxes.ines[0]!.id), inboxes.ines[0]!)
      }
    )

    test(
      'API-ACCOUNT-DELETE-072: erasure scrubs a run keeping a minimal history that read a record of the erased person and failed, whose error it keeps, and leaves a colleague’s failed run untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk, Mia's note 1 and Inès's note 2
        const { miaId } = await bootChainDesk({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })

        // AND: each note is read by a run keeping a minimal history, which fails quoting it
        await runWebhook(request, 'check-note-quietly', 1)
        await runWebhook(request, 'check-note-quietly', 2)

        // AND (control): each failed run kept its error, one quoting Mia's note
        const checks = await runsHoldingNotes(request, ['check-note-quietly'], 2)
        expect(checks.mias).toHaveLength(1)
        expect(checks.ines).toHaveLength(1)
        expect(checks.mias[0]!.error).toContain('refused Reachable on 07700 900461')

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the failed run that read her note is scrubbed
        const after = await deskRun(request, checks.mias[0]!.id)
        expectScrubbed(after, checks.mias[0]!)
        expect(JSON.stringify(after)).not.toContain('07700')

        // AND: Inès's failed run is untouched
        expectUntouched(await deskRun(request, checks.ines[0]!.id), checks.ines[0]!)
      }
    )

    test(
      'API-ACCOUNT-DELETE-073: erasure scrubs a run started by a request to the app’s own page-button endpoint, and a run that kept that endpoint’s answer, when the run on the other side read a record of the erased person, whatever history the answering run keeps, and leaves a colleague’s untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        createApiKey,
      }) => {
        // GIVEN: the front desk, Mia's note 1 and Inès's note 2, a public page
        // whose buttons run the two automations the endpoint starts, and an
        // API key of Inès, the admin, handed to the runs that call the endpoint
        const { miaId } = await bootChainDesk({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })
        const { key } = await createApiKey({ name: 'desk-relay' })

        // AND: each note is asked of the page-button endpoint of a run keeping
        // a minimal history, and each note is handed to the page-button
        // endpoint of another run
        await postWebhook(request, 'ask-note-by-press', { id: 1, key })
        await postWebhook(request, 'ask-note-by-press', { id: 2, key })
        await postWebhook(request, 'post-note-by-press', { id: 1, key })
        await postWebhook(request, 'post-note-by-press', { id: 2, key })

        // AND (control): the asking runs kept the answer, and the runs the
        // endpoint started hold what they were handed, one of each Mia's
        const askers = await runsHoldingNotes(request, ['ask-note-by-press'], 2)
        expect(askers.mias).toHaveLength(1)
        expect(askers.ines).toHaveLength(1)
        const inboxes = await runsHoldingNotes(request, ['note-inbox-by-press'], 2)
        expect(inboxes.mias).toHaveLength(1)
        expect(inboxes.ines).toHaveLength(1)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the run that kept the answer about her note, and the run the
        // endpoint started with her note, are scrubbed
        for (const before of [askers.mias[0]!, inboxes.mias[0]!]) {
          const after = await deskRun(request, before.id)
          expectScrubbed(after, before)
          expect(JSON.stringify(after)).not.toContain('07700')
        }

        // AND: the two runs about Inès's note are untouched
        expectUntouched(await deskRun(request, askers.ines[0]!.id), askers.ines[0]!)
        expectUntouched(await deskRun(request, inboxes.ines[0]!.id), inboxes.ines[0]!)
      }
    )

    // A run started by a signed-in person's action keeps who she is beside what
    // the trigger handed it, and its steps may copy her name anywhere. Such a
    // run is scrubbed as a run that read one of her records is (DEC-2054),
    // whatever the record or the form it was started from.
    test(
      'API-ACCOUNT-DELETE-085: erasure scrubs every run that keeps the erased person as who started it, by a webhook she called signed in or with her API key, an edit of a colleague’s record or a form she sent, and leaves a colleague’s runs untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk, where Inès filed two visits
        const { miaId } = await bootVisitDesk(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            dialect,
          },
          startedDeskApp
        )

        // AND: Mia, then Omar, each start a run through each of the four doors
        for (const [email, visit] of [
          ['mia@desk.example', 1],
          ['omar@desk.example', 2],
        ] as const) {
          await signIn({ email, password: 'DeletePassword123!' })
          await startThroughEachDoor(request, visit)
        }

        // AND (control): each of the four doors left a run naming each of them
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const doors = ['log-call', 'log-key-call', 'visit-edited', 'feedback-received']
        const before = await runsNaming(request, doors, 8)
        expect(before.mias).toHaveLength(4)
        expect(before.omars).toHaveLength(4)
        for (const run of before.mias) {
          expect(JSON.stringify(run.triggerData)).toContain('mia@desk.example')
          expect(run.steps[0]!.output).toEqual({
            value: 'Started by Mia Keller <mia@desk.example>',
          })
        }

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: each run she started keeps its steps, statuses and timings,
        // without a single value, and says it was erased
        for (const run of before.mias) expectScrubbed(await deskRun(request, run.id), run)

        // AND: nothing the run history stores names her any more
        await expectHistoryForgets(executeQuery, dialect, miaId)

        // AND: the runs Omar started through the same doors are left as they were
        for (const run of before.omars) expectUntouched(await deskRun(request, run.id), run)
      }
    )

    test(
      'API-ACCOUNT-DELETE-086: erasure cancels a run waiting on a delay or an approval that keeps the erased person as who started it, so the step after the wait never acts for her, and a colleague’s waiting runs carry on',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        const s = sqlFor(dialect)

        // GIVEN: a front desk that thanks whoever edited a visit, a day later
        // and once an admin agrees
        const { miaId } = await bootVisitDesk(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            dialect,
          },
          thankingDeskApp
        )

        // AND: Mia edits one visit of Inès's and Omar the other; each edit
        // leaves one run waiting on the day and one on the approval
        await signIn({ email: 'mia@desk.example', password: 'DeletePassword123!' })
        await editVisit(request, 1, 'Boiler check on Friday')
        await signIn({ email: 'omar@desk.example', password: 'DeletePassword123!' })
        await editVisit(request, 2, 'Lift inspection on Monday')
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const { mias, omars } = await runsNaming(
          request,
          ['thank-tomorrow', 'thank-once-approved'],
          4,
          ['waiting-delay', 'waiting-approval']
        )
        expect(mias.map((run) => run.status).toSorted()).toEqual([
          'waiting-approval',
          'waiting-delay',
        ])
        expect(omars).toHaveLength(2)
        const requestOf = async (runs: readonly DeskRun[]) => {
          const runId = runs.find((run) => run.status === 'waiting-approval')!.id
          const asked = await executeQuery(
            `SELECT id, message FROM ${s.sys('automation_approval_requests')} WHERE run_id = ${lit(runId)}`
          )
          return { runId, ...(asked.rows[0] as { id: string; message: string }) }
        }
        const miasRequest = await requestOf(mias)
        const omarsRequest = await requestOf(omars)
        expect(miasRequest.message).toContain('Mia Keller')

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: both runs she started are cancelled and hold nothing of hers
        for (const run of mias) {
          const after = await deskRun(request, run.id)
          expect(after.status).toBe('cancelled')
          expect(after.valuesErasedAt).toEqual(expect.any(String))
          expect(after.triggerData ?? null).toBeNull()
        }
        await expectHistoryForgets(executeQuery, dialect, miaId)

        // WHEN: the day passes, and Inès approves both requests
        await resumeParkedRuns({ request, executeQuery, dialect })
        const approve = (asked: { readonly runId: string; readonly id: string }) =>
          request.post(`/api/automations/runs/${asked.runId}/approvals/${asked.id}/approve`)
        const late = await approve(miasRequest)
        const approved = await approve(omarsRequest)

        // THEN: Mia's request is answered as already closed, and Omar's resumes
        expect(late.status()).toBe(409)
        expect(approved.status()).toBe(200)

        // AND: only Omar is thanked, once by each of his runs
        const notes = async () =>
          (await executeQuery('SELECT note FROM follow_ups')).rows.map((row) => row['note'])
        await expect.poll(notes).toHaveLength(2)
        expect(await notes()).toEqual(['Thank Omar Said', 'Thank Omar Said'])
      }
    )

    test(
      'API-ACCOUNT-DELETE-087: erasure scrubs the replay of a run that keeps the erased person as who started the first one, whoever asked for the replay, and leaves the replay of a colleague’s run untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: Mia and Omar each edited a visit of Inès's, and each run failed
        const { miaId } = await bootVisitDesk(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            dialect,
          },
          startedDeskApp
        )
        await signIn({ email: 'mia@desk.example', password: 'DeletePassword123!' })
        await editVisit(request, 1, 'Boiler check on Friday')
        await signIn({ email: 'omar@desk.example', password: 'DeletePassword123!' })
        await editVisit(request, 2, 'Lift inspection on Monday')
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const failed = await runsNaming(request, ['visit-edited'], 2, ['failed'])

        // AND: Inès replays both; each replay still names who made the edit
        for (const run of [...failed.mias, ...failed.omars]) {
          const replayed = await request.post(`/api/automations/runs/${run.id}/replay`)
          expect(replayed.ok()).toBe(true)
        }
        const before = await runsNaming(request, ['visit-edited'], 4, ['failed'])
        expect(before.mias).toHaveLength(2)
        expect(before.omars).toHaveLength(2)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: her run and its replay are both scrubbed
        for (const run of before.mias) expectScrubbed(await deskRun(request, run.id), run)
        await expectHistoryForgets(executeQuery, dialect, miaId)

        // AND: Omar's run and its replay are left as they were
        for (const run of before.omars) expectUntouched(await deskRun(request, run.id), run)
      }
    )

    test(
      'API-ACCOUNT-DELETE-088: erasure scrubs a run handed the erased person’s name by a run she started, by a call, even from a run keeping a minimal history, or as the error of a failed run, and leaves a colleague’s chains untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the front desk, whose signed-in webhooks hand their caller's
        // name to another run, and whose failure log keeps a failed run's error
        const { miaId } = await bootVisitDesk(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            dialect,
          },
          startedDeskApp
        )

        // AND: Mia, then Omar, call both webhooks and edit a visit
        for (const [email, visit] of [
          ['mia@desk.example', 1],
          ['omar@desk.example', 2],
        ] as const) {
          await signIn({ email, password: 'DeletePassword123!' })
          await postWebhook(request, 'announce-call', { topic: 'Parking' })
          await postWebhook(request, 'announce-call-quietly', { topic: 'Parking' })
          await editVisit(request, visit, `Visit ${visit} moved to Friday`)
        }

        // AND (control): two called runs keep each person's name, and one
        // failure log each person's address
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const called = await runsNaming(request, ['file-starter'], 4)
        expect(called.mias).toHaveLength(2)
        expect(called.omars).toHaveLength(2)
        await runsNaming(request, ['visit-failure-log'], 2)
        const logs = await Promise.all(
          (
            (await (
              await request.get('/api/automations/runs?automationName=visit-failure-log')
            ).json()) as { runs: ReadonlyArray<{ id: string }> }
          ).runs.map((run) => deskRun(request, run.id))
        )
        const miasLog = logs.find((run) => JSON.stringify(run).includes('mia@desk.example'))!
        const omarsLog = logs.find((run) => JSON.stringify(run).includes('omar@desk.example'))!
        expect(miasLog.id).not.toBe(omarsLog.id)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: every run handed her name is scrubbed, whatever history the run
        // that handed it kept
        for (const run of [...called.mias, miasLog]) {
          expectScrubbed(await deskRun(request, run.id), run)
        }
        await expectHistoryForgets(executeQuery, dialect, miaId)

        // AND: the runs handed Omar's name are left as they were
        for (const run of [...called.omars, omarsLog]) {
          expectUntouched(await deskRun(request, run.id), run)
        }
      }
    )

    // What a run keeps is what says who started it: a run an earlier release
    // recorded carries no reference to her beside its values.
    test(
      'API-ACCOUNT-DELETE-089: erasure scrubs a recorded run, found by the starter the run itself keeps, and leaves a colleague’s run of the same age untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: a run Mia started and a run Omar started, through the webhook
        // only signed-in people call
        const { miaId } = await bootVisitDesk(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            dialect,
          },
          startedDeskApp
        )
        for (const email of ['mia@desk.example', 'omar@desk.example']) {
          await signIn({ email, password: 'DeletePassword123!' })
          await postWebhook(request, 'log-call', { topic: 'Parking' })
        }
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const before = await runsNaming(request, ['log-call'], 2)
        expect(before.mias).toHaveLength(1)
        expect(before.omars).toHaveLength(1)

        // AND: both as an earlier release left them, with no reference to
        // anything they read or to who started them
        await executeQuery(`DELETE FROM ${sqlFor(dialect).sys('automation_run_refs')}`)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: her run is scrubbed, and the history names her nowhere
        expectScrubbed(await deskRun(request, before.mias[0]!.id), before.mias[0]!)
        await expectHistoryForgets(executeQuery, dialect, miaId)

        // AND: Omar's run is left as it was
        expectUntouched(await deskRun(request, before.omars[0]!.id), before.omars[0]!)
      }
    )

    // What a trigger hands a run may name a person who did not start it. Such a
    // run is emptied when she is erased, whoever started it (DEC-2059).
    test(
      'API-ACCOUNT-DELETE-090: erasure scrubs the run a comment started when the erased person wrote it or it mentions her, whoever wrote it, and leaves a colleague’s comment run untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: Mia comments a visit; Omar comments another, once to Mia and once to nobody
        const { miaId } = await bootVisitDesk(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            dialect,
          },
          watchedDeskApp
        )
        await signIn({ email: 'mia@desk.example', password: 'DeletePassword123!' })
        await commentVisit(request, 1, 'My number is 07700 900461')
        await signIn({ email: 'omar@desk.example', password: 'DeletePassword123!' })
        await commentVisit(request, 2, `@[${miaId}] can you bring the key?`)
        await commentVisit(request, 2, 'The lift is back in service')
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })

        // AND (control): each comment left its run, and two of them name Mia
        const runs = await settledRuns(request, ['comment-posted'], 3)
        const holding = (text: string) =>
          runs.find((run) => JSON.stringify(run.steps).includes(text))!
        const written = holding('07700 900461')
        const mentioning = holding('bring the key')
        const unrelated = holding('back in service')
        expect(JSON.stringify(written.triggerData)).toContain('Mia Keller')
        expect(JSON.stringify(mentioning.triggerData)).toContain('mia@desk.example')

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the run of her comment and the run of the comment mentioning her are scrubbed
        for (const run of [written, mentioning]) {
          expectScrubbed(await deskRun(request, run.id), run)
        }
        await expectHistoryForgets(executeQuery, dialect, miaId)

        // AND: the run of the comment that names nobody is left as it was
        expectUntouched(await deskRun(request, unrelated.id), unrelated)
      }
    )

    test(
      'API-ACCOUNT-DELETE-091: erasure scrubs the run an account event started about the erased person, and leaves the run about a colleague’s account untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: a front desk that welcomes every new account, Mia's and Omar's among them
        const { miaId } = await bootVisitDesk(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            dialect,
          },
          watchedDeskApp
        )
        const { mias, omars } = await runsNaming(request, ['welcome'], 3)
        expect(mias).toHaveLength(1)
        expect(omars).toHaveLength(1)
        expect(JSON.stringify(mias[0]!.triggerData)).toContain('mia@desk.example')

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the run about her account is scrubbed, and the history names her nowhere
        expectScrubbed(await deskRun(request, mias[0]!.id), mias[0]!)
        await expectHistoryForgets(executeQuery, dialect, miaId)

        // AND: the run about Omar's account is left as it was
        expectUntouched(await deskRun(request, omars[0]!.id), omars[0]!)
      }
    )

    test(
      'API-ACCOUNT-DELETE-092: erasure scrubs a run a colleague started on a record the erased person had edited before, or that had been handed to her before, although the record no longer names her, and leaves the runs that never named her untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: Mia edits visit 1, then Omar does
        const { miaId, omarId } = await bootVisitDesk(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            dialect,
          },
          watchedDeskApp
        )
        await signIn({ email: 'mia@desk.example', password: 'DeletePassword123!' })
        await editVisit(request, 1, 'Boiler check on Friday')
        await signIn({ email: 'omar@desk.example', password: 'DeletePassword123!' })
        await editVisit(request, 1, 'Boiler check on Monday')

        // AND: Inès hands visit 2 to Mia, then to Omar, who edits it
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        await assignVisit(request, 2, miaId)
        await assignVisit(request, 2, omarId)
        await signIn({ email: 'omar@desk.example', password: 'DeletePassword123!' })
        await editVisit(request, 2, 'Lift inspection on Monday')
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })

        // AND (control): four of the five runs name Mia, her own edit and three of colleagues'
        const runs = await settledRuns(request, ['visit-changed'], 5)
        const naming = runs.filter((run) => JSON.stringify(run).includes(miaId))
        const others = runs.filter((run) => !naming.includes(run))
        expect(naming).toHaveLength(4)
        expect(others).toHaveLength(1)

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the four runs are scrubbed, and the history names her nowhere
        for (const run of naming) expectScrubbed(await deskRun(request, run.id), run)
        await expectHistoryForgets(executeQuery, dialect, miaId)

        // AND: the run that never named her is left as it was
        expectUntouched(await deskRun(request, others[0]!.id), others[0]!)
      }
    )

    test(
      'API-ACCOUNT-DELETE-093: erasure cancels a run a colleague started that waits on a delay or an approval and whose trigger names the erased person, so the step after the wait never writes about her, and the runs that do not name her carry on',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        const s = sqlFor(dialect)

        // GIVEN: a front desk that answers each comment a day later and once an admin agrees;
        // Omar writes one comment to Mia and one to nobody
        const { miaId } = await bootVisitDesk(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            dialect,
          },
          answeringDeskApp
        )
        await signIn({ email: 'omar@desk.example', password: 'DeletePassword123!' })
        await commentVisit(request, 1, `@[${miaId}] can you bring the key?`)
        await commentVisit(request, 2, 'The lift is back in service')
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const waiting = await settledRuns(request, ['answer-tomorrow', 'answer-once-approved'], 4, [
          'waiting-delay',
          'waiting-approval',
        ])
        const mentioning = waiting.filter((run) => JSON.stringify(run).includes('mia@desk.example'))
        expect(mentioning.map((run) => run.status).toSorted()).toEqual([
          'waiting-approval',
          'waiting-delay',
        ])

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: both runs of the comment to her are cancelled and hold nothing of hers
        for (const run of mentioning) {
          const after = await deskRun(request, run.id)
          expect(after.status).toBe('cancelled')
          expect(after.valuesErasedAt).toEqual(expect.any(String))
          expect(after.triggerData ?? null).toBeNull()
        }
        const asked = await executeQuery(
          `SELECT id, run_id, message FROM ${s.sys('automation_approval_requests')}`
        )
        expect(asked.rows).toHaveLength(2)
        expect(JSON.stringify(asked.rows)).not.toContain(miaId)

        // WHEN: the day passes, and Inès approves both requests
        await resumeParkedRuns({ request, executeQuery, dialect })
        const answers = await Promise.all(
          asked.rows.map(async (row) => ({
            about: mentioning.some((run) => run.id === row['run_id']) ? 'Mia' : 'nobody',
            status: (
              await request.post(
                `/api/automations/runs/${String(row['run_id'])}/approvals/${String(row['id'])}/approve`
              )
            ).status(),
          }))
        )

        // THEN: the request about her is answered as already closed, and the other resumes
        expect(answers.find((answer) => answer.about === 'Mia')?.status).toBe(409)
        expect(answers.find((answer) => answer.about === 'nobody')?.status).toBe(200)

        // AND: only the comment that names nobody is answered, once by each of its runs
        const notes = async () =>
          (await executeQuery('SELECT note FROM follow_ups')).rows.map((row) => row['note'])
        await expect.poll(notes).toHaveLength(2)
        for (const note of await notes()) {
          expect(note).toBe('Answer Omar Said: The lift is back in service')
        }
      }
    )

    // An erasure done before the upgrade, or passing while a run was still
    // going, leaves a run holding her values. The daily run sweep empties it.
    test(
      'API-ACCOUNT-DELETE-094: the daily run sweep empties a run that still names a person erased earlier and cancels it when it waits, whatever the retention window, once, and leaves a colleague’s runs untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: runs kept for a century, and two that still name Mia, whose account is erased
        const s = sqlFor(dialect)
        const staged = await stageEarlierErasure({
          request,
          startServerWithSchema: ((schema, options) =>
            startServerWithSchema(schema, {
              ...options,
              env: { SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS: '36500' },
            })) as ServerFixtures['startServerWithSchema'],
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })

        // WHEN: the daily sweep runs
        await sweepRuns(request)

        // THEN: her ended run is scrubbed, her waiting run cancelled, and Omar's are as they were
        await expectEarlierErasureHonoured(request, staged)
        await expectHistoryForgets(executeQuery, dialect, staged.miaId)

        // WHEN: the day passes
        await resumeParkedRuns({ request, executeQuery, dialect })

        // THEN: only Omar is thanked
        const notes = async () =>
          (await executeQuery('SELECT note FROM follow_ups')).rows.map((row) => row['note'])
        await expect.poll(notes).toEqual(['Thank Omar Said'])

        // WHEN: the sweep runs again
        const erasedAt = async () =>
          (
            await executeQuery(
              `SELECT id, values_erased_at FROM ${s.sys('automation_runs')} ORDER BY id`
            )
          ).rows
        const before = await erasedAt()
        await sweepRuns(request)

        // THEN: it finds nothing more to do
        expect(await erasedAt()).toEqual(before)
      }
    )

    test(
      'API-ACCOUNT-DELETE-095: the first start after an upgrade empties the runs that still name a person erased earlier, with nobody asking for the sweep',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: two runs that still name Mia, whose account is erased
        const staged = await stageEarlierErasure({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })

        // WHEN: the server starts again
        await startServerWithSchema(historyDeskApp as never, { databaseEngine: dialect })
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })

        // THEN: both runs are emptied soon after, and Omar's are as they were
        await expect
          .poll(async () => (await deskRun(request, staged.mias.waiting.id)).status)
          .toBe('cancelled')
        await expect
          .poll(async () => (await deskRun(request, staged.mias.ended.id)).valuesErasedAt ?? null)
          .not.toBeNull()
        await expectEarlierErasureHonoured(request, staged)
        await expectHistoryForgets(executeQuery, dialect, staged.miaId)
      }
    )

    test(
      'API-ACCOUNT-DELETE-096: the run sweep empties nothing for an account whose erasure is not on record, for an id that never was an account, or for a person who has an account today',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        const s = sqlFor(dialect)

        // GIVEN: two runs that still name Mia, whose account is erased
        const staged = await stageEarlierErasure({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })

        // AND: a run naming Inès, whose id an erasure entry carries although her account is open
        await postWebhook(request, 'log-call', { topic: 'Keys' })
        await recordErasureOf(executeQuery, dialect, staged.miaId, staged.inesId)

        // AND: a run whose starter carries an id no account ever had
        await postWebhook(request, 'log-call', { topic: 'Badges' })
        const calls = await settledRuns(request, ['log-call'], 4)
        const about = (topic: string) =>
          calls.find((run) => JSON.stringify(run.triggerData).includes(topic))!
        const imported = about('Badges')
        await executeQuery(
          `UPDATE ${s.sys('automation_runs')} SET trigger_data = ${stored(imported.triggerData).replaceAll(staged.inesId, 'imported-7781')} WHERE id = ${lit(imported.id)}`
        )

        // AND: Omar's account row is missing, with no erasure on record
        await executeQuery(`DELETE FROM ${s.auth('user')} WHERE id = ${lit(staged.omarId)}`)
        const kept = await Promise.all(
          [about('Keys').id, imported.id, staged.omars.ended.id, staged.omars.waiting.id].map(
            (id) => deskRun(request, id)
          )
        )
        expect(JSON.stringify(kept[1]!.triggerData)).toContain('imported-7781')

        // WHEN: the daily sweep runs
        await sweepRuns(request)

        // THEN: Mia's runs are emptied, and the four others are as they were
        await expectEarlierErasureHonoured(request, staged)
        for (const run of kept) {
          const after = await deskRun(request, run.id)
          expect(after.status).toBe(run.status)
          expectUntouched(after, run)
        }
      }
    )

    // Having once written in a thread empties none of its later runs. Her address leaves the list,
    // and every copy of it (DEC-2059, 9).
    test(
      'API-ACCOUNT-DELETE-097: a run that only lists the erased person among a thread’s participants loses her address and keeps the other participants, its values, steps and timings, a waiting one goes on without her, and the daily sweep does the same after an earlier erasure',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: Mia, Inès then Omar write in the thread of visit 1; Inès then Omar in that of visit 2
        const { miaId } = await bootVisitDesk(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            dialect,
          },
          threadDeskApp
        )
        for (const [email, visit, body] of [
          ['mia@desk.example', 1, 'The boiler leaks'],
          ['ines@desk.example', 1, 'A plumber comes at noon'],
          ['omar@desk.example', 1, 'The boiler is repaired'],
          ['ines@desk.example', 2, 'The lift is stuck'],
          ['omar@desk.example', 2, 'The lift works again'],
        ] as const) {
          await signIn({ email, password: 'DeletePassword123!' })
          await commentVisit(request, visit, body)
        }
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })

        // AND (control): Omar's runs about visit 1 list Mia and Inès, those about visit 2 Inès alone
        const told = await settledRuns(request, ['tell-thread'], 5)
        const filed = await settledRuns(request, ['file-thread'], 5)
        const waiting = await settledRuns(request, ['tell-thread-tomorrow'], 5, ['waiting-delay'])
        const listing = [told, filed, waiting].map((runs) => runHolding(runs, 'boiler is repaired'))
        const [toldRun, filedRun, waitingRun] = listing as [DeskRun, DeskRun, DeskRun]
        const others = [told, filed, waiting].map((runs) => runHolding(runs, 'lift works again'))
        expect(participantsOf(toldRun).toSorted()).toEqual([
          'ines@desk.example',
          'mia@desk.example',
        ])
        expect(participantsOf(others[0]!)).toEqual(['ines@desk.example'])
        for (const run of [toldRun, filedRun]) {
          expect(JSON.stringify(run.steps)).toContain('mia@desk.example')
        }
        const putBack = await recordedRuns(executeQuery, dialect, [toldRun.id])

        // WHEN: Mia's account is erased
        await eraseMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: her address is gone from the ended run, the run it handed the line to and the
        // waiting run; the comment and Inès's address are still there
        for (const run of [toldRun, filedRun, waitingRun]) {
          expectLeftWithoutMia(await deskRun(request, run.id), run)
        }
        for (const id of [toldRun.id, waitingRun.id]) {
          const after = await deskRun(request, id)
          expect(participantsOf(after)).toEqual(['ines@desk.example'])
          expect(JSON.stringify(after.triggerData)).toContain('The boiler is repaired')
        }
        for (const id of [toldRun.id, filedRun.id]) {
          const kept = JSON.stringify((await deskRun(request, id)).steps)
          expect(kept).toContain('The boiler is repaired')
          expect(kept).toContain('ines@desk.example')
        }
        await expectHistoryForgets(executeQuery, dialect, miaId)

        // AND: the runs about the other thread are left as they were
        for (const run of others) expectUntouched(await deskRun(request, run.id), run)

        // WHEN: the day passes
        await resumeParkedRuns({ request, executeQuery, dialect })

        // THEN: the four comments that were not Mia's are told, and none to her
        const notes = async () =>
          (await executeQuery('SELECT note FROM follow_ups')).rows.map((row) => String(row['note']))
        await expect.poll(notes).toHaveLength(4)
        const repaired = (await notes()).find((note) => note.includes('boiler is repaired'))
        expect(repaired).toContain('ines@desk.example')
        expect((await notes()).join()).not.toContain('mia@desk.example')

        // WHEN: the ended run lists her again, as an erasure done before an upgrade left it,
        // and the daily sweep runs
        await putBack()
        expect(participantsOf(await deskRun(request, toldRun.id))).toContain('mia@desk.example')
        await sweepRuns(request)

        // THEN: her address is gone from it again, and the rest is there
        const swept = await deskRun(request, toldRun.id)
        expectLeftWithoutMia(swept, toldRun)
        expect(participantsOf(swept)).toEqual(['ines@desk.example'])
        expect(JSON.stringify(swept.steps)).toContain('The boiler is repaired')
      }
    )

    // Approving or rejecting a waiting call puts a line in the activity. The line
    // stays; who decided is read from the account and leaves with it, on every server
    // of the app, the one that ran the erasure or another (DEC-2083).
    test(
      'API-ACCOUNT-DELETE-098: once a person’s account is erased, by its schedule or by an administrator, the activity still tells how the calls she approved or rejected were decided and names nobody, at once and on every server, for an administrator and for whoever asked; a colleague’s decision keeps its author',
      { tag: ['@spec', '@domain:api'] },
      async ({
        page,
        request,
        startServerWithSchema,
        startPeerServer,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the refund desk, and three calls Omar asked for: Mia approves one, Léa
        // rejects one, Inès approves one
        const password = 'DeletePassword123!'
        await startServerWithSchema(refundDeskApp, { databaseEngine: dialect })
        const { ines, mia, lea, omar } = await staffRefundDesk({
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        const byMia = await askForRefunds(request)
        const byLea = await askForRefunds(request)
        const byInes = await askForRefunds(request)
        await signIn({ email: mia.email, password })
        await decideRefundCall(request, byMia, 'approve')
        await signIn({ email: lea.email, password })
        await decideRefundCall(request, byLea, 'reject')
        await signIn({ email: ines.email, password })
        await decideRefundCall(request, byInes, 'approve')

        // THEN (control): Inès reads the three decisions, each with its author
        expect(await decisionsRead(request)).toEqual({
          [byMia]: { action: 'approval.approved', actor: mia },
          [byLea]: { action: 'approval.rejected', actor: lea },
          [byInes]: { action: 'approval.approved', actor: ines },
        })

        // AND: on a second server, a decision of Mia's and one of Inès's, each with its author
        const second = await decideOnSecondServer(
          { page, request, startPeerServer, signIn },
          dialect
        )
        if (second !== undefined)
          expect(await second.read()).toEqual({
            [second.byMia]: { action: 'approval.approved', actor: mia },
            [second.byInes]: { action: 'approval.approved', actor: ines },
          })

        // WHEN: Mia's erasure falls due, and Inès removes Léa's account
        await eraseMia({ request, executeQuery, signIn, dialect, miaId: mia.id })
        const removed = await request.post('/api/auth/admin/remove-user', {
          data: { userId: lea.id },
        })
        expect(removed.status()).toBe(200)

        // THEN: Inès still reads what was decided on each call, and only her own has an author
        expect(await decisionsRead(request)).toEqual({
          [byMia]: { action: 'approval.approved', actor: null },
          [byLea]: { action: 'approval.rejected', actor: null },
          [byInes]: { action: 'approval.approved', actor: ines },
        })

        // AND: so does the second server, which did not run the erasure
        if (second !== undefined)
          expect(await second.read()).toEqual({
            [second.byMia]: { action: 'approval.approved', actor: null },
            [second.byInes]: { action: 'approval.approved', actor: ines },
          })

        // AND: Omar, who asked for the three calls, reads the same, without Inès's address
        await signIn({ email: omar.email, password })
        expect(await decisionsRead(request)).toEqual({
          [byMia]: { action: 'approval.approved', actor: null },
          [byLea]: { action: 'approval.rejected', actor: null },
          [byInes]: { action: 'approval.approved', actor: { id: ines.id, name: ines.name } },
        })
      }
    )

    // A `user` field with `allowMultiple: true` holds a list of people. No
    // foreign key can reach a list, so erasure takes her out of every list
    // naming her by an explicit edit inside the erasure transaction, and a list
    // is never left holding a dangling id.
    test(
      'API-ACCOUNT-DELETE-047: erasure removes the erased person from every user field holding several people, keeping the others in their order, and leaves a list that never named her untouched',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: shifts Inès filed, crewed by Omar, Mia and herself; by Mia alone; by Omar alone
        // WHEN: Mia's account is erased
        // THEN: Mia is gone from every crew, the others stay in order, and the stored lists hold no trace of her
        await expectErasedFromEveryCrew({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          dialect,
        })
      }
    )
  }
)

test.describe('US-ACCOUNT-ERASURE-COVERAGE what erasure removes from the AI index on SQLite', () => {
  test(
    'API-ACCOUNT-DELETE-077: on SQLite, erasure removes the AI index entries drawn from the erased person’s records, and a colleague’s entries stay',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      executeQuery,
      ai,
    }) => {
      const s = sqlFor('sqlite')
      // GIVEN: a help desk on SQLite whose support agent knows the answers
      // people write, Noah's and Mia's among them, all indexed
      await startServerWithSchema(
        {
          name: 'erasure-knowledge-desk',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'answers',
              fields: [
                { id: 1, name: 'answer', type: 'long-text', required: true },
                { id: 2, name: 'author', type: 'created-by' },
              ],
              permissions: { read: 'authenticated', create: 'authenticated' },
            },
          ],
          agents: [
            {
              name: 'support-agent',
              role: 'member',
              systemPrompt: 'Answer using the help desk answers.',
              knowledge: { tables: [{ table: 'answers', fields: ['answer'] }] },
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      await ai.seedEmbedding('noah-marker', [1.0, 0.1, 0.0])
      await ai.seedEmbedding('mia-marker', [0.1, 1.0, 0.0])
      await createAuthenticatedAdmin({
        email: 'ines@desk.example',
        password: 'DeletePassword123!',
        name: 'Inès Garnier',
      })
      await createAuthenticatedUser({
        email: 'noah@desk.example',
        password: 'DeletePassword123!',
        name: 'Noah Perrin',
      })
      expect(
        (
          await request.post('/api/tables/1/records', {
            data: { fields: { answer: 'noah-marker Invoices go out on the first Monday.' } },
          })
        ).status()
      ).toBe(201)
      const { user: mia } = await createAuthenticatedUser({
        email: 'mia@desk.example',
        password: 'DeletePassword123!',
        name: 'Mia Laurent',
      })
      expect(
        (
          await request.post('/api/tables/1/records', {
            data: { fields: { answer: 'mia-marker Call me at home on 07700 900461.' } },
          })
        ).status()
      ).toBe(201)
      await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
      expect((await request.post('/api/ai/rag/rebuild', { data: {} })).status()).toBe(200)
      const indexedWith = async (marker: string) =>
        count(
          (
            await executeQuery(
              `SELECT count(*) AS n FROM ${s.sys('ai_embeddings')} WHERE content LIKE ${lit(`%${marker}%`)}`
            )
          ).rows[0]?.n
        )
      await expect.poll(() => indexedWith('mia-marker')).toBeGreaterThan(0)
      expect(await indexedWith('noah-marker')).toBeGreaterThan(0)

      // WHEN: Mia's account is erased
      await signIn({ email: 'mia@desk.example', password: 'DeletePassword123!' })
      expect(
        (await request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      await executeQuery(
        `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(mia.id)}`
      )
      expect(
        (await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })).status()
      ).toBe(200)

      // THEN: no AI index entry holds what she wrote, once the index has caught up
      await expect.poll(() => indexedWith('mia-marker'), { timeout: 10_000 }).toBe(0)
      expect(await indexedWith('mia-marker')).toBe(0)
      expect(await indexedWith('07700 900461')).toBe(0)

      // AND: Noah's entry stays
      expect(await indexedWith('noah-marker')).toBeGreaterThan(0)
    }
  )
})
