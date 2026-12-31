/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { defaultDialect } from '@/specs/fixtures/default-database'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'

/**
 * E2E Tests for Admin Internals (Auth + System pgSchemas) as Read-Only MCP Tools
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-internals.md
 *
 * Validates the InternalTableRegistry surface: admin sees auth/system tables
 * read-only, member/viewer never see them, denylisted columns are stripped
 * from results, and the `MCP_EXPOSE_INTERNALS=false` toggle hides the entire
 * internal surface even from admins. Also asserts the reserved-prefix
 * cross-validator rejects user-defined tables named `auth_*` / `system_*`.
 */

/**
 * APP-AI-MCP-INTERNALS-011: the reserved `auth_` / `system_` prefix is judged on the name a table
 * is stored under. `System Activity Logs` is stored as `system_activity_logs` — on SQLite, the
 * engine's own activity-log table — and its MCP tools would be `crm_system_activity_logs_*`, the
 * internals tools' names.
 */
const expectStoredReservedPrefixToFailDecode = async (
  startServerWithSchema: Parameters<Parameters<typeof test>[2]>[0]['startServerWithSchema']
): Promise<void> => {
  for (const [name, stored] of [
    ['System Activity Logs', 'system_activity_logs'],
    ['Auth User', 'auth_user'],
  ] as const) {
    await expect(
      startServerWithSchema({
        name: 'crm',
        tables: [{ name, fields: [{ name: 'note', type: 'single-line-text' }] }],
      })
    ).rejects.toThrow(new RegExp(`stored as '${stored}'.*reserved prefix`))
  }
}

type InternalsFixtures = Parameters<Parameters<typeof test>[2]>[0]

/**
 * APP-AI-MCP-INTERNALS-012: every internal list tool an admin is shown answers with rows — never
 * `Internal query failed`. The migration history, migration log and schema checksum tools are
 * matched by their suffix, so the spec holds whichever tool name they keep.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectEveryInternalListToolToAnswer = async (
  {
    startServerWithSchema,
    mcpClient,
    createAuthenticatedAdmin,
    createApiKey,
  }: Pick<
    InternalsFixtures,
    'startServerWithSchema' | 'mcpClient' | 'createAuthenticatedAdmin' | 'createApiKey'
  >,
  dialect: 'sqlite' | 'postgres'
): Promise<void> => {
  // GIVEN: an admin connected to the MCP server
  await startServerWithSchema(
    { name: 'crm', auth: MCP_AUTH },
    { databaseEngine: dialect, env: { MCP_ENABLED: 'true' } }
  )
  await createAuthenticatedAdmin()
  const adminKey = await createApiKey({ name: 'mcp-admin' })
  await mcpClient.connect('http', asApiKey(adminKey.key))

  // WHEN: the admin lists the internal tools
  const { tools } = await mcpClient.listTools()
  const listTools = tools
    .map((tool) => tool.name)
    .filter((name) => /^crm_(auth|system)_.+_list$/.test(name))

  // THEN: the migration history, the migration log and the schema checksum are among them
  for (const suffix of ['migration_history_list', 'migration_log_list', 'schema_checksum_list']) {
    expect(
      listTools.some((name) => name.endsWith(suffix)),
      `no internal tool ends in ${suffix} (${dialect})`
    ).toBe(true)
  }

  // AND: each one answers a list of rows, not an error
  for (const name of listTools) {
    const response = await mcpClient.callToolRaw(name, { limit: 5 })
    expect('error' in response ? response.error : undefined, `${name} (${dialect})`).toBeUndefined()
    const text = ('result' in response ? response.result.content : [])
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('')
    expect(Array.isArray(JSON.parse(text)), `${name} did not answer a list (${dialect})`).toBe(true)
  }
}

/** Tool-call ledger rows for `toolName`, oldest first. */
const ledgerRowsFor = async (
  executeQuery: InternalsFixtures['executeQuery'],
  toolName: string
): Promise<ReadonlyArray<{ caller_role: string; error_message: string | null }>> => {
  const { rows } = await executeQuery(
    'SELECT caller_role, error_message FROM system.ai_tool_calls WHERE tool_name = $1 ORDER BY created_at',
    [toolName]
  )
  return rows
}

/** How many rows the tool-call ledger holds. */
const ledgerSize = async (executeQuery: InternalsFixtures['executeQuery']): Promise<number> => {
  const { rows } = await executeQuery('SELECT count(*)::int AS n FROM system.ai_tool_calls')
  return Number(rows[0]!.n)
}

/**
 * APP-AI-MCP-INTERNALS-013: an internal list and an internal read each write
 * one ledger row naming the tool and the admin role, with no error.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectInternalReadsToBeLedgered = async (
  { mcpClient, executeQuery }: Pick<InternalsFixtures, 'mcpClient' | 'executeQuery'>,
  adminId: string
): Promise<void> => {
  // WHEN: the admin lists users, then reads their own user row
  await mcpClient.callTool('crm_auth_user_list', { limit: 5 })
  await mcpClient.callTool('crm_auth_user_read', { id: adminId })

  // THEN: each call left exactly one ledger row, attributed to the admin role
  for (const toolName of ['crm_auth_user_list', 'crm_auth_user_read']) {
    const rows = await ledgerRowsFor(executeQuery, toolName)
    expect(rows, toolName).toEqual([{ caller_role: 'admin', error_message: null }])
  }
}

/**
 * APP-AI-MCP-INTERNALS-014: reading the ledger through its own list tool does
 * not grow it. The POSITIVE CONTROL comes first: an internal read just before
 * it must have written its row, or the unchanged size below would hold on a
 * server that audits nothing at all.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectLedgerReadNotToGrowLedger = async ({
  mcpClient,
  executeQuery,
}: Pick<InternalsFixtures, 'mcpClient' | 'executeQuery'>): Promise<void> => {
  // GIVEN (control): an internal read writes its ledger row
  await mcpClient.callTool('crm_system_activity_logs_list', { limit: 5 })
  expect(await ledgerRowsFor(executeQuery, 'crm_system_activity_logs_list')).toHaveLength(1)
  const sizeBefore = await ledgerSize(executeQuery)

  // WHEN: the admin reads the ledger through its own list tool
  await mcpClient.callTool('crm_system_ai_tool_calls_list', { limit: 10 })

  // THEN: the ledger is the size it was, and holds no row for that read
  expect(await ledgerSize(executeQuery)).toBe(sizeBefore)
  expect(await ledgerRowsFor(executeQuery, 'crm_system_ai_tool_calls_list')).toEqual([])
}

// ── Ordered, filtered and paged internal lists (APP-AI-MCP-INTERNALS-015..024) ──

/**
 * A CRM with two webhook automations: one that succeeds, one that fails. The
 * run history the list specs read is REAL — every run is started through its
 * webhook — and the one database write is the backdating a spec cannot provoke
 * in a test's lifetime.
 */
const RUN_HISTORY_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  automations: [
    {
      name: 'sync-invoices',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'pushToLedger',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { pushed: 3 } }' },
        },
      ],
    },
    {
      name: 'charge-renewals',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'chargeCard',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: 'async function execute() { throw new Error("card declined (insufficient_funds)") }',
          },
        },
      ],
    },
  ],
} as const

/** The run ids of {@link seedInternalRunHistory}, by their place in the story. */
interface InternalRunHistory {
  /** `sync-invoices`, succeeded, within the last hour. Started first. */
  readonly firstSyncId: string
  /** `charge-renewals`, failed, BACKDATED three hours. Started second. */
  readonly staleFailedId: string
  /** `charge-renewals`, failed, within the last hour. Started third. */
  readonly recentFailedId: string
  /** `sync-invoices`, succeeded, within the last hour. Started last. */
  readonly lastSyncId: string
}

/**
 * The run table as each engine stores it: PostgreSQL namespaces it under
 * `system`, SQLite has no schemas and flattens the namespace into a prefix.
 */
const runsTable = (dialect: 'sqlite' | 'postgres'): string =>
  dialect === 'sqlite' ? 'system_automation_runs' : 'system.automation_runs'

/** The id of the run persisted last. */
const latestRunId = async (
  executeQuery: InternalsFixtures['executeQuery'],
  dialect: 'sqlite' | 'postgres'
): Promise<string> => {
  const { rows } = await executeQuery(
    `SELECT id FROM ${runsTable(dialect)} ORDER BY created_at DESC LIMIT 1`
  )
  return String(rows[0]!.id)
}

/** The status of the run persisted last. */
const latestRunStatus = async (
  executeQuery: InternalsFixtures['executeQuery'],
  dialect: 'sqlite' | 'postgres'
): Promise<string> => {
  const { rows } = await executeQuery(
    `SELECT status FROM ${runsTable(dialect)} ORDER BY created_at DESC LIMIT 1`
  )
  return String(rows[0]?.status)
}

/**
 * Move one run three hours into the past. `timestamptz` on PostgreSQL, epoch
 * milliseconds on SQLite — the one statement of the seed that differs by engine.
 */
const backdateRunThreeHours = async (
  executeQuery: InternalsFixtures['executeQuery'],
  dialect: 'sqlite' | 'postgres',
  runId: string
): Promise<void> => {
  if (dialect === 'sqlite') {
    await executeQuery(
      `UPDATE system_automation_runs SET created_at = created_at - 10800000 WHERE id = ?`,
      [runId]
    )
    return
  }
  await executeQuery(
    `UPDATE system.automation_runs
        SET created_at = now() - interval '3 hours',
            started_at = now() - interval '3 hours',
            completed_at = now() - interval '3 hours'
      WHERE id = $1`,
    [runId]
  )
}

/**
 * Four runs started in this order: a sync, a failed charge, a failed charge, a
 * sync — then the SECOND one is backdated three hours. Newest-first is therefore
 * last sync, recent failure, first sync, stale failure: neither the insertion
 * order nor its reverse, so a list that is merely unordered cannot pass.
 */
const seedInternalRunHistory = async (
  request: InternalsFixtures['page']['request'],
  executeQuery: InternalsFixtures['executeQuery'],
  dialect: 'sqlite' | 'postgres'
): Promise<InternalRunHistory> => {
  await request.post('/api/automations/sync-invoices/webhook', { data: { batch: 'INV-0412' } })
  const firstSyncId = await latestRunId(executeQuery, dialect)
  await request.post('/api/automations/charge-renewals/webhook', {
    data: { customer: 'Hartley and Sons' },
  })
  const staleFailedId = await latestRunId(executeQuery, dialect)
  await request.post('/api/automations/charge-renewals/webhook', {
    data: { customer: 'Mia Keller' },
  })
  const recentFailedId = await latestRunId(executeQuery, dialect)
  await request.post('/api/automations/sync-invoices/webhook', { data: { batch: 'INV-0415' } })
  const lastSyncId = await latestRunId(executeQuery, dialect)
  await backdateRunThreeHours(executeQuery, dialect, staleFailedId)
  return { firstSyncId, staleFailedId, recentFailedId, lastSyncId }
}

/** The rows a list tool answered, parsed from its text parts. */
const rowsOf = (result: {
  readonly content: ReadonlyArray<{ readonly type: string; readonly text?: string }>
}): ReadonlyArray<Record<string, unknown>> =>
  JSON.parse(
    result.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text ?? '')
      .join('')
  ) as ReadonlyArray<Record<string, unknown>>

/** The ids of the rows a list tool answered, in answer order. */
const idsOf = (result: Parameters<typeof rowsOf>[0]): ReadonlyArray<string> =>
  rowsOf(result).map((row) => String(row['id']))

/** The JSON-RPC error a refused call answered, or `undefined` when it answered rows. */
const refusalOf = async (
  mcpClient: InternalsFixtures['mcpClient'],
  name: string,
  args: Record<string, unknown>
): Promise<{ readonly code: number; readonly message: string } | undefined> => {
  const response = await mcpClient.callToolRaw(name, args)
  return 'error' in response ? response.error : undefined
}

/** Boot the run-history app, connect an admin, and seed the four runs. */
const bootWithRunHistory = async (
  {
    startServerWithSchema,
    createAuthenticatedAdmin,
    createApiKey,
    mcpClient,
    page,
    executeQuery,
  }: Pick<
    InternalsFixtures,
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'createApiKey'
    | 'mcpClient'
    | 'page'
    | 'executeQuery'
  >,
  dialect?: 'sqlite' | 'postgres'
): Promise<InternalRunHistory> => {
  // No engine named keeps the run's default, and the seed SQL follows it.
  await startServerWithSchema(RUN_HISTORY_APP, {
    ...(dialect === undefined ? {} : { databaseEngine: dialect }),
    env: { MCP_ENABLED: 'true' },
  })
  await createAuthenticatedAdmin({
    email: 'ines@crm.example',
    password: 'AdminPass123!',
    name: 'Ines Duval',
  })
  const adminKey = await createApiKey({ name: 'mcp-admin' })
  await mcpClient.connect('http', asApiKey(adminKey.key))
  return seedInternalRunHistory(page.request, executeQuery, dialect ?? defaultDialect())
}

/**
 * APP-AI-MCP-INTERNALS-015: a raw list answers newest-first by the table's time
 * column, not in whatever order the engine happens to scan.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectRunsListNewestFirst = async (
  mcpClient: InternalsFixtures['mcpClient'],
  history: InternalRunHistory
): Promise<void> => {
  const result = await mcpClient.callTool('crm_system_automation_runs_list', { limit: 10 })
  expect(idsOf(result)).toEqual([
    history.lastSyncId,
    history.recentFailedId,
    history.firstSyncId,
    history.staleFailedId,
  ])
}

/**
 * APP-AI-MCP-INTERNALS-016: a table with no time column falls back to its
 * primary key, descending — and refuses a `since`, which it has nothing to
 * apply to, rather than ignoring it.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectPrimaryKeyFallbackOrder = async ({
  mcpClient,
  executeQuery,
  createAuthenticatedUser,
}: Pick<
  InternalsFixtures,
  'mcpClient' | 'executeQuery' | 'createAuthenticatedUser'
>): Promise<void> => {
  // GIVEN: two enrolments in two-factor authentication, inserted in id order
  const first = await createAuthenticatedUser({
    email: 'noor@crm.example',
    password: 'SuperSecret123!',
    name: 'Noor Haddad',
  })
  const second = await createAuthenticatedUser({
    email: 'tomas@crm.example',
    password: 'SuperSecret123!',
    name: 'Tomas Lindqvist',
  })
  await executeQuery(
    `INSERT INTO auth.two_factor (id, user_id, secret, backup_codes)
     VALUES ('tf-0001', $1, 'JBSWY3DPEHPK3PXP', '["4821-0937"]'),
            ('tf-0002', $2, 'KRSXG5CTMVRXEZLU', '["7714-3302"]')`,
    [first.user.id, second.user.id]
  )

  // WHEN: the admin lists them
  const result = await mcpClient.callTool('crm_auth_two_factor_list', { limit: 10 })

  // THEN: the higher primary key comes first
  expect(idsOf(result).filter((id) => id.startsWith('tf-'))).toEqual(['tf-0002', 'tf-0001'])

  // AND: a `since` on a table with no time column is refused, not ignored
  const refusal = await refusalOf(mcpClient, 'crm_auth_two_factor_list', {
    since: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  })
  expect(refusal?.code).toBe(-32_602)
}

/**
 * APP-AI-MCP-INTERNALS-017: `since` keeps the rows at or after an ISO instant,
 * still newest-first; a value that is not an instant is refused.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectSinceFilter = async (
  mcpClient: InternalsFixtures['mcpClient'],
  history: InternalRunHistory
): Promise<void> => {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const result = await mcpClient.callTool('crm_system_automation_runs_list', {
    since: oneHourAgo,
    limit: 10,
  })
  expect(idsOf(result)).toEqual([history.lastSyncId, history.recentFailedId, history.firstSyncId])

  const refusal = await refusalOf(mcpClient, 'crm_system_automation_runs_list', {
    since: 'the last hour',
  })
  expect(refusal?.code).toBe(-32_602)
}

/**
 * APP-AI-MCP-INTERNALS-018: `where` keeps the rows whose named columns EQUAL
 * the given values, and composes with `since` — "failed runs in the last hour".
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectWhereEqualityFilter = async (
  mcpClient: InternalsFixtures['mcpClient'],
  history: InternalRunHistory
): Promise<void> => {
  const failed = await mcpClient.callTool('crm_system_automation_runs_list', {
    where: { status: 'failed' },
    limit: 10,
  })
  expect(idsOf(failed)).toEqual([history.recentFailedId, history.staleFailedId])

  const failedLastHour = await mcpClient.callTool('crm_system_automation_runs_list', {
    where: { status: 'failed' },
    since: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    limit: 10,
  })
  expect(idsOf(failedLastHour)).toEqual([history.recentFailedId])
}

/**
 * APP-AI-MCP-INTERNALS-019: `where` cannot name a denylisted column, in either
 * spelling, and the refusal is word for word the one an unknown column gets. A
 * filter that answered a row for the right session token and none for a wrong
 * one would be an oracle for the very value the denylist withholds.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectWhereRefusesSecretColumns = async ({
  mcpClient,
  executeQuery,
}: Pick<InternalsFixtures, 'mcpClient' | 'executeQuery'>): Promise<void> => {
  // GIVEN: a real session token, read straight from the store
  const { rows } = await executeQuery('SELECT token FROM auth.session LIMIT 1')
  const realToken = String(rows[0]!.token)

  // WHEN: the admin filters sessions on the token, right and wrong, on the IP
  // address, and on a column that does not exist
  const onRealToken = await refusalOf(mcpClient, 'crm_auth_session_list', {
    where: { token: realToken },
  })
  const onWrongToken = await refusalOf(mcpClient, 'crm_auth_session_list', {
    where: { token: 'not-a-session-token' },
  })
  const onIpAddress = await refusalOf(mcpClient, 'crm_auth_session_list', {
    where: { ipAddress: '203.0.113.42' },
  })
  const onUnknownColumn = await refusalOf(mcpClient, 'crm_auth_session_list', {
    where: { favourite_colour: 'teal' },
  })

  // THEN: every one is refused as invalid params, with one and the same message
  for (const refusal of [onRealToken, onWrongToken, onIpAddress, onUnknownColumn]) {
    expect(refusal?.code).toBe(-32_602)
  }
  expect(
    new Set([onRealToken, onWrongToken, onIpAddress, onUnknownColumn].map((r) => r?.message)).size
  ).toBe(1)

  // AND: the refusal echoes no token and no SQL
  expect(onRealToken?.message).not.toContain(realToken)
  expect(onUnknownColumn?.message).not.toMatch(/select|from |column .* does not exist/i)
}

/**
 * APP-AI-MCP-INTERNALS-020: `after` — the id of the last row of the previous
 * page — continues the same order without overlap or gap, composes with
 * `where`, and runs dry on an empty page.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectAfterCursorPaging = async (
  mcpClient: InternalsFixtures['mcpClient'],
  history: InternalRunHistory
): Promise<void> => {
  const pageOne = idsOf(await mcpClient.callTool('crm_system_automation_runs_list', { limit: 2 }))
  expect(pageOne).toEqual([history.lastSyncId, history.recentFailedId])

  const pageTwo = idsOf(
    await mcpClient.callTool('crm_system_automation_runs_list', { limit: 2, after: pageOne[1] })
  )
  expect(pageTwo).toEqual([history.firstSyncId, history.staleFailedId])

  const pageThree = idsOf(
    await mcpClient.callTool('crm_system_automation_runs_list', { limit: 2, after: pageTwo[1] })
  )
  expect(pageThree).toEqual([])

  const failedAfterRecent = idsOf(
    await mcpClient.callTool('crm_system_automation_runs_list', {
      where: { status: 'failed' },
      after: history.recentFailedId,
      limit: 10,
    })
  )
  expect(failedAfterRecent).toEqual([history.staleFailedId])
}

/** The four system tables this slice adds to the internals registry. */
const ADDED_INTERNAL_TABLES = [
  'automation_approval_requests',
  'automation_pauses',
  'form_submissions',
  'links',
] as const

/**
 * APP-AI-MCP-INTERNALS-021: the approval requests, the pauses, the form
 * submissions and the links each get a list and a read tool, and each list
 * answers rows; the connection token tables get none.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectAddedInternalTables = async ({
  mcpClient,
  executeQuery,
}: Pick<InternalsFixtures, 'mcpClient' | 'executeQuery'>): Promise<void> => {
  // GIVEN: one pause, so at least one of the four lists is not empty
  await executeQuery(
    "INSERT INTO system.automation_pauses (automation_name, reason) VALUES ('charge-renewals', 'Card processor incident INC-2207')"
  )

  // WHEN: the admin lists the tools
  const { tools } = await mcpClient.listTools()
  const names = tools.map((tool) => tool.name)

  // THEN: each added table has its list and read tool, and nothing else
  for (const table of ADDED_INTERNAL_TABLES) {
    expect(names).toContain(`crm_system_${table}_list`)
    expect(names).toContain(`crm_system_${table}_read`)
    expect(names.filter((name) => name.startsWith(`crm_system_${table}_`))).toHaveLength(2)
  }

  // AND: each list answers a list of rows; the pause is there
  for (const table of ADDED_INTERNAL_TABLES) {
    const response = await mcpClient.callToolRaw(`crm_system_${table}_list`, { limit: 5 })
    expect('error' in response ? response.error : undefined, table).toBeUndefined()
  }
  const pauses = rowsOf(await mcpClient.callTool('crm_system_automation_pauses_list', {}))
  expect(pauses.map((row) => row['reason'])).toContain('Card processor incident INC-2207')

  // AND: no tool reads a connection token table
  expect(names.filter((name) => /connection(_app)?_tokens/.test(name))).toEqual([])
}

/**
 * APP-AI-MCP-INTERNALS-022: a form submission is listed without its share token, its IP address,
 * its IP hash or its user agent — the row itself, with its form name and status, still reaches
 * the admin. Its body is -033's (DEC-312).
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectFormSubmissionSecretsStripped = async ({
  mcpClient,
  executeQuery,
}: Pick<InternalsFixtures, 'mcpClient' | 'executeQuery'>): Promise<void> => {
  // GIVEN: a contact-form submission carrying every withheld column
  await executeQuery(
    `INSERT INTO system.form_submissions
       (id, form_name, status, data, share_token, ip_address, submitter_ip_hash, user_agent)
     VALUES ('sub-7f3a', 'contact', 'done', '{"message":"Please call me back about the renewal"}'::jsonb,
             'shr_live_9b1e44c0a7', '203.0.113.42', 'iph_5d2c81f0', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6)')`
  )

  // WHEN: the admin lists submissions
  const result = await mcpClient.callTool('crm_system_form_submissions_list', { limit: 10 })
  const row = rowsOf(result).find((candidate) => candidate['id'] === 'sub-7f3a')

  // THEN: the row is there with its form name and its status
  expect(row?.['form_name']).toBe('contact')
  expect(row?.['status']).toBe('done')

  // AND: none of the four withheld values, under either spelling of its key
  const text = JSON.stringify(rowsOf(result))
  for (const value of ['shr_live_9b1e44c0a7', '203.0.113.42', 'iph_5d2c81f0', 'Mozilla/5.0']) {
    expect(text).not.toContain(value)
  }
  for (const key of [
    'share_token',
    'shareToken',
    'ip_address',
    'ipAddress',
    'submitter_ip_hash',
    'submitterIpHash',
    'user_agent',
    'userAgent',
  ]) {
    expect(Object.keys(row ?? {})).not.toContain(key)
  }
}

/** The text a tool answered, its parts joined. */
const answerTextOf = (result: {
  readonly content: ReadonlyArray<{ readonly type: string; readonly text?: string }>
}): string =>
  result.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('')

/**
 * Assert that `where` on each of `columns` is refused as invalid params with
 * exactly the message a column that does not exist gets — an equality filter on
 * a withheld column is an oracle for its value (APP-AI-MCP-INTERNALS-019).
 */
const expectWhereRefusedLikeUnknownColumn = async (
  mcpClient: InternalsFixtures['mcpClient'],
  toolName: string,
  filters: ReadonlyArray<Record<string, unknown>>
): Promise<void> => {
  const onUnknownColumn = await refusalOf(mcpClient, toolName, {
    where: { favourite_colour: 'teal' },
  })
  expect(onUnknownColumn?.code).toBe(-32_602)
  for (const where of filters) {
    const refusal = await refusalOf(mcpClient, toolName, { where })
    expect(refusal, `${toolName} where ${Object.keys(where).join()}`).toEqual(onUnknownColumn)
  }
}

/**
 * APP-AI-MCP-INTERNALS-033: a submission's body — `data` for a form,
 * `submitted_data` for a share link — and its guest email are answered by
 * neither the raw submissions list nor the raw read, and `where` on any of them
 * is refused like an unknown column (DEC-312). A body is read through the admin
 * submission read with `reveal`, behind its own rule and its critical event.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectFormSubmissionBodiesWithheld = async ({
  mcpClient,
  executeQuery,
}: Pick<InternalsFixtures, 'mcpClient' | 'executeQuery'>): Promise<void> => {
  // GIVEN: a guest's contact-form submission and a share-link quote request
  await executeQuery(
    `INSERT INTO system.form_submissions (id, form_name, status, data, guest_email)
     VALUES ('sub-9c21', 'contact', 'new',
             '{"message":"Please call me about the overdue invoice 4471"}'::jsonb,
             'harriet.vance@guest.example')`
  )
  await executeQuery(
    `INSERT INTO system.form_submissions (id, page_name, table_name, submitted_data)
     VALUES ('sub-share-55', 'quote', 'quotes',
             '{"budget":"Around 12k for the kitchen refit"}'::jsonb)`
  )
  const withheld = ['overdue invoice 4471', 'harriet.vance@guest.example', 'kitchen refit'] as const
  const withheldKeys = ['data', 'submitted_data', 'submittedData', 'guest_email', 'guestEmail']

  // WHEN: the admin lists the submissions, and reads each one
  const listed = await mcpClient.callTool('crm_system_form_submissions_list', { limit: 10 })
  const contactRead = await mcpClient.callTool('crm_system_form_submissions_read', {
    id: 'sub-9c21',
  })
  const quoteRead = await mcpClient.callTool('crm_system_form_submissions_read', {
    id: 'sub-share-55',
  })

  // THEN: both rows reach the admin, with what identifies them
  const rows = rowsOf(listed)
  expect(rows.find((row) => row['id'] === 'sub-9c21')?.['form_name']).toBe('contact')
  expect(rows.find((row) => row['id'] === 'sub-share-55')?.['page_name']).toBe('quote')
  expect(answerTextOf(contactRead)).toContain('sub-9c21')
  expect(answerTextOf(quoteRead)).toContain('quote')

  // AND: no body and no guest email, in the list or in either read
  for (const answer of [listed, contactRead, quoteRead]) {
    const text = answerTextOf(answer)
    for (const value of withheld) {
      expect(text).not.toContain(value)
    }
  }
  for (const row of rows) {
    for (const key of withheldKeys) {
      expect(Object.keys(row)).not.toContain(key)
    }
  }

  // AND: a filter on any of them is refused exactly like an unknown column
  await expectWhereRefusedLikeUnknownColumn(mcpClient, 'crm_system_form_submissions_list', [
    { data: 'Please call me about the overdue invoice 4471' },
    { submitted_data: 'Around 12k for the kitchen refit' },
    { submittedData: 'Around 12k for the kitchen refit' },
    { guest_email: 'harriet.vance@guest.example' },
    { guestEmail: 'someone.else@guest.example' },
  ])
}

/**
 * APP-AI-MCP-INTERNALS-034: an approval request is listed and read without
 * `action_payload` — the field values of the record write an agent proposed —
 * and `where` on it is refused like an unknown column (DEC-312). The
 * approver-facing `message` stays: it is written to be shown.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectApprovalPayloadWithheld = async ({
  mcpClient,
  executeQuery,
}: Pick<InternalsFixtures, 'mcpClient' | 'executeQuery'>): Promise<void> => {
  // GIVEN: a billing agent waiting for approval to change a customer's bank details
  await executeQuery(
    `INSERT INTO system.automation_approval_requests
       (id, step_index, status, agent_name, origin, message, action_payload)
     VALUES ('apr-31', 0, 'pending', 'billing-agent', '{"kind":"automation"}'::jsonb,
             'Approve the bank details change for customer 88',
             '{"action":"update","table":"customers","recordId":"88","fields":{"iban":"FR76 3000 6000 0112 3456 7890 189"}}'::jsonb)`
  )

  // WHEN: the admin lists the approval requests, and reads this one
  const listed = await mcpClient.callTool('crm_system_automation_approval_requests_list', {
    limit: 10,
  })
  const read = await mcpClient.callTool('crm_system_automation_approval_requests_read', {
    id: 'apr-31',
  })

  // THEN: the request reaches the admin with its agent, status and message
  const row = rowsOf(listed).find((candidate) => candidate['id'] === 'apr-31')
  expect(row?.['agent_name']).toBe('billing-agent')
  expect(row?.['status']).toBe('pending')
  expect(row?.['message']).toBe('Approve the bank details change for customer 88')
  expect(answerTextOf(read)).toContain('billing-agent')

  // AND: the proposed write is in neither answer, under either spelling of its key
  for (const answer of [listed, read]) {
    expect(answerTextOf(answer)).not.toContain('FR76 3000 6000')
  }
  expect(Object.keys(row ?? {})).not.toContain('action_payload')
  expect(Object.keys(row ?? {})).not.toContain('actionPayload')

  // AND: a filter on it is refused exactly like an unknown column
  await expectWhereRefusedLikeUnknownColumn(
    mcpClient,
    'crm_system_automation_approval_requests_list',
    [{ action_payload: 'update' }, { actionPayload: 'update' }]
  )
}

/**
 * APP-AI-MCP-INTERNALS-023: a link is listed without its password hash; its
 * slug and destination still reach the admin.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectLinkPasswordHashStripped = async ({
  mcpClient,
  executeQuery,
}: Pick<InternalsFixtures, 'mcpClient' | 'executeQuery'>): Promise<void> => {
  // GIVEN: a password-gated link
  await executeQuery(
    `INSERT INTO system.links (id, slug, destination, password_hash)
     VALUES ('lnk-41', 'spring-offer', 'https://crm.example/offers/spring',
             '$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo')`
  )

  // WHEN: the admin lists links
  const result = await mcpClient.callTool('crm_system_links_list', { limit: 10 })
  const row = rowsOf(result).find((candidate) => candidate['id'] === 'lnk-41')

  // THEN: the link is there by slug and destination, without its hash
  expect(row?.['slug']).toBe('spring-offer')
  expect(row?.['destination']).toBe('https://crm.example/offers/spring')
  expect(Object.keys(row ?? {})).not.toContain('password_hash')
  expect(Object.keys(row ?? {})).not.toContain('passwordHash')
  expect(JSON.stringify(rowsOf(result))).not.toContain('$argon2id$')
}

/**
 * APP-AI-MCP-INTERNALS-024: the raw runs list advertises `since`, `where` and
 * `after` beside `limit`, and its description names the admin read tool as
 * the preferred surface for run history.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectRawListAdvertisesFiltersAndPreferredTool = async (
  mcpClient: InternalsFixtures['mcpClient']
): Promise<void> => {
  const { tools } = await mcpClient.listTools()
  const runsList = mcpClient.findTool(tools, 'crm_system_automation_runs_list')
  expect(Object.keys(runsList?.inputSchema.properties ?? {}).toSorted()).toEqual([
    'after',
    'limit',
    'since',
    'where',
  ])
  expect(runsList?.description).toContain('crm_admin_automation_runs_list')
}

// ── Call-time refusal and typed filters (APP-AI-MCP-INTERNALS-025..027) ──

/**
 * The internal tools a client can name without `tools/list` telling it: a
 * table list, a row read, a system list, and the tool-call ledger, which has a
 * handler of its own. Every name derives from the app name and the registry.
 */
const internalCallsByName = (
  userId: string
): ReadonlyArray<readonly [string, Record<string, unknown>]> => [
  ['crm_auth_user_list', { limit: 5 }],
  ['crm_auth_user_read', { id: userId }],
  ['crm_system_activity_logs_list', { limit: 5 }],
  ['crm_system_ai_tool_calls_list', { limit: 5 }],
]

/**
 * APP-AI-MCP-INTERNALS-025: `MCP_EXPOSE_INTERNALS=false` does not merely hide
 * the internal tools from `tools/list` — an admin who calls one by its exact
 * name is refused, ledger tool included, with the very error a member gets on
 * a server that exposes them. So the switch cannot be told apart from a role.
 *
 * Two boots: internals ON first (the admin's rows are the positive control,
 * the member's refusals the reference), then OFF. Pass `freshOnFirstBoot(…)`
 * from a regression step so the first boot starts on an empty database.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectInternalsRefusedByNameWhenNotExposed = async ({
  startServerWithSchema,
  mcpClient,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  createApiKey,
}: Pick<
  InternalsFixtures,
  | 'startServerWithSchema'
  | 'mcpClient'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'createApiKey'
>): Promise<void> => {
  // GIVEN: internals exposed — the admin reads every one of the four tools
  await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
  const exposedAdmin = await createAuthenticatedAdmin({
    email: 'ines@crm.example',
    password: 'AdminPass123!',
    name: 'Ines Duval',
  })
  const exposedAdminKey = await createApiKey({ name: 'mcp-admin' })
  await mcpClient.connect('http', asApiKey(exposedAdminKey.key))
  for (const [name, args] of internalCallsByName(exposedAdmin.user.id)) {
    expect(await refusalOf(mcpClient, name, args), `${name} answered the admin`).toBeUndefined()
  }

  // AND: a member calling the same names is refused — the reference refusal
  await createAuthenticatedMember({
    email: 'malik@crm.example',
    password: 'MemberPass123!',
    name: 'Malik Osei',
  })
  const memberKey = await createApiKey({ name: 'mcp-member' })
  await mcpClient.connect('http', asApiKey(memberKey.key))
  const memberRefusals = new Map<string, { readonly code: number; readonly message: string }>()
  for (const [name, args] of internalCallsByName(exposedAdmin.user.id)) {
    const refusal = await refusalOf(mcpClient, name, args)
    expect(refusal?.code, `${name} refused the member`).toBe(-32_603)
    memberRefusals.set(name, refusal!)
  }

  // WHEN: internals are turned off, and an admin calls every tool by its exact name
  await startServerWithSchema(
    { name: 'crm', auth: MCP_AUTH },
    { env: { MCP_ENABLED: 'true', MCP_EXPOSE_INTERNALS: 'false' } }
  )
  const lockedAdmin = await createAuthenticatedAdmin({
    email: 'ana@crm.example',
    password: 'AdminPass123!',
    name: 'Ana Ribeiro',
  })
  const lockedAdminKey = await createApiKey({ name: 'mcp-admin-locked' })
  await mcpClient.connect('http', asApiKey(lockedAdminKey.key))

  // THEN: each call is refused exactly as the member's was, and answers no row
  for (const [name, args] of internalCallsByName(lockedAdmin.user.id)) {
    const response = await mcpClient.callToolRaw(name, args)
    expect('result' in response, `${name} answered an admin with internals off`).toBe(false)
    expect('error' in response ? response.error : undefined, name).toEqual(memberRefusals.get(name))
  }
}

/**
 * APP-AI-MCP-INTERNALS-026: newest-first, `since` and `after` hold on SQLite,
 * the zero-config default, where the time column is epoch milliseconds rather
 * than `timestamptz` — the same four-run story as -015, -017 and -020.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectOrderedListsOnSqlite = async (
  fixtures: Pick<
    InternalsFixtures,
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'createApiKey'
    | 'mcpClient'
    | 'page'
    | 'executeQuery'
  >
): Promise<void> => {
  // GIVEN: the four-run history, seeded on SQLite
  const history = await bootWithRunHistory(fixtures, 'sqlite')

  // WHEN / THEN: the list is newest first, `since` keeps the last hour, `after` pages it
  await expectRunsListNewestFirst(fixtures.mcpClient, history)
  await expectSinceFilter(fixtures.mcpClient, history)
  await expectAfterCursorPaging(fixtures.mcpClient, history)
}

/**
 * APP-AI-MCP-INTERNALS-027 (DEC-298): a `where` value the column's type cannot
 * hold is the caller's mistake, so it is refused as invalid params — not
 * reported as a failed query — on both engines, with one constant message that
 * repeats neither the value nor the column. A value that fits still answers.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectMistypedWhereValueRefused = async (
  {
    startServerWithSchema,
    mcpClient,
    createAuthenticatedAdmin,
    createApiKey,
  }: Pick<
    InternalsFixtures,
    'startServerWithSchema' | 'mcpClient' | 'createAuthenticatedAdmin' | 'createApiKey'
  >,
  dialect: 'sqlite' | 'postgres'
): Promise<void> => {
  // GIVEN: an admin connected, on the engine under test
  await startServerWithSchema(
    { name: 'crm', auth: MCP_AUTH },
    { databaseEngine: dialect, env: { MCP_ENABLED: 'true' } }
  )
  await createAuthenticatedAdmin({
    email: 'ines@crm.example',
    password: 'AdminPass123!',
    name: 'Ines Duval',
  })
  const adminKey = await createApiKey({ name: 'mcp-admin' })
  await mcpClient.connect('http', asApiKey(adminKey.key))

  // WHEN: the admin filters users on a value that fits its column (the control)
  const byEmail = await mcpClient.callTool('crm_auth_user_list', {
    where: { email: 'ines@crm.example' },
  })

  // THEN: it answers the one matching user
  expect(rowsOf(byEmail).map((row) => row['email'])).toEqual(['ines@crm.example'])

  // WHEN: the admin filters the verified flag on two words, and the creation time on a phrase
  const onWord = await refusalOf(mcpClient, 'crm_auth_user_list', {
    where: { emailVerified: 'yes-please' },
  })
  const onOtherWord = await refusalOf(mcpClient, 'crm_auth_user_list', {
    where: { emailVerified: 'maybe' },
  })
  const onPhrase = await refusalOf(mcpClient, 'crm_auth_user_list', {
    where: { createdAt: 'last tuesday' },
  })

  // THEN: each is refused as invalid params, with one and the same message
  for (const refusal of [onWord, onOtherWord, onPhrase]) {
    expect(refusal?.code, dialect).toBe(-32_602)
  }
  expect(new Set([onWord, onOtherWord, onPhrase].map((r) => r?.message)).size, dialect).toBe(1)

  // AND: the message is not the failed-query one, and repeats neither value nor column
  expect(onWord?.message).not.toBe('Internal query failed')
  expect(onWord?.message).not.toMatch(/yes-please|maybe|last tuesday|email_?verified|created_?at/i)
}

/**
 * APP-AI-MCP-INTERNALS-028 (DEC-298): on SQLite, where a time column is stored
 * as epoch milliseconds in an integer column, a `where` equality on it takes an
 * ISO 8601 instant — exactly as on PostgreSQL — converted to the stored
 * milliseconds before it is bound. A time column is one the table's schema
 * declares as a timestamp (`created_at`, and `started_at` too), never merely an
 * integer one (`duration_ms` still takes a number). A zone-less date-time, a
 * raw epoch-millisecond number and its numeric text are refused with the one
 * constant message of -027: one contract on both engines.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its split regression.
 */
const expectTimeWhereTakesAnInstantOnSqlite = async (
  fixtures: Pick<
    InternalsFixtures,
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'createApiKey'
    | 'mcpClient'
    | 'page'
    | 'executeQuery'
  >
): Promise<void> => {
  const { mcpClient, executeQuery } = fixtures

  // GIVEN: the four-run history on SQLite, the second run backdated three hours
  const history = await bootWithRunHistory(fixtures, 'sqlite')
  const { rows: staleRows } = await executeQuery(
    `SELECT created_at FROM system_automation_runs WHERE id = ?`,
    [history.staleFailedId]
  )
  const staleMs = Number(staleRows[0]!.created_at)
  const staleInstant = new Date(staleMs).toISOString()
  // The same instant written two hours ahead of UTC: a string comparison would miss it.
  const staleInstantInParis = new Date(staleMs + 2 * 60 * 60 * 1000)
    .toISOString()
    .replace('Z', '+02:00')

  // WHEN: the admin filters the runs on the stale run's creation instant, in both spellings
  const byInstant = await mcpClient.callTool('crm_system_automation_runs_list', {
    where: { created_at: staleInstant },
  })
  const byOffsetInstant = await mcpClient.callTool('crm_system_automation_runs_list', {
    where: { createdAt: staleInstantInParis },
  })

  // THEN: each answers exactly the stale run
  expect(idsOf(byInstant)).toEqual([history.staleFailedId])
  expect(idsOf(byOffsetInstant)).toEqual([history.staleFailedId])

  // AND: one millisecond later matches nothing — the filter is an equality, not ignored
  const oneMsLater = await mcpClient.callTool('crm_system_automation_runs_list', {
    where: { created_at: new Date(staleMs + 1).toISOString() },
  })
  expect(idsOf(oneMsLater)).toEqual([])

  // AND: a finished run's start time, a timestamp outside the ordering list, is a time column too
  const { rows: finishedRows } = await executeQuery(
    `SELECT id, started_at, duration_ms FROM system_automation_runs
      WHERE started_at IS NOT NULL AND duration_ms IS NOT NULL
      ORDER BY created_at DESC LIMIT 1`
  )
  const finished = finishedRows[0]
  expect(finished, 'a seeded run has finished').toBeDefined()
  const startedMs = Number(finished!.started_at)
  const { rows: sameStart } = await executeQuery(
    `SELECT id FROM system_automation_runs WHERE started_at = ? ORDER BY created_at DESC, id DESC`,
    [startedMs]
  )
  const byStart = await mcpClient.callTool('crm_system_automation_runs_list', {
    where: { started_at: new Date(startedMs).toISOString() },
  })
  expect(idsOf(byStart)).toEqual(sameStart.map((row) => String(row.id)))
  expect(idsOf(byStart)).toContain(String(finished!.id))

  // AND: an integer column that is not a timestamp still takes a number
  const byDuration = await mcpClient.callTool('crm_system_automation_runs_list', {
    where: { duration_ms: Number(finished!.duration_ms) },
  })
  expect(idsOf(byDuration)).toContain(String(finished!.id))

  // WHEN: the admin filters the creation time on a zone-less date-time, the raw
  // epoch milliseconds and their numeric text, and on a phrase (the -027 reference)
  const zoneless = staleInstant.replace(/\.\d{3}Z$/, '')
  const onZoneless = await refusalOf(mcpClient, 'crm_system_automation_runs_list', {
    where: { created_at: zoneless },
  })
  const onEpochNumber = await refusalOf(mcpClient, 'crm_system_automation_runs_list', {
    where: { created_at: staleMs },
  })
  const onEpochText = await refusalOf(mcpClient, 'crm_system_automation_runs_list', {
    where: { created_at: String(staleMs) },
  })
  const onPhrase = await refusalOf(mcpClient, 'crm_system_automation_runs_list', {
    where: { created_at: 'last tuesday' },
  })

  // THEN: each is refused as invalid params, with the one constant message of -027
  const refusals = [onZoneless, onEpochNumber, onEpochText, onPhrase]
  for (const refusal of refusals) {
    expect(refusal?.code).toBe(-32_602)
  }
  expect(new Set(refusals.map((refusal) => refusal?.message)).size).toBe(1)

  // AND: the message repeats neither the value nor the column
  expect(onZoneless?.message).not.toContain(zoneless)
  expect(onEpochNumber?.message).not.toContain(String(staleMs))
  expect(onZoneless?.message).not.toMatch(/created_?at/i)
}

// ── Time columns answered as ISO instants on SQLite (APP-AI-MCP-INTERNALS-029..031) ──

/** An ISO 8601 instant in UTC, with milliseconds — what PostgreSQL's `timestamptz` serialises to. */
const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/** The one row a read tool answered, parsed from its text parts. */
const rowOf = (result: Parameters<typeof rowsOf>[0]): Record<string, unknown> =>
  JSON.parse(
    result.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text ?? '')
      .join('')
  ) as Record<string, unknown>

/** The ISO instant of a SQLite time column, read straight off its stored epoch milliseconds. */
const instantOfStoredMs = (stored: unknown): string => new Date(Number(stored)).toISOString()

/**
 * APP-AI-MCP-INTERNALS-029 (DEC-298): on SQLite a raw list and a raw read answer every time
 * column — one the table's schema declares a timestamp — as the ISO 8601 instant in UTC, exactly
 * the shape PostgreSQL answers, never the stored epoch milliseconds. An integer that is not a
 * time keeps its number: a duration, and a flag stored as `0`/`1`.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its split regression.
 */
const expectSqliteTimeColumnsAnsweredAsInstants = async (
  fixtures: Pick<
    InternalsFixtures,
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'createApiKey'
    | 'mcpClient'
    | 'page'
    | 'executeQuery'
  >
): Promise<void> => {
  const { mcpClient, executeQuery } = fixtures

  // GIVEN: the four-run history on SQLite, and the last sync as it is stored
  const history = await bootWithRunHistory(fixtures, 'sqlite')
  const { rows: storedRuns } = await executeQuery(
    `SELECT created_at, started_at, completed_at, duration_ms, started_by_hand
       FROM system_automation_runs WHERE id = ?`,
    [history.lastSyncId]
  )
  const storedRun = storedRuns[0]!
  expect(storedRun.completed_at, 'the last sync has finished').not.toBeNull()

  // WHEN: the admin lists the runs, and reads the last sync by its id
  const listed = rowsOf(
    await mcpClient.callTool('crm_system_automation_runs_list', { limit: 10 })
  ).find((row) => String(row['id']) === history.lastSyncId)
  const read = rowOf(
    await mcpClient.callTool('crm_system_automation_runs_read', { id: history.lastSyncId })
  )

  // THEN: in both answers, each time column is the stored instant written in UTC ISO 8601
  for (const [answer, row] of [
    ['list', listed],
    ['read', read],
  ] as const) {
    expect(row, answer).toBeDefined()
    for (const column of ['created_at', 'started_at', 'completed_at'] as const) {
      expect(row?.[column], `${answer} ${column}`).toMatch(UTC_INSTANT)
      expect(row?.[column], `${answer} ${column}`).toBe(instantOfStoredMs(storedRun[column]))
    }

    // AND: the duration and the by-hand flag, integers that are not times, stay numbers
    expect(row?.['duration_ms'], `${answer} duration_ms`).toBe(Number(storedRun.duration_ms))
    expect(row?.['started_by_hand'], `${answer} started_by_hand`).toBe(
      Number(storedRun.started_by_hand)
    )
  }

  // AND: an auth table answers the same way — the admin's own creation time is an
  // instant, while the verified flag stays the number SQLite stores
  const { rows: storedUsers } = await executeQuery(
    `SELECT created_at, email_verified FROM auth_user WHERE email = ?`,
    ['ines@crm.example']
  )
  const admin = rowsOf(
    await mcpClient.callTool('crm_auth_user_list', { where: { email: 'ines@crm.example' } })
  )[0]
  expect(admin?.['created_at']).toBe(instantOfStoredMs(storedUsers[0]!.created_at))
  expect(admin?.['email_verified']).toBe(Number(storedUsers[0]!.email_verified))
}

/**
 * APP-AI-MCP-INTERNALS-030 (DEC-298): a time value copied from a listed row, pasted unchanged
 * into `where`, answers that row — on SQLite as on PostgreSQL.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its split regression.
 */
const expectCopiedTimeValueRoundTrips = async (
  fixtures: Pick<
    InternalsFixtures,
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'createApiKey'
    | 'mcpClient'
    | 'page'
    | 'executeQuery'
  >,
  dialect: 'sqlite' | 'postgres'
): Promise<void> => {
  const { mcpClient } = fixtures

  // GIVEN: the four-run history on the engine under test, listed by the admin
  const history = await bootWithRunHistory(fixtures, dialect)
  const listed = rowsOf(await mcpClient.callTool('crm_system_automation_runs_list', { limit: 10 }))
  const stale = listed.find((row) => String(row['id']) === history.staleFailedId)
  const copied = stale?.['created_at']
  expect(typeof copied, `${dialect}: the listed creation time is text`).toBe('string')

  // WHEN: the admin filters the runs on the stale run's creation time, exactly as it was answered
  const byCopied = await mcpClient.callTool('crm_system_automation_runs_list', {
    where: { created_at: copied },
  })

  // THEN: it answers that run and no other
  expect(idsOf(byCopied), dialect).toEqual([history.staleFailedId])

  // AND: the same holds for a time column outside the ordering one
  const last = listed.find((row) => String(row['id']) === history.lastSyncId)
  const byStarted = await mcpClient.callTool('crm_system_automation_runs_list', {
    where: { started_at: last?.['started_at'] },
  })
  expect(idsOf(byStarted), dialect).toContain(history.lastSyncId)
  for (const row of rowsOf(byStarted)) {
    expect(row['started_at'], dialect).toBe(last?.['started_at'])
  }
}

/**
 * APP-AI-MCP-INTERNALS-031 (DEC-298): the tool-call ledger list, on its own handler, answers the
 * same way on SQLite — its creation time an ISO instant, its latency a number — and its creation
 * time round-trips through its own `where`.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its split regression.
 */
const expectSqliteLedgerTimeAnsweredAsInstant = async (
  fixtures: Pick<
    InternalsFixtures,
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'createApiKey'
    | 'mcpClient'
    | 'page'
    | 'executeQuery'
  >
): Promise<void> => {
  const { mcpClient, executeQuery } = fixtures

  // GIVEN: on SQLite, an admin's internal read recorded in the ledger
  await bootWithRunHistory(fixtures, 'sqlite')
  await mcpClient.callTool('crm_auth_user_list', { limit: 1 })
  const { rows: stored } = await executeQuery(
    `SELECT id, created_at, latency_ms FROM system_ai_tool_calls WHERE tool_name = ?`,
    ['crm_auth_user_list']
  )
  expect(stored, 'the read was recorded once').toHaveLength(1)

  // WHEN: the admin lists that call through the ledger list
  const recorded = rowsOf(
    await mcpClient.callTool('crm_system_ai_tool_calls_list', {
      where: { tool_name: 'crm_auth_user_list' },
    })
  )

  // THEN: its creation time is the stored instant in UTC ISO 8601, and its latency a number
  expect(recorded.map((row) => String(row['id']))).toEqual([String(stored[0]!.id)])
  expect(recorded[0]?.['created_at']).toMatch(UTC_INSTANT)
  expect(recorded[0]?.['created_at']).toBe(instantOfStoredMs(stored[0]!.created_at))
  expect(recorded[0]?.['latency_ms']).toBe(Number(stored[0]!.latency_ms))

  // WHEN: the admin pastes that creation time into the ledger list's `where`
  const byCopied = rowsOf(
    await mcpClient.callTool('crm_system_ai_tool_calls_list', {
      where: { created_at: recorded[0]?.['created_at'] },
    })
  )

  // THEN: the call is answered, and every answered call carries that very instant
  expect(byCopied.map((row) => String(row['id']))).toContain(String(stored[0]!.id))
  for (const row of byCopied) {
    expect(row['created_at']).toBe(recorded[0]?.['created_at'])
  }
}

type RunRowFixtures = Pick<
  InternalsFixtures,
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'createApiKey'
  | 'mcpClient'
  | 'page'
  | 'executeQuery'
>

/**
 * APP-AI-MCP-INTERNALS-036: the raw run tools answer trigger data as the admin run read does.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and the regression.
 */
const expectRunRowsAnsweredMasked = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  createApiKey,
  mcpClient,
  page,
  executeQuery,
}: RunRowFixtures): Promise<void> => {
  for (const dialect of ['postgres', 'sqlite'] as const) {
    // GIVEN: a vendor table with a write-only access token, and a partner
    // webhook authenticated by a key in its own header, history kept in full
    const app = {
      name: 'crm',
      auth: MCP_AUTH,
      tables: [
        {
          id: 1,
          name: 'vendors',
          fields: [
            { id: 1, name: 'company', type: 'single-line-text' },
            { id: 2, name: 'access_token', type: 'single-line-text', writeOnly: true },
          ],
        },
      ],
      automations: [
        {
          name: 'vendor-sync',
          trigger: { type: 'webhook', method: 'POST', history: 'full' },
          actions: [
            {
              name: 'acknowledge',
              type: 'code',
              operator: 'runTypescript',
              props: { code: 'async function execute() { return { ok: true } }' },
            },
          ],
        },
        {
          name: 'partner-feed',
          trigger: {
            type: 'webhook',
            method: 'POST',
            history: 'full',
            auth: { type: 'apiKey', key: 'feed-key-40417', header: 'X-Partner-Key' },
          },
          actions: [
            {
              name: 'acknowledge',
              type: 'code',
              operator: 'runTypescript',
              props: { code: 'async function execute() { return { ok: true } }' },
            },
          ],
        },
      ],
    } as const
    await startServerWithSchema(app, {
      databaseEngine: dialect,
      env: { MCP_ENABLED: 'true' },
      freshDatabase: true,
    })
    await createAuthenticatedAdmin({
      email: 'ines@crm.example',
      password: 'AdminPass123!',
      name: 'Ines Duval',
    })
    const adminKey = await createApiKey({ name: `mcp-admin-${dialect}` })
    await mcpClient.connect('http', asApiKey(adminKey.key))

    // AND: a vendor's token arrived through the webhook
    const sent = await page.request.post('/api/automations/vendor-sync/webhook', {
      data: { company: 'Harbor Freight', access_token: 'tok_harbor_7f3a91' },
    })
    expect(sent.ok()).toBeTruthy()
    await expect
      .poll(async () => latestRunStatus(executeQuery, dialect))
      .toMatch(/success|completed/)
    const vendorRun = await latestRunId(executeQuery, dialect)

    // AND: a partner-feed run stored with its key raw
    const fed = await page.request.post('/api/automations/partner-feed/webhook', {
      headers: { 'X-Partner-Key': 'feed-key-40417' },
      data: { reference: 'PO-77120' },
    })
    expect(fed.ok()).toBeTruthy()
    await expect
      .poll(async () => (await latestRunId(executeQuery, dialect)) !== vendorRun)
      .toBe(true)
    const feedRun = await latestRunId(executeQuery, dialect)
    await expect
      .poll(async () => latestRunStatus(executeQuery, dialect))
      .toMatch(/success|completed/)
    const olderRow = JSON.stringify({
      method: 'POST',
      headers: { 'x-partner-key': 'feed-key-40417' },
      body: { reference: 'PO-77120' },
    })
    await executeQuery(
      dialect === 'sqlite'
        ? `UPDATE ${runsTable(dialect)} SET trigger_data = ? WHERE id = ?`
        : `UPDATE ${runsTable(dialect)} SET trigger_data = $1::jsonb WHERE id = $2`,
      [olderRow, feedRun]
    )

    // WHEN: the admin lists the runs and reads each one
    const listed = await mcpClient.callTool('crm_system_automation_runs_list', { limit: 10 })
    const vendorRead = await mcpClient.callTool('crm_system_automation_runs_read', {
      id: vendorRun,
    })
    const feedRead = await mcpClient.callTool('crm_system_automation_runs_read', {
      id: feedRun,
    })

    // THEN (control): both runs answer, the rest of each event with them
    expect(idsOf(listed)).toEqual(expect.arrayContaining([vendorRun, feedRun]))
    expect(answerTextOf(vendorRead), dialect).toContain('Harbor Freight')
    expect(answerTextOf(feedRead), dialect).toContain('PO-77120')

    // AND: neither the token nor the key is answered, by the list or a read
    for (const answer of [listed, vendorRead, feedRead]) {
      expect(answerTextOf(answer), dialect).not.toContain('tok_harbor_7f3a91')
      expect(answerTextOf(answer), dialect).not.toContain('feed-key-40417')
    }
  }
}

/**
 * APP-AI-MCP-INTERNALS-037: a where on trigger data is refused on SQLite too.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and the regression.
 */
const expectSqliteRefusesWhereOnTriggerData = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  createApiKey,
  mcpClient,
  page,
  executeQuery,
}: RunRowFixtures): Promise<void> => {
  // GIVEN: a run on SQLite, whose trigger data is stored as text
  const { firstSyncId } = await bootWithRunHistory(
    {
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    },
    'sqlite'
  )
  const { rows } = await executeQuery(
    `SELECT trigger_data FROM ${runsTable('sqlite')} WHERE id = ?`,
    [firstSyncId]
  )
  const stored = String(rows[0]!.trigger_data)

  // WHEN: the admin filters the runs on that exact stored text
  const refusal = await refusalOf(mcpClient, 'crm_system_automation_runs_list', {
    where: { trigger_data: stored },
  })

  // THEN: the filter is refused, in the one message that repeats nothing
  expect(refusal?.code).toBe(-32_602)
  expect(JSON.stringify(refusal)).not.toContain(firstSyncId)

  // AND (control): a filter on a plain column still answers the run
  const listed = await mcpClient.callTool('crm_system_automation_runs_list', {
    where: { id: firstSyncId },
  })
  expect(idsOf(listed)).toEqual([firstSyncId])
}

/** The stored error of a badge that failed, a password quoted in it. */
const badgeErrorQuoting = (password: string): string =>
  `The badge of ${password} could not be printed`

/** A workshop where another tool opens the accounts, and the printer of the badge is out of order. */
const NEWCOMERS_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  automations: [
    {
      name: 'open-account',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'open',
          type: 'auth',
          operator: 'createUser',
          props: {
            email: '{{trigger.data.email}}',
            name: 'Newcomer',
            password: '{{trigger.data.password}}',
          },
        },
        {
          name: 'badge',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: 'async function execute() { throw new Error("The badge printer is off") }',
          },
        },
      ],
    },
  ],
} as const

/**
 * APP-AI-MCP-INTERNALS-040: a filter on the errors of the runs and of their steps
 * answers a right guess of a password as it answers a wrong one.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and the regression.
 */
const expectErrorFilterConfirmsNoPassword = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  createApiKey,
  mcpClient,
  page,
  executeQuery,
}: RunRowFixtures): Promise<void> => {
  for (const dialect of ['postgres', 'sqlite'] as const) {
    // GIVEN: two newcomers whose accounts opened and whose badges failed, and Ines,
    // an administrator, connected with her AI client
    await startServerWithSchema(NEWCOMERS_APP, {
      databaseEngine: dialect,
      env: { MCP_ENABLED: 'true' },
      freshDatabase: true,
    })
    await createAuthenticatedAdmin({
      email: 'ines@crm.example',
      password: 'AdminPass123!',
      name: 'Ines Duval',
    })
    const adminKey = await createApiKey({ name: `mcp-admin-${dialect}` })
    await mcpClient.connect('http', asApiKey(adminKey.key))
    const runOf = async (person: string): Promise<string> => {
      const before = await executeQuery(`SELECT id FROM ${runsTable(dialect)}`)
      const known = new Set(before.rows.map((row) => String(row['id'])))
      await page.request.post('/api/automations/open-account/webhook', {
        data: { email: `${person}@crm.example`, password: 'Genet-Marine-47!' },
      })
      const after = await executeQuery(`SELECT id, status FROM ${runsTable(dialect)}`)
      const [added] = after.rows.filter((row) => !known.has(String(row['id'])))
      expect(added?.['status'], dialect).toBe('failed')
      return String(added?.['id'])
    }
    const older = await runOf('lea')
    const recent = await runOf('hugo')

    // AND: the first is stored with the password in its error
    const stepsTable =
      dialect === 'sqlite' ? 'system_automation_run_steps' : 'system.automation_run_steps'
    const [error, id] = dialect === 'sqlite' ? ['?', '?'] : ['$1', '$2']
    await executeQuery(`UPDATE ${runsTable(dialect)} SET error = ${error} WHERE id = ${id}`, [
      badgeErrorQuoting('Genet-Marine-47!'),
      older,
    ])
    await executeQuery(
      `UPDATE ${stepsTable} SET error = ${error} WHERE run_id = ${id} AND action_name = 'badge'`,
      [badgeErrorQuoting('Genet-Marine-47!'), older]
    )

    // WHEN: her AI client asks for the rows whose error is a sentence it guessed
    const found = async (where: Record<string, unknown>) => ({
      runs: rowsOf(await mcpClient.callTool('crm_system_automation_runs_list', { where })).length,
      steps: rowsOf(await mcpClient.callTool('crm_system_automation_run_steps_list', { where }))
        .length,
    })
    const right = await found({ error: badgeErrorQuoting('Genet-Marine-47!') })
    const wrong = await found({ error: badgeErrorQuoting('Genet-Marine-48!') })

    // THEN: the right guess and the wrong one are answered alike
    expect({ right, wrong }, dialect).toEqual({
      right: { runs: 0, steps: 0 },
      wrong: { runs: 0, steps: 0 },
    })

    // AND (control): a filter on the status still answers both runs, the error read as stars
    const failed = await mcpClient.callTool('crm_system_automation_runs_list', {
      where: { status: 'failed' },
    })
    expect([...idsOf(failed)].toSorted(), dialect).toEqual([older, recent].toSorted())
    expect(answerTextOf(failed), dialect).toContain(badgeErrorQuoting('***'))
    expect(answerTextOf(failed), dialect).not.toContain('Genet-Marine-47!')

    // AND (control): a filter on an error that hides nothing still answers its run
    const shown = rowsOf(failed).find((row) => row['id'] === recent)?.['error']
    expect(String(shown), dialect).toContain('The badge printer is off')
    const same = await mcpClient.callTool('crm_system_automation_runs_list', {
      where: { error: shown },
    })
    expect(idsOf(same), dialect).toEqual([recent])
  }
}

/**
 * APP-AI-MCP-INTERNALS-038: the database-stored file bytes are answered by neither the raw bytea
 * list nor its read, and `where` on them is refused exactly as an unknown column is.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and the regression.
 */
const expectByteaToolsWithholdFileBytes = async ({
  mcpClient,
  executeQuery,
}: Pick<InternalsFixtures, 'mcpClient' | 'executeQuery'>): Promise<void> => {
  // GIVEN: an invoice PDF kept in the database, its metadata row and its bytes
  await executeQuery(
    `INSERT INTO system.file_storage_metadata
       (id, key, filename, mime_type, size, storage_provider, store)
     VALUES ('meta-invoice-0421', 'invoices/2026/INV-0421.pdf', 'INV-0421.pdf',
             'application/pdf', 34, 'bytea', 'bytea')`
  )
  await executeQuery(
    `INSERT INTO system.file_storage_bytea (id, metadata_id, content)
     VALUES ('bytes-invoice-0421', 'meta-invoice-0421',
             convert_to('%PDF-1.7 Invoice INV-0421 total 1840', 'UTF8'))`
  )

  // WHEN: the admin lists the stored bytes, then reads that one row
  const listed = await mcpClient.callTool('crm_system_file_storage_bytea_list', { limit: 10 })
  const read = await mcpClient.callTool('crm_system_file_storage_bytea_read', {
    id: 'bytes-invoice-0421',
  })

  // THEN: the row is answered (control), without its content in either spelling
  const listedRow = rowsOf(listed).find((row) => row['id'] === 'bytes-invoice-0421')
  expect(listedRow).toBeDefined()
  expect(JSON.stringify(listedRow)).toContain('meta-invoice-0421')
  const readText = answerTextOf(read)
  expect(readText).toContain('meta-invoice-0421')
  for (const answer of [JSON.stringify(rowsOf(listed)), readText]) {
    expect(answer).not.toContain('"content"')
    // `%PDF` as the byte values a serialised bytea would carry
    expect(answer).not.toContain('37,80,68,70')
    expect(answer).not.toContain('Invoice INV-0421')
  }

  // AND: `where` on the bytes is refused with the unknown-column message
  const onContent = await refusalOf(mcpClient, 'crm_system_file_storage_bytea_list', {
    where: { content: '%PDF-1.7 Invoice INV-0421 total 1840' },
  })
  const onUnknownColumn = await refusalOf(mcpClient, 'crm_system_file_storage_bytea_list', {
    where: { favourite_colour: 'teal' },
  })
  expect(onContent?.code).toBe(-32_602)
  expect(onContent?.message).toBe(onUnknownColumn?.message)
}

/**
 * APP-AI-MCP-INTERNALS-039: the raw AI message list and read answer a message
 * without its text, its parts or its tool calls, and `where` on any of them is
 * refused exactly as an unknown column is. A transcript is read through the
 * audited admin conversation read, never the raw rows.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and the regression.
 * The client is already connected as an admin.
 */
const expectAiMessageTextWithheld = async ({
  mcpClient,
  executeQuery,
  conversationOwnerId,
}: Pick<InternalsFixtures, 'mcpClient' | 'executeQuery'> & {
  readonly conversationOwnerId: string
}): Promise<void> => {
  // GIVEN: a member's conversation with a support agent, kept in the database
  await executeQuery(
    `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
     VALUES ('conv-lea', $1, 'sess-lea', 'support-assistant', 'Refund', now(), now())`,
    [conversationOwnerId]
  )
  await executeQuery(
    `INSERT INTO system.ai_messages (id, conversation_id, role, content, parts, tool_calls, status)
     VALUES ('msg-lea-1', 'conv-lea', 'user',
             'My card ending 4242 was charged twice, please refund',
             '[{"type":"text","text":"My card ending 4242 was charged twice"}]'::jsonb,
             '[{"name":"lookup_payment","arguments":{"card":"4242"}}]'::jsonb,
             'complete')`
  )

  // WHEN: the admin lists the raw messages, then reads that one
  const listed = await mcpClient.callTool('crm_system_ai_messages_list', { limit: 10 })
  const read = await mcpClient.callTool('crm_system_ai_messages_read', { id: 'msg-lea-1' })

  // THEN: the message is answered (control): its conversation and its author's role
  const listedRow = rowsOf(listed).find((row) => row['id'] === 'msg-lea-1')
  expect(listedRow).toBeDefined()
  expect(JSON.stringify(listedRow)).toContain('conv-lea')
  const readText = answerTextOf(read)
  expect(readText).toContain('conv-lea')

  // AND: neither answer carries the text, the parts or the tool calls
  for (const answer of [JSON.stringify(rowsOf(listed)), readText]) {
    expect(answer).not.toContain('4242')
    expect(answer).not.toContain('charged twice')
    expect(answer).not.toContain('lookup_payment')
    for (const column of ['"content"', '"parts"', '"toolCalls"', '"tool_calls"']) {
      expect(answer).not.toContain(column)
    }
  }

  // AND: `where` on each of them is refused with the unknown-column message
  const onUnknownColumn = await refusalOf(mcpClient, 'crm_system_ai_messages_list', {
    where: { favourite_colour: 'teal' },
  })
  for (const column of ['content', 'parts', 'tool_calls']) {
    const refused = await refusalOf(mcpClient, 'crm_system_ai_messages_list', {
      where: { [column]: 'My card ending 4242 was charged twice, please refund' },
    })
    expect(refused?.code, column).toBe(-32_602)
    expect(refused?.message, column).toBe(onUnknownColumn?.message)
  }
}

test.describe('US-AI-MCP-SERVER-INTERNALS: Expose auth and system pgSchema tables read-only to admin role', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-INTERNALS-001: admin sees crm_auth_user_list and crm_auth_user_read',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP enabled with default MCP_EXPOSE_INTERNALS=true
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
          },
        }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // WHEN: An admin client lists tools
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: Both list and read tools for auth.user are present
      expect(mcpClient.findTool(tools, 'crm_auth_user_list')).toBeDefined()
      expect(mcpClient.findTool(tools, 'crm_auth_user_read')).toBeDefined()
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-002: admin sees crm_system_activity_logs_list',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP enabled with default exposeInternals
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // WHEN: An admin client lists tools
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: The system.activity_logs list tool is exposed
      expect(mcpClient.findTool(tools, 'crm_system_activity_logs_list')).toBeDefined()
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-003: MCP_EXPOSE_INTERNALS=false hides all internal tools',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP enabled but exposeInternals turned off
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
            MCP_EXPOSE_INTERNALS: 'false',
          },
        }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // WHEN: An admin client lists tools
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: No auth_* or system_* tools are present
      const internals = tools.filter(
        (t) => t.name.startsWith('crm_auth_') || t.name.startsWith('crm_system_')
      )
      expect(internals).toHaveLength(0)
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-004: member-role client never sees internal tools (even when exposed)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedMember, createApiKey }) => {
      // GIVEN: MCP enabled with internals exposed and a member token
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
            MCP_EXPOSE_INTERNALS: 'true',
          },
        }
      )
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })

      // WHEN: A member-role client lists tools
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: No internal tools surface for member role
      const internals = tools.filter(
        (t) => t.name.startsWith('crm_auth_') || t.name.startsWith('crm_system_')
      )
      expect(internals).toHaveLength(0)
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-005: viewer-role client never sees internal tools',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedViewer, createApiKey }) => {
      // GIVEN: MCP enabled with internals exposed and a viewer token
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
            MCP_EXPOSE_INTERNALS: 'true',
          },
        }
      )
      await createAuthenticatedViewer()
      const viewerKey = await createApiKey({ name: 'mcp-viewer' })

      // WHEN: A viewer-role client lists tools
      await mcpClient.connect('http', asApiKey(viewerKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: No internal tools surface for viewer role
      const internals = tools.filter(
        (t) => t.name.startsWith('crm_auth_') || t.name.startsWith('crm_system_')
      )
      expect(internals).toHaveLength(0)
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-006: internal tables expose only list and read (no create/update/delete)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP enabled with internals exposed
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
          },
        }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // WHEN: An admin client lists tools
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: No internal table has a create, update, or delete tool
      const mutating = tools.filter(
        (t) =>
          (t.name.startsWith('crm_auth_') || t.name.startsWith('crm_system_')) &&
          (t.name.endsWith('_create') || t.name.endsWith('_update') || t.name.endsWith('_delete'))
      )
      expect(mutating).toHaveLength(0)
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-007: crm_auth_account_list strips accessToken/refreshToken/idToken/password',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: A signed-up user (which creates an account row)
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
          },
        }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedUser({
        email: 'eve@example.com',
        password: 'SuperSecret123!',
        name: 'Eve',
      })
      // Sanity check that Better Auth populated account.password column
      const accounts = (await executeQuery(
        'SELECT password FROM auth.account LIMIT 1'
      )) as unknown as { password: string | null }
      expect(accounts.password).not.toBeNull()

      // WHEN: An admin MCP client lists accounts
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const result = await mcpClient.callTool('crm_auth_account_list', { limit: 10 })

      // THEN: The result text contains no denylisted columns
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(text).not.toContain('accessToken')
      expect(text).not.toContain('refreshToken')
      expect(text).not.toContain('idToken')
      expect(text).not.toContain('password')
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-008: crm_auth_session_list strips token/ipAddress/userAgent',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: An authenticated user (creates a session row with token, ip, ua)
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
          },
        }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedUser({
        email: 'logged-in@example.com',
        password: 'SuperSecret123!',
        name: 'Logged In',
      })

      // WHEN: An admin lists sessions
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const result = await mcpClient.callTool('crm_auth_session_list', { limit: 10 })

      // THEN: The denylisted session columns are not in the response
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(text).not.toContain('"token"')
      expect(text).not.toContain('"ipAddress"')
      expect(text).not.toContain('"userAgent"')
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-009: crm_system_webhook_configs_list strips secret column',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: A webhook config row exists in system schema
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await executeQuery(
        "INSERT INTO system.webhook_configs (id, url, secret, events, active) VALUES ('wh-1', 'https://example.com/hook', 'super-secret-shhhh', '[]'::jsonb, true) ON CONFLICT DO NOTHING"
      )

      // WHEN: An admin lists webhook configs
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const result = await mcpClient.callTool('crm_system_webhook_configs_list', { limit: 10 })

      // THEN: The denylisted secret column is absent
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(text).not.toContain('super-secret-shhhh')
      expect(text).not.toContain('"secret"')
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-010: a user-defined table named auth_users fails schema decode',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: A schema author tries to declare a table with a reserved prefix
      // THEN: Boot fails with the reserved-prefix cross-validation error
      await expect(
        startServerWithSchema({
          name: 'crm',
          tables: [
            {
              name: 'auth_users',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        })
      ).rejects.toThrow(/reserved prefix|auth_|system_/i)
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-011: a table whose name is stored under a reserved prefix fails schema decode',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: tables named `System Activity Logs` and `Auth User`, stored
      // as `system_activity_logs` and `auth_user`
      // THEN: each boot fails with the reserved-prefix error naming the stored name
      await expectStoredReservedPrefixToFailDecode(startServerWithSchema)
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-012: every internal list tool an admin sees answers its rows, the migration history, migration log and schema checksum included, on both engines',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: an admin connected to the MCP server
        // WHEN: the admin calls every internal list tool it is shown
        // THEN: each answers a list — the three migration tools included
        await expectEveryInternalListToolToAnswer(
          { startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey },
          dialect
        )
      }
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-013: an admin call to an internal list or read tool writes one ledger row naming the tool and the admin role',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: MCP enabled with the default ledger and internals, an admin connected
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      const admin = await createAuthenticatedAdmin({
        email: 'ines@crm.example',
        password: 'AdminPass123!',
        name: 'Ines Duval',
      })
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: the admin lists users and reads one
      // THEN: each call wrote one ledger row for the admin role
      await expectInternalReadsToBeLedgered({ mcpClient, executeQuery }, admin.user.id)
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-014: reading the tool-call ledger through its own list tool adds no row, while the internal read before it did',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: MCP enabled with the default ledger and internals, an admin connected
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: the admin makes an internal read, then reads the ledger itself
      // THEN: the first wrote its row; the ledger read wrote none
      await expectLedgerReadNotToGrowLedger({ mcpClient, executeQuery })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-015: an internal list answers newest-first by the table time column',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    }) => {
      // GIVEN: four automation runs, the second one backdated three hours
      const history = await bootWithRunHistory({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
        page,
        executeQuery,
      })

      // WHEN: the admin lists the runs
      // THEN: they come newest first by creation time, the backdated one last
      await expectRunsListNewestFirst(mcpClient, history)
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-016: an internal table with no time column lists by primary key descending and refuses since',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      createApiKey,
      mcpClient,
      executeQuery,
    }) => {
      // GIVEN: MCP enabled, an admin connected
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: two two-factor enrolments exist and the admin lists them
      // THEN: the higher primary key comes first, and since is refused
      await expectPrimaryKeyFallbackOrder({ mcpClient, executeQuery, createAuthenticatedUser })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-017: since keeps the rows at or after an ISO instant and a non-instant is refused',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    }) => {
      // GIVEN: four automation runs, one of them three hours old
      const history = await bootWithRunHistory({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
        page,
        executeQuery,
      })

      // WHEN: the admin lists the runs since one hour ago, then with a malformed since
      // THEN: the three recent runs answer newest first; the malformed value is refused
      await expectSinceFilter(mcpClient, history)
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-018: where keeps the rows equal on a named column and composes with since',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    }) => {
      // GIVEN: two failed runs, one of them three hours old, and two successes
      const history = await bootWithRunHistory({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
        page,
        executeQuery,
      })

      // WHEN: the admin asks for failed runs, then failed runs of the last hour
      // THEN: both failures, then only the recent one
      await expectWhereEqualityFilter(mcpClient, history)
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-019: where on a denylisted column is refused exactly like an unknown column, whatever the value',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      executeQuery,
    }) => {
      // GIVEN: MCP enabled, an admin connected (which opens a session row)
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: the admin filters sessions on the token, the IP address and an unknown column
      // THEN: every call is refused with one and the same message, echoing no token
      await expectWhereRefusesSecretColumns({ mcpClient, executeQuery })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-020: after continues the order from the last row of the previous page, without overlap or gap',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    }) => {
      // GIVEN: four automation runs
      const history = await bootWithRunHistory({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
        page,
        executeQuery,
      })

      // WHEN: the admin pages through them two at a time, then pages the failures
      // THEN: two full pages, then an empty one; the failures continue past the cursor
      await expectAfterCursorPaging(mcpClient, history)
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-021: approval requests, pauses, form submissions and links are listed and read by an admin, and no tool reads connection tokens',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      executeQuery,
    }) => {
      // GIVEN: MCP enabled, an admin connected
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: the admin lists the tools and calls the four new lists
      // THEN: each table has exactly a list and a read tool, each list answers
      await expectAddedInternalTables({ mcpClient, executeQuery })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-022: a form submission is listed without its share token, IP address, IP hash or user agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      executeQuery,
    }) => {
      // GIVEN: MCP enabled, an admin connected
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: a contact-form submission exists and the admin lists submissions
      // THEN: the row reaches the admin without any of the four withheld columns
      await expectFormSubmissionSecretsStripped({ mcpClient, executeQuery })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-023: a link is listed without its password hash',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      executeQuery,
    }) => {
      // GIVEN: MCP enabled, an admin connected
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: a password-gated link exists and the admin lists links
      // THEN: its slug and destination reach the admin, its hash does not
      await expectLinkPasswordHashStripped({ mcpClient, executeQuery })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-024: the raw runs list advertises since, where and after, and names the admin read tool as preferred',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, createApiKey, mcpClient }) => {
      // GIVEN: an app with automations, MCP enabled, an admin connected
      await startServerWithSchema(RUN_HISTORY_APP, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: the admin lists the tools
      // THEN: the runs list declares the four arguments and points at crm_admin_automation_runs_list
      await expectRawListAdvertisesFiltersAndPreferredTool(mcpClient)
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-025: with MCP_EXPOSE_INTERNALS=false an admin calling an internal tool or the ledger tool by name is refused exactly as a member is',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: a server exposing internals, where an admin reads them and a member is refused
      // WHEN: internals are turned off and an admin calls the same tools by their exact names
      // THEN: every call is refused with the member's error, and no row is answered
      await expectInternalsRefusedByNameWhenNotExposed({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createApiKey,
      })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-026: on SQLite an internal list is newest first, since keeps the last hour and after pages without overlap',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    }) => {
      // GIVEN: four automation runs on SQLite, the second backdated three hours
      // WHEN: the admin lists them, filters the last hour, and pages two at a time
      // THEN: last, third, first, second; the stale run drops out of the hour; pages neither overlap nor skip
      await expectOrderedListsOnSqlite({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
        page,
        executeQuery,
      })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-027: a where value its column cannot hold is refused as invalid params on both engines, with one message that repeats neither value nor column',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: an admin connected, on each engine in turn
      // WHEN: the admin filters users by email, then the verified flag and the creation time on words
      // THEN: the email filter answers one user; the three mistyped filters are refused alike as invalid params
      for (const dialect of ['sqlite', 'postgres'] as const) {
        await expectMistypedWhereValueRefused(
          { startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey },
          dialect
        )
      }
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-028: on SQLite a where on a time column takes an ISO instant, as on PostgreSQL, and refuses a zone-less date-time or epoch milliseconds with the one constant message',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    }) => {
      // GIVEN: four automation runs on SQLite, the second backdated three hours
      // WHEN: the admin filters created_at on the stale run's instant (UTC and +02:00), started_at on an instant, duration_ms on a number
      // THEN: each answers its matching runs; a zone-less date-time, epoch milliseconds and their text are refused like a phrase
      await expectTimeWhereTakesAnInstantOnSqlite({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
        page,
        executeQuery,
      })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-029: on SQLite a raw list and a raw read answer time columns as UTC ISO instants, while a duration and a flag stay numbers',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    }) => {
      // GIVEN: four automation runs on SQLite, the last one a finished sync
      // WHEN: the admin lists the runs, reads the last sync, and lists their own user row
      // THEN: created_at, started_at and completed_at are the stored instants in UTC ISO 8601; duration_ms, started_by_hand and email_verified stay numbers
      await expectSqliteTimeColumnsAnsweredAsInstants({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
        page,
        executeQuery,
      })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-030: on SQLite a time value copied from a listed run and pasted unchanged into where answers that run',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    }) => {
      // GIVEN: four automation runs on SQLite, listed by the admin
      // WHEN: the admin pastes the stale run's created_at, and the last sync's started_at, into where
      // THEN: the first answers exactly the stale run; the second answers the last sync among runs sharing that instant
      await expectCopiedTimeValueRoundTrips(
        {
          startServerWithSchema,
          createAuthenticatedAdmin,
          createApiKey,
          mcpClient,
          page,
          executeQuery,
        },
        'sqlite'
      )
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-031: on SQLite the tool-call ledger list answers its creation time as a UTC ISO instant that round-trips through its own where, and its latency as a number',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    }) => {
      // GIVEN: on SQLite, an admin's user list recorded once in the ledger
      // WHEN: the admin lists that call through the ledger list, then pastes its created_at into where
      // THEN: created_at is the stored instant in UTC ISO 8601, latency_ms a number, and the pasted value answers the call
      await expectSqliteLedgerTimeAnsweredAsInstant({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
        page,
        executeQuery,
      })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-032: on PostgreSQL too a time value copied from a listed run and pasted unchanged into where answers that run, although the column holds microseconds the answer does not show',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    }) => {
      // GIVEN: four automation runs on PostgreSQL, whose creation times carry microseconds, listed by the admin
      // WHEN: the admin pastes the stale run's created_at, and the last sync's started_at, into where
      // THEN: the first answers exactly the stale run; the second answers the last sync among runs sharing that instant
      await expectCopiedTimeValueRoundTrips(
        {
          startServerWithSchema,
          createAuthenticatedAdmin,
          createApiKey,
          mcpClient,
          page,
          executeQuery,
        },
        'postgres'
      )
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-033: a form submission body, a share-link body and a guest email are answered by neither the raw list nor the raw read, and where on them is refused like an unknown column',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      executeQuery,
    }) => {
      // GIVEN: MCP enabled, an admin connected
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: a guest's contact submission and a share-link quote exist, and the admin lists and reads them
      // THEN: both rows answer without their body or guest email, and a filter on those columns is refused
      await expectFormSubmissionBodiesWithheld({ mcpClient, executeQuery })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-034: an approval request is listed and read without the write the agent proposed, and where on it is refused like an unknown column',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      executeQuery,
    }) => {
      // GIVEN: MCP enabled, an admin connected
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: an agent's bank-details change awaits approval, and the admin lists and reads it
      // THEN: the request answers with its agent, status and message, never the proposed field values
      await expectApprovalPayloadWithheld({ mcpClient, executeQuery })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-035: under the default audience-only analytics profile, an admin is offered no analytics-events list or read tool and is refused one called by name, while under the full profile both are offered',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      executeQuery,
    }) => {
      const analyticsTools = [
        'crm_system_analytics_events_list',
        'crm_system_analytics_events_read',
      ]

      // GIVEN (control): MCP enabled on an app whose operator chose
      // `analytics.profile: full`, an admin connected, one stored page view
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH, analytics: { profile: 'full' } },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin({
        email: 'ines@crm.example',
        password: 'AdminPass123!',
        name: 'Ines Duval',
      })
      const fullKey = await createApiKey({ name: 'mcp-admin-full' })
      await mcpClient.connect('http', asApiKey(fullKey.key))
      await executeQuery(
        `INSERT INTO system.analytics_events (id, event_type, visitor_hash, properties)
         VALUES ('evt-full-1', 'page_view', 'visitor_full', '{"path":"/pricing"}'::jsonb)`
      )

      // THEN (control): both tools are listed, and the list answers the row
      const fullTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
      for (const name of analyticsTools) expect(fullTools, name).toContain(name)
      const listed = await mcpClient.callTool('crm_system_analytics_events_list', { limit: 5 })
      expect(rowsOf(listed).map((row) => row['id'])).toContain('evt-full-1')

      // GIVEN: the same app declaring analytics without a profile, so
      // audience-only, on a fresh database with one stored page view
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH, analytics: true },
        { env: { MCP_ENABLED: 'true' }, freshDatabase: true }
      )
      await createAuthenticatedAdmin({
        email: 'ana@crm.example',
        password: 'AdminPass123!',
        name: 'Ana Ribeiro',
      })
      const audienceKey = await createApiKey({ name: 'mcp-admin-audience' })
      await mcpClient.connect('http', asApiKey(audienceKey.key))
      await executeQuery(
        `INSERT INTO system.analytics_events (id, event_type, visitor_hash, properties)
         VALUES ('evt-audience-1', 'page_view', 'visitor_audience', '{"path":"/pricing"}'::jsonb)`
      )

      // WHEN: the admin lists the tools
      const audienceTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)

      // THEN: neither analytics-events tool is offered, while the other
      // internal tools still are
      for (const name of analyticsTools) expect(audienceTools, name).not.toContain(name)
      expect(audienceTools).toContain('crm_system_activity_logs_list')

      // AND: calling either by its exact name answers no row
      for (const [name, args] of [
        ['crm_system_analytics_events_list', { limit: 5 }],
        ['crm_system_analytics_events_read', { id: 'evt-audience-1' }],
      ] as const) {
        const response = await mcpClient.callToolRaw(name, args)
        expect('result' in response, `${name} answered under audience-only`).toBe(false)
        expect(JSON.stringify(response), name).not.toContain('visitor_audience')
      }
    }
  )

  test(
    "APP-AI-MCP-INTERNALS-036: the raw run list and read answer a run's trigger data as the admin run read does, on both engines: a value held under a write-only field name and a credential header are masked, and the rest of the event stays",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    }) => {
      // GIVEN: a webhook run holding a write-only value, and one holding a raw credential header
      // WHEN: the admin lists the runs and reads each one, on both engines
      // THEN: neither value is answered, and the rest of each event is
      await expectRunRowsAnsweredMasked({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
        page,
        executeQuery,
      })
    }
  )

  test(
    "APP-AI-MCP-INTERNALS-037: on SQLite too, where on a run's trigger data is refused as a value its column cannot hold, as it is on PostgreSQL, while where on its status still answers the run",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    }) => {
      // GIVEN: a run on SQLite, whose trigger data is stored as text
      // WHEN: the admin filters the runs on that exact stored text
      // THEN: the filter is refused, while a filter on a plain column answers the run
      await expectSqliteRefusesWhereOnTriggerData({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
        page,
        executeQuery,
      })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-038: the file bytes kept in the database are answered by neither the raw bytea list nor its read, and where on them is refused exactly as an unknown column is',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      executeQuery,
    }) => {
      // GIVEN: MCP enabled on a PostgreSQL app, an admin connected over an API key
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: an invoice PDF is kept in the database and the admin lists and reads it
      // THEN: the row is answered without its bytes, and where on them is refused
      await expectByteaToolsWithholdFileBytes({ mcpClient, executeQuery })
    }
  )

  // What people typed to an AI agent, and what it answered, is their private
  // text. The operator console shows an admin a transcript through its
  // conversation viewer, which records one audit entry per transcript read
  // (`admin_agent_conversation_read` over MCP). The raw message list must not
  // be a second, unrecorded way to read every message of every person, as the
  // raw form-submission list is not for submission bodies (`-033`).
  test(
    'APP-AI-MCP-INTERNALS-039: the raw AI message list and read answer a message without its text, its parts or its tool calls, and where on any of them is refused exactly as an unknown column is',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      mcpClient,
      executeQuery,
    }) => {
      // GIVEN: MCP enabled, an admin connected over an API key, and a member's
      // conversation with a support agent, kept in the database
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      const customer = await createAuthenticatedMember({ email: 'lea@crm.example' })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: the admin lists the raw messages, then reads one
      // THEN: neither answer carries what the message says, and where on it is refused
      await expectAiMessageTextWithheld({
        mcpClient,
        executeQuery,
        conversationOwnerId: customer.user.id,
      })
    }
  )

  test(
    'APP-AI-MCP-INTERNALS-040: where on the error of a run or of a step answers a right guess of a password held there as it answers a wrong one, with no row, while where on its status still answers the run, its error read as three stars',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      page,
      executeQuery,
    }) => {
      // GIVEN: on each engine, a failed run stored with a password in its error
      // WHEN: an admin's AI client filters the runs and the steps on that sentence, then on a wrong one
      // THEN: neither is confirmed, and the filters on what is not hidden still answer
      await expectErrorFilterConfirmsNoPassword({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
        page,
        executeQuery,
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-INTERNALS-REGRESSION: admin internals end-to-end with denylist',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createApiKey,
      page,
    }) => {
      // SHARED SETUP: A CRM app with auth wired and admin/member/viewer tokens.
      // Default MCP_EXPOSE_INTERNALS=true. A pre-seeded webhook config row.
      // Steps -001, -002, -004..-009 reuse this server.
      // Steps -003, -010 boot their own servers (env override / decode failure)
      // and are intentionally executed LAST so they don't poison the shared
      // server's request-fixture binding for any earlier steps. The Playwright
      // request fixture rebinds to the most-recently-started server, so a
      // mid-test side-server invalidates the original tokens.
      test.setTimeout(240_000)

      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
          },
        }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })
      await createAuthenticatedViewer()
      const viewerKey = await createApiKey({ name: 'mcp-viewer' })
      await createAuthenticatedUser({
        email: 'observer@example.com',
        password: 'SuperSecret123!',
        name: 'Observer',
      })
      await executeQuery(
        "INSERT INTO system.webhook_configs (id, url, secret, events, active) VALUES ('wh-1', 'https://example.com/hook', 'super-secret-shhhh', '[]'::jsonb, true) ON CONFLICT DO NOTHING"
      )

      await test.step('APP-AI-MCP-INTERNALS-001: admin sees crm_auth_user_list and crm_auth_user_read', async () => {
        // WHEN: Admin lists tools
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const { tools } = await mcpClient.listTools()
        // THEN: Both auth.user list and read tools are present
        expect(mcpClient.findTool(tools, 'crm_auth_user_list')).toBeDefined()
        expect(mcpClient.findTool(tools, 'crm_auth_user_read')).toBeDefined()
      })

      await test.step('APP-AI-MCP-INTERNALS-002: admin sees crm_system_activity_logs_list', async () => {
        // WHEN: Admin lists tools
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const { tools } = await mcpClient.listTools()
        // THEN: The system.activity_logs list tool is exposed
        expect(mcpClient.findTool(tools, 'crm_system_activity_logs_list')).toBeDefined()
      })

      await test.step('APP-AI-MCP-INTERNALS-004: member-role client never sees internal tools (even when exposed)', async () => {
        // WHEN: Member-role client lists tools
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const { tools } = await mcpClient.listTools()
        // THEN: No internal tools surface for member role
        const internals = tools.filter(
          (t) => t.name.startsWith('crm_auth_') || t.name.startsWith('crm_system_')
        )
        expect(internals).toHaveLength(0)
      })

      await test.step('APP-AI-MCP-INTERNALS-005: viewer-role client never sees internal tools', async () => {
        // WHEN: Viewer-role client lists tools
        await mcpClient.connect('http', asApiKey(viewerKey.key))
        const { tools } = await mcpClient.listTools()
        // THEN: No internal tools surface for viewer role
        const internals = tools.filter(
          (t) => t.name.startsWith('crm_auth_') || t.name.startsWith('crm_system_')
        )
        expect(internals).toHaveLength(0)
      })

      await test.step('APP-AI-MCP-INTERNALS-006: internal tables expose only list and read (no create/update/delete)', async () => {
        // WHEN: Admin lists tools
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const { tools } = await mcpClient.listTools()
        // THEN: No internal table has a mutating operation
        const mutating = tools.filter(
          (t) =>
            (t.name.startsWith('crm_auth_') || t.name.startsWith('crm_system_')) &&
            (t.name.endsWith('_create') || t.name.endsWith('_update') || t.name.endsWith('_delete'))
        )
        expect(mutating).toHaveLength(0)
      })

      await test.step('APP-AI-MCP-INTERNALS-007: crm_auth_account_list strips accessToken/refreshToken/idToken/password', async () => {
        // GIVEN: The earlier createAuthenticatedUser populated auth.account.password
        const accounts = (await executeQuery(
          'SELECT password FROM auth.account LIMIT 1'
        )) as unknown as { password: string | null }
        expect(accounts.password).not.toBeNull()
        // WHEN: Admin lists accounts
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const result = await mcpClient.callTool('crm_auth_account_list', { limit: 10 })
        // THEN: All denylisted columns absent from result text
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(text).not.toContain('accessToken')
        expect(text).not.toContain('refreshToken')
        expect(text).not.toContain('idToken')
        expect(text).not.toContain('password')
      })

      await test.step('APP-AI-MCP-INTERNALS-008: crm_auth_session_list strips token/ipAddress/userAgent', async () => {
        // WHEN: Admin lists sessions (the earlier observer signup created one)
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const result = await mcpClient.callTool('crm_auth_session_list', { limit: 10 })
        // THEN: Denylisted session columns absent
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(text).not.toContain('"token"')
        expect(text).not.toContain('"ipAddress"')
        expect(text).not.toContain('"userAgent"')
      })

      await test.step('APP-AI-MCP-INTERNALS-009: crm_system_webhook_configs_list strips secret column', async () => {
        // WHEN: Admin lists webhook configs (seeded with super-secret-shhhh)
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const result = await mcpClient.callTool('crm_system_webhook_configs_list', { limit: 10 })
        // THEN: Denylisted secret column is absent
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(text).not.toContain('super-secret-shhhh')
        expect(text).not.toContain('"secret"')
      })

      await test.step('APP-AI-MCP-INTERNALS-003: MCP_EXPOSE_INTERNALS=false hides all internal tools', async () => {
        // GIVEN: A separate server with internals turned off — boots LAST so
        // the shared-server steps above don't lose their request-fixture
        // binding to the original token-issuing server.
        await startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH },
          {
            env: {
              MCP_ENABLED: 'true',
              MCP_EXPOSE_INTERNALS: 'false',
            },
          }
        )
        await createAuthenticatedAdmin()
        const offKey = await createApiKey({ name: 'mcp-admin' })
        // WHEN: Admin client lists tools on the opt-out server
        await mcpClient.connect('http', asApiKey(offKey.key))
        const { tools } = await mcpClient.listTools()
        // THEN: No auth_* or system_* tools surface
        const internals = tools.filter(
          (t) => t.name.startsWith('crm_auth_') || t.name.startsWith('crm_system_')
        )
        expect(internals).toHaveLength(0)
      })

      await test.step('APP-AI-MCP-INTERNALS-010: a user-defined table named auth_users fails schema decode', async () => {
        // WHEN/THEN: Boot rejects user-defined tables with reserved prefix
        await expect(
          startServerWithSchema({
            name: 'crm',
            tables: [
              {
                name: 'auth_users',
                fields: [{ name: 'email', type: 'email' }],
              },
            ],
          })
        ).rejects.toThrow(/reserved prefix|auth_|system_/i)
      })

      await test.step('APP-AI-MCP-INTERNALS-011: a table stored under a reserved prefix fails schema decode', async () => {
        await expectStoredReservedPrefixToFailDecode(startServerWithSchema)
      })

      // ── Story 2: APP-AI-MCP-INTERNALS-REGRESSION-2
      {
        await test.step('APP-AI-MCP-INTERNALS-REGRESSION-2: an admin reads every internal table the MCP server offers, migrations included, on either engine — APP-AI-MCP-INTERNALS-012: every internal list tool answers its rows', async () => {
          for (const dialect of ['sqlite', 'postgres'] as const) {
            await expectEveryInternalListToolToAnswer(
              {
                startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
                mcpClient,
                createAuthenticatedAdmin,
                createApiKey,
              },
              dialect
            )
          }
        })
      }

      // ── Story 3: APP-AI-MCP-INTERNALS-REGRESSION-3
      {
        await test.step('APP-AI-MCP-INTERNALS-REGRESSION-3: internal reads by an admin are recorded in the tool-call ledger, and reading the ledger does not grow it — APP-AI-MCP-INTERNALS-013: an admin call to an internal list or read tool writes one ledger row; APP-AI-MCP-INTERNALS-014: reading the tool-call ledger through its own list tool adds no row', async () => {
          // A fresh database: the steps above already called the internal
          // tools, and these counts must be attributable to this story alone.
          await startServerWithSchema(
            { name: 'crm', auth: MCP_AUTH },
            { env: { MCP_ENABLED: 'true' }, freshDatabase: true }
          )
          const admin = await createAuthenticatedAdmin({
            email: 'ines@crm.example',
            password: 'AdminPass123!',
            name: 'Ines Duval',
          })
          const ledgerKey = await createApiKey({ name: 'mcp-admin' })
          await mcpClient.connect('http', asApiKey(ledgerKey.key))
          await expectInternalReadsToBeLedgered({ mcpClient, executeQuery }, admin.user.id)
          await expectLedgerReadNotToGrowLedger({ mcpClient, executeQuery })
        })
      }

      // ── Story 4: APP-AI-MCP-INTERNALS-REGRESSION-4
      {
        await test.step('APP-AI-MCP-INTERNALS-REGRESSION-4: an admin reads internal tables newest first, filtered and paged, the four added tables included and their secrets withheld — APP-AI-MCP-INTERNALS-015: an internal list answers newest-first by the table time column; APP-AI-MCP-INTERNALS-016: an internal table with no time column lists by primary key descending and refuses since; APP-AI-MCP-INTERNALS-017: since keeps the rows at or after an ISO instant and a non-instant is refused; APP-AI-MCP-INTERNALS-018: where keeps the rows equal on a named column and composes with since; APP-AI-MCP-INTERNALS-019: where on a denylisted column is refused exactly like an unknown column, whatever the value; APP-AI-MCP-INTERNALS-020: after continues the order from the last row of the previous page, without overlap or gap; APP-AI-MCP-INTERNALS-021: approval requests, pauses, form submissions and links are listed and read by an admin, and no tool reads connection tokens; APP-AI-MCP-INTERNALS-022: a form submission is listed without its share token, IP address, IP hash or user agent; APP-AI-MCP-INTERNALS-023: a link is listed without its password hash; APP-AI-MCP-INTERNALS-024: the raw runs list advertises since, where and after, and names the admin read tool as preferred', async () => {
          // A fresh database: the run order and the four-run history must be
          // this story's alone.
          const history = await bootWithRunHistory({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            createAuthenticatedAdmin,
            createApiKey,
            mcpClient,
            page,
            executeQuery,
          })
          // APP-AI-MCP-INTERNALS-015: an internal list answers newest-first by the table time column
          await expectRunsListNewestFirst(mcpClient, history)

          // APP-AI-MCP-INTERNALS-017: since keeps the rows at or after an ISO instant and a non-instant is refused
          await expectSinceFilter(mcpClient, history)

          // APP-AI-MCP-INTERNALS-018: where keeps the rows equal on a named column and composes with since
          await expectWhereEqualityFilter(mcpClient, history)

          // APP-AI-MCP-INTERNALS-020: after continues the order from the last row of the previous page, without overlap or gap
          await expectAfterCursorPaging(mcpClient, history)

          // APP-AI-MCP-INTERNALS-019: where on a denylisted column is refused exactly like an unknown column, whatever the value
          await expectWhereRefusesSecretColumns({ mcpClient, executeQuery })

          // APP-AI-MCP-INTERNALS-021: approval requests, pauses, form submissions and links are listed and read by an admin, and no tool reads connection tokens
          await expectAddedInternalTables({ mcpClient, executeQuery })

          // APP-AI-MCP-INTERNALS-022: a form submission is listed without its share token, IP address, IP hash or user agent
          await expectFormSubmissionSecretsStripped({ mcpClient, executeQuery })

          // APP-AI-MCP-INTERNALS-023: a link is listed without its password hash
          await expectLinkPasswordHashStripped({ mcpClient, executeQuery })

          // APP-AI-MCP-INTERNALS-024: the raw runs list advertises since, where and after, and names the admin read tool as preferred
          await expectRawListAdvertisesFiltersAndPreferredTool(mcpClient)

          // Last: it signs in two more users, which moves the page session away from the admin.
          // APP-AI-MCP-INTERNALS-016: an internal table with no time column lists by primary key descending and refuses since
          await expectPrimaryKeyFallbackOrder({ mcpClient, executeQuery, createAuthenticatedUser })
        })
      }

      // ── Story 5: APP-AI-MCP-INTERNALS-REGRESSION-5
      {
        await test.step('APP-AI-MCP-INTERNALS-REGRESSION-5: internals refuse by name when they are not exposed, and list in order on SQLite too — APP-AI-MCP-INTERNALS-025: with MCP_EXPOSE_INTERNALS=false an admin calling an internal tool or the ledger tool by name is refused exactly as a member is; APP-AI-MCP-INTERNALS-026: on SQLite an internal list is newest first, since keeps the last hour and after pages without overlap', async () => {
          // APP-AI-MCP-INTERNALS-025: refused by name, ledger tool included, exactly as a member is
          await expectInternalsRefusedByNameWhenNotExposed({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            mcpClient,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            createApiKey,
          })

          // APP-AI-MCP-INTERNALS-026: newest first, since and after on SQLite
          await expectOrderedListsOnSqlite({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            createAuthenticatedAdmin,
            createApiKey,
            mcpClient,
            page,
            executeQuery,
          })
        })
      }

      // ── Story 6: APP-AI-MCP-INTERNALS-REGRESSION-6
      {
        await test.step('APP-AI-MCP-INTERNALS-REGRESSION-6: a mistyped where value is refused as invalid params on both engines — APP-AI-MCP-INTERNALS-027: a where value its column cannot hold is refused as invalid params on both engines, with one message that repeats neither value nor column', async () => {
          for (const dialect of ['sqlite', 'postgres'] as const) {
            await expectMistypedWhereValueRefused(
              {
                startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
                mcpClient,
                createAuthenticatedAdmin,
                createApiKey,
              },
              dialect
            )
          }
        })
      }

      // ── Story 7: APP-AI-MCP-INTERNALS-REGRESSION-7
      {
        await test.step('APP-AI-MCP-INTERNALS-REGRESSION-7: a where on a time column takes an ISO instant on SQLite too — APP-AI-MCP-INTERNALS-028: on SQLite a where on a time column takes an ISO instant, as on PostgreSQL, and refuses a zone-less date-time or epoch milliseconds with the one constant message', async () => {
          await expectTimeWhereTakesAnInstantOnSqlite({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            createAuthenticatedAdmin,
            createApiKey,
            mcpClient,
            page,
            executeQuery,
          })
        })
      }

      // ── Story 8: APP-AI-MCP-INTERNALS-REGRESSION-8
      {
        await test.step('APP-AI-MCP-INTERNALS-REGRESSION-8: a time value an internal list answers can be pasted into where, on both engines — APP-AI-MCP-INTERNALS-029: on SQLite a raw list and a raw read answer time columns as UTC ISO instants, while a duration and a flag stay numbers; APP-AI-MCP-INTERNALS-030: on SQLite a time value copied from a listed run and pasted unchanged into where answers that run; APP-AI-MCP-INTERNALS-031: on SQLite the tool-call ledger list answers its creation time as a UTC ISO instant that round-trips through its own where; APP-AI-MCP-INTERNALS-032: on PostgreSQL too a time value copied from a listed run and pasted unchanged into where answers that run', async () => {
          const fixtures = {
            createAuthenticatedAdmin,
            createApiKey,
            mcpClient,
            page,
            executeQuery,
          }

          // APP-AI-MCP-INTERNALS-029: time columns answered as UTC ISO instants on SQLite
          await expectSqliteTimeColumnsAnsweredAsInstants({
            ...fixtures,
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          })

          // APP-AI-MCP-INTERNALS-030: a copied time value round-trips through where on SQLite
          await expectCopiedTimeValueRoundTrips(
            { ...fixtures, startServerWithSchema: freshOnFirstBoot(startServerWithSchema) },
            'sqlite'
          )

          // APP-AI-MCP-INTERNALS-031: the ledger's creation time is an instant that round-trips on SQLite
          await expectSqliteLedgerTimeAnsweredAsInstant({
            ...fixtures,
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          })

          // APP-AI-MCP-INTERNALS-032: a copied time value round-trips through where on PostgreSQL
          await expectCopiedTimeValueRoundTrips(
            { ...fixtures, startServerWithSchema: freshOnFirstBoot(startServerWithSchema) },
            'postgres'
          )
        })
      }

      // ── Story 9: APP-AI-MCP-INTERNALS-REGRESSION-9
      {
        await test.step('APP-AI-MCP-INTERNALS-REGRESSION-9: a submission body and a proposed agent write are never raw-readable — APP-AI-MCP-INTERNALS-033: a form submission body, a share-link body and a guest email are answered by neither the raw list nor the raw read, and where on them is refused like an unknown column; APP-AI-MCP-INTERNALS-034: an approval request is listed and read without the write the agent proposed, and where on it is refused like an unknown column', async () => {
          // A fresh database: the steps above leave rows of their own in both tables.
          await freshOnFirstBoot(startServerWithSchema)(
            { name: 'crm', auth: MCP_AUTH },
            { env: { MCP_ENABLED: 'true' } }
          )
          await createAuthenticatedAdmin()
          const adminKey = await createApiKey({ name: 'mcp-admin' })
          await mcpClient.connect('http', asApiKey(adminKey.key))

          // APP-AI-MCP-INTERNALS-033: submission bodies and guest emails withheld
          await expectFormSubmissionBodiesWithheld({ mcpClient, executeQuery })

          // APP-AI-MCP-INTERNALS-034: the proposed agent write withheld
          await expectApprovalPayloadWithheld({ mcpClient, executeQuery })
        })
      }

      // Same server and admin connection as Story 9.
      await test.step('APP-AI-MCP-INTERNALS-038: the file bytes kept in the database are answered by neither the raw bytea list nor its read, and where on them is refused exactly as an unknown column is', async () => {
        await expectByteaToolsWithholdFileBytes({ mcpClient, executeQuery })
      })

      // Same server and admin connection as Story 9.
      await test.step('APP-AI-MCP-INTERNALS-039: the raw AI message list and read answer a message without its text, its parts or its tool calls, and where on any of them is refused exactly as an unknown column is', async () => {
        // Earlier stories rebuilt the database: the conversation belongs to
        // whoever holds an account now; who owns it does not change the answer.
        const owner = await executeQuery('SELECT id FROM auth.user ORDER BY id LIMIT 1')
        await expectAiMessageTextWithheld({
          mcpClient,
          executeQuery,
          conversationOwnerId: String(owner.rows[0]?.id),
        })
      })

      await test.step("APP-AI-MCP-INTERNALS-036: the raw run list and read answer a run's trigger data as the admin run read does, on both engines", async () => {
        await expectRunRowsAnsweredMasked({
          startServerWithSchema,
          createAuthenticatedAdmin,
          createApiKey,
          mcpClient,
          page,
          executeQuery,
        })
      })

      await test.step("APP-AI-MCP-INTERNALS-037: on SQLite too, where on a run's trigger data is refused as a value its column cannot hold", async () => {
        await expectSqliteRefusesWhereOnTriggerData({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedAdmin,
          createApiKey,
          mcpClient,
          page,
          executeQuery,
        })
      })

      await test.step('APP-AI-MCP-INTERNALS-040: where on the error of a run or of a step confirms no password held there, on both engines, while where on its status still answers the run', async () => {
        await expectErrorFilterConfirmsNoPassword({
          startServerWithSchema,
          createAuthenticatedAdmin,
          createApiKey,
          mcpClient,
          page,
          executeQuery,
        })
      })

      await test.step('APP-AI-MCP-INTERNALS-035: under the default audience-only analytics profile, an admin is offered no analytics-events list or read tool and is refused one called by name, while under the full profile both are offered', async () => {
        const analyticsTools = [
          'crm_system_analytics_events_list',
          'crm_system_analytics_events_read',
        ]

        // GIVEN (control): MCP enabled on an app whose operator chose
        // `analytics.profile: full`, an admin connected, one stored page view
        await startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH, analytics: { profile: 'full' } },
          { env: { MCP_ENABLED: 'true' }, freshDatabase: true }
        )
        await createAuthenticatedAdmin({
          email: 'ines@crm.example',
          password: 'AdminPass123!',
          name: 'Ines Duval',
        })
        const fullKey = await createApiKey({ name: 'mcp-admin-full' })
        await mcpClient.connect('http', asApiKey(fullKey.key))
        await executeQuery(
          `INSERT INTO system.analytics_events (id, event_type, visitor_hash, properties)
           VALUES ('evt-full-1', 'page_view', 'visitor_full', '{"path":"/pricing"}'::jsonb)`
        )

        // THEN (control): both tools are listed, and the list answers the row
        const fullTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        for (const name of analyticsTools) expect(fullTools, name).toContain(name)
        const listed = await mcpClient.callTool('crm_system_analytics_events_list', { limit: 5 })
        expect(rowsOf(listed).map((row) => row['id'])).toContain('evt-full-1')

        // GIVEN: the same app declaring analytics without a profile, so
        // audience-only, on a fresh database with one stored page view
        await startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH, analytics: true },
          { env: { MCP_ENABLED: 'true' }, freshDatabase: true }
        )
        await createAuthenticatedAdmin({
          email: 'ana@crm.example',
          password: 'AdminPass123!',
          name: 'Ana Ribeiro',
        })
        const audienceKey = await createApiKey({ name: 'mcp-admin-audience' })
        await mcpClient.connect('http', asApiKey(audienceKey.key))
        await executeQuery(
          `INSERT INTO system.analytics_events (id, event_type, visitor_hash, properties)
           VALUES ('evt-audience-1', 'page_view', 'visitor_audience', '{"path":"/pricing"}'::jsonb)`
        )

        // WHEN: the admin lists the tools
        const audienceTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)

        // THEN: neither analytics-events tool is offered, while the other
        // internal tools still are
        for (const name of analyticsTools) expect(audienceTools, name).not.toContain(name)
        expect(audienceTools).toContain('crm_system_activity_logs_list')

        // AND: calling either by its exact name answers no row
        for (const [name, args] of [
          ['crm_system_analytics_events_list', { limit: 5 }],
          ['crm_system_analytics_events_read', { id: 'evt-audience-1' }],
        ] as const) {
          const response = await mcpClient.callToolRaw(name, args)
          expect('result' in response, `${name} answered under audience-only`).toBe(false)
          expect(JSON.stringify(response), name).not.toContain('visitor_audience')
        }
      })
    }
  )
})
